import type { FastifyRequest } from 'fastify'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { eventFor } from '@nexus/factory-domain/events/define'
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { systemCallerOf } from '../../files/files'
import { readsMessage } from '../designer-wall'
import { orderWallHolds } from '../order-wall'
import { openPartnerRecord } from '../partner/service'
import { mayOnThread, wallScopeOf } from '../records'
import { contextOf } from '../threads'
import { portalWriterOf } from './groups'
import { oksOf, type OksView } from './ok-reads'

/**
 * "OK" and "Later" under a message, with one tap (MessageOk; the office, the customer, the floor): "I read it, it is all right", "I read it, I do it
 * later". One of the two for each person and message; the same tap takes it back. It is an answer to words, never a yes to a design or a price (those
 * have their own answers), and it raises no bell and no mail: it is there so that nobody has to write "ok".
 *
 *   POST /chat/messages/:messageId/ok          office: a message its reader reads (the order's wall, the group's, the designer's)
 *   POST /portal/chat/messages/:messageId/ok   portal: a message shared with its customer
 *   POST /floor/chat/:key/messages/:messageId/ok   floor (../floor/write.ts okFloorMessage): a message of that chat
 *     body { word: 'OK' | 'LATER' | null } (null: taken back) → how many said each, and what the reader said
 *
 * Who said it: the office reads names (a worker is only counted: a site may keep its workers' names back); the customer reads its own people by name and
 * counts the factory's; the floor reads counts alone.
 */

const messageOk = threadEvents.find((event) => event.type === 'thread.message_ok')!
const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
export interface OkRow {
  readonly id: string
  readonly threadId: string
  readonly audience: 'OFFICE' | 'PARTNER'
  readonly partyId: string | null
  readonly authorKind: string
  readonly eventKey: string | null
  readonly thread: { readonly recordType: string; readonly recordId: string; readonly companyId: string | null; readonly siteId: string | null; readonly partyId: string | null }
}
export const OK_ROW = { id: true, threadId: true, audience: true, partyId: true, authorKind: true, eventKey: true, thread: { select: { recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } } } as const

/** One person's word under one message, in the tenant's scope: said, changed or taken back; said twice is once. */
export async function sayInCommand(tools: CommandTools, row: OkRow, by: { readonly kind: 'USER' | 'WORKER' | 'PARTY'; readonly id: string; readonly partyId: string | null }, word: OkWord | null): Promise<void> {
  // A quiet line or the system's own says nothing to answer; a deleted message has no words left.
  if (row.authorKind === 'SYSTEM' || row.eventKey !== null || (await tools.tx.messageErasure.findFirst({ where: { messageId: row.id }, select: { id: true } }))) throw notFound()
  const before = await tools.tx.messageOk.findFirst({ where: { messageId: row.id, byId: by.id }, select: { id: true, word: true } })
  if ((before?.word ?? null) === word) {
    tools.audit({ recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, after: { ok: word, already: true } })
    return
  }
  if (before) await tools.tx.messageOk.deleteMany({ where: { id: before.id } })
  if (word !== null) await tools.tx.messageOk.createMany({ data: [{ id: newId(), threadId: row.threadId, messageId: row.id, partyId: by.partyId, byKind: by.kind, byId: by.id, word, at: tools.now }], skipDuplicates: true })
  tools.audit({ recordType: 'Message', recordId: row.id, companyId: row.thread.companyId, siteId: row.thread.siteId, before: { ok: before?.word ?? null }, after: { ok: word, by: by.kind } })
  tools.emit(eventFor(messageOk, { subject: row.thread.recordId, companyId: row.thread.companyId, siteId: row.thread.siteId, payload: { threadId: row.threadId, messageId: row.id, recordType: row.thread.recordType, recordId: row.thread.recordId, partyId: row.audience === 'PARTNER' ? row.partyId : null } }))
}

const NOTHING: OksView = Object.freeze({ ok: 0, later: 0, mine: null })

/** POST /chat/messages/:messageId/ok (office). */
export async function okOfficeMessage(caller: CommandCaller, messageId: string, word: OkWord | null, idempotencyKey?: string): Promise<{ messageId: string; oks: OksView }> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const office = context as OfficeContext
  if (!isUuid(messageId)) throw notFound()
  const row = await caller.withClient(async (client) => {
    const found = await client.message.findUnique({ where: { id: messageId }, select: { ...OK_ROW, direction: true, channel: true, authorId: true } })
    if (!found) throw notFound()
    const wall = await wallScopeOf(client, found.thread)
    const actor = actorOf(office)
    if (!mayOnThread(actor, THREADS_READ, found.thread.recordType, wall) || !(await orderWallHolds(client, office, { type: found.thread.recordType, id: found.thread.recordId }, wall)) || !readsMessage(actor, found.thread.recordType, wall, found)) throw notFound()
    return found as OkRow
  })
  await command(caller, { name: 'threads.messageOk', idempotencyKey, input: { messageId, word } }, async (tools) => {
    await sayInCommand(tools, row, { kind: 'USER', id: office.actorId, partyId: null }, word)
    return null
  })
  return { messageId, oks: (await caller.withClient((client) => oksOf(client, [messageId], { id: office.actorId, names: 'ALL' }))).get(messageId) ?? { ...NOTHING, who: [] } }
}

/** POST /portal/chat/messages/:messageId/ok (portal). */
export async function okPortalMessage(request: FastifyRequest, messageId: string, word: OkWord | null, idempotencyKey?: string): Promise<{ messageId: string; oks: OksView }> {
  const { caller, reader } = portalWriterOf(request)
  if (caller.session.preview) throw new ForbiddenError()
  if (!isUuid(messageId)) throw notFound()
  // In the partner scope: only a message shared with the customer (row-level security), on a record its portal opens.
  const row = await request.withClient(async (client) => {
    const found = await client.message.findUnique({ where: { id: messageId }, select: OK_ROW })
    if (!found || found.audience !== 'PARTNER') throw notFound()
    try {
      await openPartnerRecord(client, caller, { type: found.thread.recordType, id: found.thread.recordId }, reader)
    } catch (error) {
      if (error instanceof NotFoundError) throw notFound()
      throw error
    }
    return found as OkRow
  })
  const { actorId, partyId, tenantId } = caller.context
  await command(systemCallerOf(request)(tenantId), { name: 'threads.messageOk', ...(idempotencyKey ? { idempotencyKey: `${actorId}.${idempotencyKey}` } : {}), input: { messageId, word, personId: actorId } }, async (tools) => {
    await sayInCommand(tools, row, { kind: 'PARTY', id: actorId, partyId }, word)
    return null
  })
  return { messageId, oks: (await reader.inTenant((client) => oksOf(client, [messageId], { id: actorId, names: { partyId } }))).get(messageId) ?? { ...NOTHING, who: [] } }
}
