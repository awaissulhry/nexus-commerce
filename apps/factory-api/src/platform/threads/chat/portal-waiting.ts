import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { eventFor } from '@nexus/factory-domain/events/define'
import { CHAT_WAIT_MS, mayUndoWait, type ChatWaitProblem, type ChatWaitState } from '@nexus/factory-domain/threads/chat/waiting'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { command, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { systemCallerOf } from '../../files/files'
import { partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import { clearDraftInCommand } from '../draft-keys'
import { partnerPostWaits, partnerVisibleAttachments, type PartnerPostInput } from '../partner/service'
import { portalExtra, sendDue, WAIT, type WaitRow } from './waiting'

/**
 * The customer's own message in its ten seconds (./waiting.ts is the office's side of the same table): checked as every post of the portal the moment it
 * is sent, then it waits on the server; its writer takes it back with one press and the factory has read nothing of it. After that it is a post like any
 * other, which its writer may still delete for everyone (the line "deleted" stays).
 *
 * The portal's own database role holds no grant on what waits: every read and move here is the tenant's, asked for by the writer's id and customer.
 */

type Reader = FactoryClient | CommandTx

export interface PortalWaitingView {
  readonly id: string
  readonly state: ChatWaitState
  readonly body: string
  /** The questions it says yes to (a card of the chat, ./cards.ts); empty: a message. */
  readonly answers: string[]
  readonly attachments: { id: string; originalName: string; contentType: string; sizeBytes: number; seconds?: number }[]
  readonly at: string
  readonly inMs: number
  readonly problem: ChatWaitProblem | null
  readonly messageId: string | null
  readonly replyToMessageId: string | null
}

const messageWaits = threadEvents.find((event) => event.type === 'thread.message_waits')!

const mine = (caller: PartnerCaller) => ({ fromPortal: true, authorId: caller.context.actorId, partyId: caller.context.partyId })

async function viewsOf(client: Reader, caller: PartnerCaller, rows: readonly WaitRow[]): Promise<PortalWaitingView[]> {
  if (rows.length === 0) return []
  const files = await partnerVisibleAttachments(client as FactoryClient, caller, rows.flatMap((row) => row.attachmentFileIds))
  const now = serverClock.now()
  return rows.map((row) => ({
    id: row.id,
    state: row.state,
    body: row.bodyText,
    answers: [...row.answers],
    attachments: row.attachmentFileIds.flatMap((id) => {
      const file = files.get(id)
      return file ? [{ id: file.id, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, ...(typeof file.seconds === 'number' ? { seconds: file.seconds } : {}) }] : []
    }),
    at: toUtcIso(row.createdAt),
    inMs: row.state === 'WAITS' ? Math.max(0, row.goesAt.getTime() - now.getTime()) : 0,
    problem: row.problem as ChatWaitProblem | null,
    messageId: row.messageId,
    replyToMessageId: portalExtra.parse(row.extra).replyToMessageId ?? null,
  }))
}

/** The person's own messages of this chat that have not gone. `client`: the tenant's scope. */
export async function portalWaitingOf(client: Reader, caller: PartnerCaller, ref: { readonly type: string; readonly id: string }): Promise<PortalWaitingView[]> {
  const rows = await client.chatWait.findMany({ where: { ...mine(caller), recordType: ref.type, recordId: ref.id, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50, select: WAIT })
  return viewsOf(client, caller, rows)
}

/** One of the person's own (else not found: another person's of the same customer too). */
export async function ownPortalWaiting(request: FastifyRequest, waitId: string): Promise<PortalWaitingView> {
  const caller = partnerCallerOf(request)
  return partnerReaderOf(request, caller).inTenant(async (client) => {
    const row = isUuid(waitId) ? await client.chatWait.findFirst({ where: { id: waitId, ...mine(caller) }, select: WAIT }) : null
    if (!row) throw new NotFoundError('Message not found.')
    return (await viewsOf(client, caller, [row]))[0]!
  })
}

/** POST /portal/threads/:recordType/:recordId/messages/waiting: every check of a post now, then it waits. */
export async function writeToFactory(request: FastifyRequest, ref: { readonly type: string; readonly id: string }, input: PartnerPostInput, idempotencyKey?: string) {
  const { body: _body, attachments: _attachments, ...extra } = input
  const { waitId, designerAsk } = await partnerPostWaits(request, ref, input, async ({ caller, thread, draft, designerAsk }) => {
    const { result } = await command(
      systemCallerOf(request)(caller.context.tenantId),
      { name: 'portal.chatWait', idempotencyKey: idempotencyKey ? `${caller.context.actorId}.${idempotencyKey}` : undefined, input: { recordType: ref.type, recordId: ref.id, personId: caller.context.actorId, ...draft, extra: extra as Prisma.InputJsonObject } },
      async (tools) => {
        const id = newId()
        const goesAt = new Date(tools.now.getTime() + CHAT_WAIT_MS)
        await tools.tx.chatWait.create({
          data: { id, companyId: thread.companyId, partyId: caller.context.partyId, recordType: ref.type, recordId: ref.id, authorId: caller.context.actorId, fromPortal: true, portalCompanyId: caller.session.company.id, bodyText: draft.bodyText, attachmentFileIds: [...draft.attachments], extra: JSON.parse(JSON.stringify(extra)) as Prisma.InputJsonObject, state: 'WAITS', goesAt, createdAt: tools.now, updatedAt: tools.now },
          select: { id: true },
        })
        tools.audit({ recordType: 'ChatWait', recordId: id, companyId: thread.companyId, siteId: thread.siteId, after: { recordType: ref.type, recordId: ref.id, byPortalPerson: caller.context.actorId, state: 'WAITS', goesAt: goesAt.toISOString(), attachments: draft.attachments.length } })
        tools.emit(eventFor(messageWaits, { subject: ref.id, companyId: thread.companyId, siteId: thread.siteId, payload: { waitId: id, recordType: ref.type, recordId: ref.id, goesAt: goesAt.toISOString() } }))
        await clearDraftInCommand(tools, caller.context.actorId, ref)
        return { waitId: id }
      },
    )
    return { waitId: result.waitId, designerAsk }
  })
  return { waiting: await ownPortalWaiting(request, waitId), designerAsk }
}

/** POST /portal/threads/waiting/:waitId/undo: taken back; what it said is answered for the box. */
export async function undoPortalWaiting(request: FastifyRequest, waitId: string): Promise<{ waiting: PortalWaitingView }> {
  const caller = partnerCallerOf(request)
  const seen = await ownPortalWaiting(request, waitId)
  const gone = () => {
    const words = chatDoorWords('ALREADY_WENT', 'portal', caller.session.person.locale)
    return new DomainError('conflict', words, [{ path: 'refusal/ALREADY_WENT', message: words }])
  }
  if (seen.state === 'UNDONE') return { waiting: seen } // pressed twice
  if (!mayUndoWait(seen.state)) throw gone()
  await command(systemCallerOf(request)(caller.context.tenantId), { name: 'portal.chatWaitUndo', input: { waitId, personId: caller.context.actorId } }, async (tools) => {
    const row = await tools.tx.chatWait.findFirst({ where: { id: waitId, ...mine(caller) }, select: WAIT })
    if (!row || !mayUndoWait(row.state)) throw gone()
    const { count } = await tools.tx.chatWait.updateMany({ where: { id: waitId, version: row.version, state: row.state }, data: { state: 'UNDONE', version: { increment: 1 }, updatedAt: tools.now } })
    if (count === 0) throw gone() // taken up in this very moment
    tools.audit({ recordType: 'ChatWait', recordId: waitId, companyId: row.companyId, before: { state: row.state }, after: { state: 'UNDONE', byPortalPerson: caller.context.actorId } })
    // Its pictures and files go too: the factory never had them (the box still holds them on the person's own device).
    for (const file of await tools.tx.storedFile.findMany({ where: { id: { in: row.attachmentFileIds }, recordType: row.recordType, recordId: row.recordId, partyId: row.partyId, status: 'AVAILABLE', legalHold: false, retainUntil: null }, select: { id: true, companyId: true } })) {
      if (await tools.tx.message.findFirst({ where: { attachmentFileIds: { has: file.id } }, select: { id: true } })) continue
      await tools.tx.storedFile.update({ where: { id: file.id }, data: { status: 'DELETED', deletedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'files.delete', recordType: 'StoredFile', recordId: file.id, companyId: file.companyId, before: { status: 'AVAILABLE' }, after: { status: 'DELETED', takenBackWith: waitId, byPortalPerson: caller.context.actorId } })
      tools.emit({ type: 'file.removed', subject: file.id, companyId: file.companyId, payload: { fileId: file.id, recordType: row.recordType, recordId: row.recordId, fileIds: [file.id], partyId: row.partyId } })
    }
    return { undone: true }
  })
  return { waiting: await ownPortalWaiting(request, waitId) }
}

/** POST /portal/threads/waiting/:waitId/send: the writer's open page, when the time is over (the worker may have been first). The post is made by THIS request: its own session. */
export async function sendPortalWaiting(request: FastifyRequest, waitId: string): Promise<{ waiting: PortalWaitingView }> {
  await ownPortalWaiting(request, waitId)
  await sendDue(systemCallerOf(request)(partnerCallerOf(request).context.tenantId), waitId, { person: async () => request })
  return { waiting: await ownPortalWaiting(request, waitId) }
}
