import { notMoney } from '@nexus/factory-domain/money/marked'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { FactoryClient, FactoryDatabase, Prisma } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { CHAT_WAIT_GIVE_UP_MS, CHAT_WAIT_MS, CHAT_WAIT_STUCK_MS, chatWaitProblemOf, mayUndoWait, undoLeftMs, waitIsDue, type ChatWaitProblem, type ChatWaitState } from '@nexus/factory-domain/threads/chat/waiting'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { portalPersonNow } from '../../auth/portal/authenticator'
import { heldRoles } from '../../auth/roles/access'
import { defineHandler, type EventHandler } from '../../outbox/dispatch'
import { systemContext } from '../../outbox/system'
import type { AboutKind } from '../about'
import type { AttachmentView } from '../contract'
import { contactsInForce } from '../designer/contacts'
import { hideFiles, showFiles, type FilesToShow } from '../designer/show-files'
import { POST_ACTION, postPartnerMessage } from '../partner/service'
import { writePlaceOf } from '../records'
import { NO_WORDS } from './no-words'
import { mayShowFiles, postPortalReply, REPLY_COMMAND, replyWaits, type ReplyInput } from '../replies'
import { contextOf, visibleAttachments, type RecordRef } from '../threads'

/**
 * Ten seconds before the customer reads it (factory-domain threads/chat/waiting; ChatWait), kept on the SERVER, so they hold when the page is closed:
 *
 *   press     POST /threads/:recordType/:recordId/replies/waiting   every check of a reply to the customer, asked at once (its refusals come at the
 *             press, in the same words); then it waits. Its files may still be the office's own: the writer needs the right to share them.
 *   undo      POST /threads/waiting/:waitId/undo    its writer's: the words and the files, for the box again
 *   send      its time came: the worker (`thread.message_waits`, held back until then) or the writer's own open page (POST …/send), whoever is
 *             first. It goes as the writer's own reply with their rights NOW, every wall asked again; its files are shown to the customer with it.
 *             It cannot go: its files are the office's again and it waits for its writer with why (their page says it).
 *
 * The thread's page lists the reader's OWN ones (`waiting`); no colleague and nobody of the customer reads them anywhere.
 *
 * What the customer writes on its portal waits the same way (./portal-waiting.ts, the row's `fromPortal`): `sendDue` posts it as that person's own post,
 * with their portal's access and rights as they are then.
 */

type Reader = FactoryClient | CommandTx

/** What one says beside its words and files, as it was pressed. */
const extraShape = z.object({
  replyToMessageId: z.uuid().optional(),
  correctsMessageId: z.uuid().optional(),
  mentions: z.array(z.uuid()).optional(),
  about: z.object({ kind: z.string(), id: z.string() }).optional(),
  namesNoOtherCustomer: z.boolean().optional(),
  sameFileOk: z.boolean().optional(),
  pricesInWordsOk: notMoney(z.boolean().optional()),
  remindInDays: z.number().int().optional(),
})
type Extra = Pick<ReplyInput, 'replyToMessageId' | 'correctsMessageId' | 'mentions' | 'about' | 'namesNoOtherCustomer' | 'sameFileOk' | 'pricesInWordsOk'>

export const WAIT = { id: true, version: true, companyId: true, partyId: true, recordType: true, recordId: true, authorId: true, fromPortal: true, portalCompanyId: true, bodyText: true, attachmentFileIds: true, extra: true, state: true, goesAt: true, messageId: true, problem: true, createdAt: true, updatedAt: true } as const satisfies Prisma.ChatWaitSelect
export type WaitRow = Prisma.ChatWaitGetPayload<{ select: typeof WAIT }>
const notSent = threadEvents.find((event) => event.type === 'thread.message_not_sent')!

type Row = WaitRow

/** What a customer's own message says beside its words and files (./portal-waiting.ts). */
export const portalExtra = z.object({ replyToMessageId: z.uuid().optional(), mentions: z.array(z.uuid()).optional(), askFactoryDesigner: z.boolean().optional() })

export interface WaitingView {
  readonly id: string
  readonly state: ChatWaitState
  readonly body: string
  readonly attachments: AttachmentView[]
  readonly at: string
  /** How long Undo still stands, by the server's clock (0: no more). */
  readonly inMs: number
  /** FAILED: why it could not go. */
  readonly problem: ChatWaitProblem | null
  /** SENT: the message it became. */
  readonly messageId: string | null
  readonly replyToMessageId: string | null
  readonly correctsMessageId?: string
  readonly about?: { readonly kind: AboutKind; readonly id: string }
  readonly remindInDays?: number
}

const viewOf = (row: Row, files: ReadonlyMap<string, AttachmentView>, now: Date): WaitingView => {
  const { replyToMessageId, correctsMessageId, about, remindInDays } = extraShape.parse(row.extra)
  return {
    id: row.id,
    state: row.state,
    body: row.bodyText,
    attachments: row.attachmentFileIds.flatMap((id) => (files.has(id) ? [files.get(id)!] : [])),
    at: toUtcIso(row.createdAt),
    inMs: row.state === 'WAITS' ? undoLeftMs(row.goesAt, now) : 0,
    problem: row.problem as ChatWaitProblem | null,
    messageId: row.messageId,
    replyToMessageId: replyToMessageId ?? null,
    ...(correctsMessageId ? { correctsMessageId } : {}),
    ...(about ? { about: { kind: about.kind as AboutKind, id: about.id } } : {}),
    ...(remindInDays === undefined ? {} : { remindInDays }),
  }
}

/** The reader's own messages for this chat's customer that have not gone: waiting, going, or not sent. */
export async function waitingOf(client: Reader, context: OfficeContext, record: { readonly type: string; readonly id: string }): Promise<WaitingView[]> {
  const rows = await client.chatWait.findMany({ where: { authorId: context.actorId, fromPortal: false, recordType: record.type, recordId: record.id, state: { in: ['WAITS', 'GOING', 'FAILED'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 50, select: WAIT })
  if (rows.length === 0) return []
  const files = await visibleAttachments(client, context, rows.flatMap((row) => row.attachmentFileIds))
  const now = serverClock.now()
  return rows.map((row) => viewOf(row, files, now))
}

/** POST /threads/:recordType/:recordId/replies/waiting: checked as a reply, then it waits (see the file's head). */
export async function writeToCustomer(caller: CommandCaller, record: { readonly type: string; readonly id: string }, input: Omit<ReplyInput, 'batchId' | 'keepDraft'> & { readonly remindInDays?: number | undefined }, idempotencyKey?: string): Promise<{ waiting: WaitingView }> {
  const { body: _body, attachments: _attachments, ...extra } = input
  const { remindInDays: _remindInDays, ...reply } = input
  const { waitId } = await replyWaits(caller, record, reply, { goesInMs: CHAT_WAIT_MS, extra: JSON.parse(JSON.stringify(extra)) as Prisma.InputJsonObject }, idempotencyKey)
  return { waiting: await ownWaiting(caller, waitId) }
}

/** How it stands now, with what it said: a row that is over gave its words up (NO_WORDS), and the page draws or takes back what was read a moment before. */
export const withWords = <T extends { readonly state: ChatWaitState; readonly inMs: number; readonly problem: ChatWaitProblem | null; readonly messageId: string | null; readonly attachments: unknown }>(now: T, seen: T): T =>
  now.state === 'SENT' || now.state === 'UNDONE' ? { ...seen, state: now.state, inMs: now.inMs, problem: now.problem, messageId: now.messageId, attachments: now.attachments } : now

/** One of the reader's own (else not found). */
async function ownWaiting(caller: CommandCaller, waitId: string): Promise<WaitingView> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return caller.withClient(async (client) => {
    const row = isUuid(waitId) ? await client.chatWait.findUnique({ where: { id: waitId }, select: WAIT }) : null
    if (!row || row.fromPortal || row.authorId !== context.actorId) throw new NotFoundError('Message not found.', 'Il messaggio non si trova.')
    return viewOf(row, await visibleAttachments(client, context as OfficeContext, row.attachmentFileIds), serverClock.now())
  })
}

/** POST /threads/waiting/:waitId/undo: its writer takes it back — it never goes; what it said is answered for the box. */
export async function undoWaiting(caller: CommandCaller, waitId: string, idempotencyKey?: string): Promise<{ waiting: WaitingView }> {
  const seen = await ownWaiting(caller, waitId)
  const gone = () => {
    const words = chatDoorWords('ALREADY_WENT', 'office', 'en')
    return new DomainError('conflict', words, [{ path: 'refusal/ALREADY_WENT', message: words }])
  }
  if (seen.state === 'UNDONE') return { waiting: seen } // pressed twice
  if (!mayUndoWait(seen.state)) throw gone()
  await command(caller, { name: 'threads.chatWaitUndo', ...(idempotencyKey ? { idempotencyKey } : {}), input: { waitId } }, async (tools) => {
    const row = await tools.tx.chatWait.findUniqueOrThrow({ where: { id: waitId }, select: WAIT })
    if (!mayUndoWait(row.state)) throw gone()
    const { count } = await tools.tx.chatWait.updateMany({ where: { id: waitId, version: row.version, state: row.state }, data: { state: 'UNDONE', ...NO_WORDS, version: { increment: 1 }, updatedAt: tools.now } })
    if (count === 0) throw gone() // taken up in this very moment
    tools.audit({ recordType: 'ChatWait', recordId: waitId, companyId: row.companyId, before: { state: row.state }, after: { state: 'UNDONE' } })
    return { undone: true }
  })
  return { waiting: withWords(await ownWaiting(caller, waitId), seen) }
}

/** The writer, as their live roles make them now, over the system's client (one who left: no rights, so it does not go). */
async function asWriter(system: CommandCaller, userId: string, now: Date): Promise<CommandCaller> {
  const base = system.factoryContext
  if (!base || !('tenantId' in base) || !base.tenantId) throw new Error('chat waiting: a caller outside a tenant')
  const { grants, contacts } = await system.withClient(async (client) => {
    const user = await client.user.findUnique({ where: { id: userId }, select: { requireMfa: true, status: true } })
    if (!user || user.status !== 'ACTIVE') return { grants: [], contacts: {} }
    const held = sessionGrants(user, await heldRoles(client, userId, now), true)
    return { grants: held, contacts: await contactsInForce(client, userId, held, now) }
  })
  const context: OfficeContext = Object.freeze({ audience: 'office', tenantId: base.tenantId, actorId: userId, grants, requestId: base.requestId, ...contacts })
  return { factoryContext: context, withClient: (work) => system.withClient(work) }
}

/** The tenant's system over a person's own caller: the row's moves are the server's, whoever's page asked. */
function systemOver(caller: CommandCaller): CommandCaller {
  const base = caller.factoryContext
  if (!base || !('tenantId' in base) || !base.tenantId) throw new ForbiddenError()
  return { factoryContext: systemContext(base.tenantId, base.requestId), withClient: (work) => caller.withClient(work) }
}

/** The office person's reply to the customer, with their rights now; its files are shown to the customer first. */
async function postAsWriter(system: CommandCaller, row: Row, record: RecordRef, shown: FilesToShow, now: Date): Promise<{ readonly id: string }> {
  const writer = await asWriter(system, row.authorId, now)
  // The right to show these files is asked again, before the customer sees one: it may have been taken away in the seconds since.
  const { remindInDays, ...extra } = extraShape.parse(row.extra)
  await mayShowFiles(writer, shown.record, shown.fileIds, row.createdAt, extra.sameFileOk === true)
  if (shown.fileIds.length > 0) await showFiles(writer, writer.factoryContext as OfficeContext, { ...shown, sameFileOk: extra.sameFileOk === true })
  const { message } = await postPortalReply(writer, record, { ...(extra as Extra), body: row.bodyText, attachments: row.attachmentFileIds, keepDraft: true }, waitKey(row.id))
  if (remindInDays !== undefined) await remindWriter(writer, record, message.id, new Date(now.getTime() + remindInDays * 86_400_000), row.id)
  return message
}

/**
 * The writer's own reminder at the message that went ("remind me if nobody answers"): set by the server with the message, so a page closed in the ten
 * seconds loses nothing; an answer of the customer stops it (../follow-ups.ts). A person without reminders, or with too many of them, gets none: the
 * message went, and that is what counts.
 */
async function remindWriter(writer: CommandCaller, record: RecordRef, messageId: string, at: Date, waitId: string): Promise<void> {
  if (!holds(actorOf(writer.factoryContext as OfficeContext), HOME_VIEW)) return
  const { setReminder } = await import('../../tasks/reminders/reminders') // read when used: it reads the threads
  await setReminder(writer, { record, messageId, kind: 'AT_TIME', remindAt: toUtcIso(at), note: null }, `chat-wait-${waitId}-remind`).catch((error: unknown) => {
    if (!(error instanceof DomainError)) throw error
  })
}

/** The key the message is written with: however often it is tried, it is one message. */
const waitKey = (waitId: string): string => `chat-wait-${waitId}`

/** The message this one became, by the receipt of its own key; null: it did not go yet. */
async function messageOf(system: CommandCaller, row: Row): Promise<string | null> {
  const receipt = await system.withClient((client) => client.idempotencyReceipt.findFirst({ where: { scope: row.fromPortal ? POST_ACTION : REPLY_COMMAND, key: waitKey(row.id) }, select: { response: true } }))
  const id = (receipt?.response as { result?: { message?: { id?: unknown } } } | null | undefined)?.result?.message?.id // as core/command.ts keeps an answer
  return typeof id === 'string' ? id : null
}

/** Taken up again after it went: what may be missing is done, and it is that message. */
async function wentAlready(system: CommandCaller, row: Row): Promise<{ readonly id: string } | null> {
  const id = await messageOf(system, row)
  if (id === null) return null
  // What comes after the message may be missing: the writer's reminder (its own key makes it one).
  const { remindInDays } = extraShape.parse(row.extra)
  const now = serverClock.now()
  if (!row.fromPortal && remindInDays !== undefined) await remindWriter(await asWriter(system, row.authorId, now), { type: row.recordType, id: row.recordId }, id, new Date(now.getTime() + remindInDays * 86_400_000), row.id)
  return { id }
}

/** The portal person's own post. */
async function postAsPerson(row: Row, record: RecordRef, person: ((row: WaitRow) => Promise<FastifyRequest | null>) | undefined): Promise<{ readonly id: string }> {
  if (!person) throw new Error(`chat message ${row.id} was written on the portal: this caller cannot send it`)
  const request = await person(row)
  if (!request) throw new ForbiddenError()
  return (await postPartnerMessage(request, record, { ...portalExtra.parse(row.extra), body: row.bodyText, attachments: row.attachmentFileIds }, waitKey(row.id))).message
}

/** The portal person as the request they would make now (null: they may not use the portal any more), for who has the database at hand. */
export const personNow =
  (database: FactoryDatabase, tenantId: string) =>
  (row: WaitRow): Promise<FastifyRequest | null> =>
    portalPersonNow(database, { tenantId, userId: row.authorId, partyId: row.partyId, companyId: row.portalCompanyId! }, serverClock.now(), `chat-wait-${row.id}`)

/** WAITS: not its time yet. GOING: somebody has it right now, or had it a moment ago (nobody may call that done). SETTLED: it is over. */
export type SendOutcome = 'WAITS' | 'GOING' | 'SENT' | 'FAILED' | 'SETTLED'

/**
 * Sends one whose time came. One of two who come together takes it up; the other finds it on its way. Repeated after a crash it goes on where it was:
 * the reply's own key makes it one message. When something of ours fails (no refusal: the database away for a moment), it is let go, so the next try has
 * it at once; where even that fails, it is free again a minute later, and the sweep finds it (./waiting-sweep.ts).
 */
export async function sendDue(system: CommandCaller, waitId: string, options: { /** See `personNow`; a message of the portal cannot go without it. */ readonly person?: (row: WaitRow) => Promise<FastifyRequest | null> } = {}): Promise<SendOutcome> {
  const row = await system.withClient((client) => client.chatWait.findUnique({ where: { id: waitId }, select: WAIT }))
  if (!row || !['WAITS', 'GOING'].includes(row.state)) return 'SETTLED'
  const now = serverClock.now()
  if (!waitIsDue(row, now)) return row.state === 'WAITS' ? 'WAITS' : 'GOING'
  const taken = await command(system, { name: 'threads.chatWaitTake', input: { waitId } }, async (tools) => {
    const { count } = await tools.tx.chatWait.updateMany({ where: { id: waitId, version: row.version, state: row.state }, data: { state: 'GOING', version: { increment: 1 }, updatedAt: tools.now } })
    tools.audit({ recordType: 'ChatWait', recordId: waitId, companyId: row.companyId, after: { state: 'GOING', taken: count === 1 } })
    return { taken: count === 1 }
  })
  if (!taken.result.taken) return 'GOING'
  const version = row.version + 1
  const record = { type: row.recordType, id: row.recordId }
  // Where it is written now: a sent order made an order in these seconds has its files, and its talk, on the order.
  const place = (await system.withClient((client) => writePlaceOf(client, record))) ?? record
  // The office's files are shown to the customer with the message; the customer's own are both sides' already.
  const shown = { shownFor: row.id, record: place, partyId: row.partyId, fileIds: row.fromPortal ? [] : row.attachmentFileIds }
  const sentAs = async (messageId: string): Promise<'SENT'> => {
    await command(system, { name: 'threads.chatWaitSent', input: { waitId, messageId } }, async (tools) => {
      await tools.tx.chatWait.updateMany({ where: { id: waitId, version, state: 'GOING' }, data: { state: 'SENT', messageId, ...NO_WORDS, version: { increment: 1 }, updatedAt: tools.now } })
      tools.audit({ recordType: 'ChatWait', recordId: waitId, companyId: row.companyId, after: { state: 'SENT', messageId } })
      return { sent: true }
    })
    return 'SENT'
  }
  try {
    // Taken up again: it may be a message already (it went, and the server went down before this row said so). Then no check of today can say it did not go.
    const message = (row.state === 'GOING' ? await wentAlready(system, row) : null) ?? (row.fromPortal ? await postAsPerson(row, record, options.person) : await postAsWriter(system, row, record, shown, now))
    return await sentAs(message.id)
  } catch (error) {
    const refused = error instanceof DomainError
    if (!refused && now.getTime() - row.goesAt.getTime() < CHAT_WAIT_GIVE_UP_MS) {
      await letGo(system, row, version).catch(() => undefined)
      throw error // nobody's refusal: it is tried again
    }
    // Never "not sent" for what went: the message can be there, and only what comes after it failed.
    const went = await messageOf(system, row)
    if (went !== null) return sentAs(went)
    // A refusal; or it failed for so long that it never goes: said to its writer, not tried for ever.
    const problem = refused ? chatWaitProblemOf({ code: error.code, paths: (error.issues ?? []).map((issue) => issue.path) }) : 'OTHER'
    await command(system, { name: 'threads.chatWaitFailed', input: { waitId, problem } }, async (tools) => {
      await hideFiles(tools, { ...shown, companyId: row.companyId })
      await tools.tx.chatWait.updateMany({ where: { id: waitId, version, state: 'GOING' }, data: { state: 'FAILED', problem, version: { increment: 1 }, updatedAt: tools.now } })
      tools.audit({ recordType: 'ChatWait', recordId: waitId, companyId: row.companyId, after: { state: 'FAILED', problem } })
      // Its writer may have left the page: they are told (the bell; in the portal, their notices).
      tools.emit(eventFor(notSent, { subject: row.recordId, companyId: row.companyId, payload: { waitId } }))
      return { failed: true }
    })
    return 'FAILED'
  }
}

/** Taken up and not finished: free for the next try at once, not a minute later. */
async function letGo(system: CommandCaller, row: Row, version: number): Promise<void> {
  await command(system, { name: 'threads.chatWaitLetGo', input: { waitId: row.id } }, async (tools) => {
    const { count } = await tools.tx.chatWait.updateMany({ where: { id: row.id, version, state: 'GOING' }, data: { version: { increment: 1 }, updatedAt: new Date(tools.now.getTime() - CHAT_WAIT_STUCK_MS) } })
    tools.audit({ recordType: 'ChatWait', recordId: row.id, companyId: row.companyId, after: { state: 'GOING', letGo: count === 1 } })
    return { letGo: count === 1 }
  })
}

/** POST /threads/waiting/:waitId/send: the writer's open page, when the time is over (the worker may have been first): how it stands now. */
export async function sendWaiting(caller: CommandCaller, waitId: string): Promise<{ waiting: WaitingView }> {
  const seen = await ownWaiting(caller, waitId)
  await sendDue(systemOver(caller), waitId)
  return { waiting: withWords(await ownWaiting(caller, waitId), seen) }
}

export const CHAT_WAIT_HANDLER = 'threads.chatWait'
/** How long the worker leaves one that somebody else has before it looks again. */
const GOING_LOOK_MS = 3_000
const waitsPayload = z.object({ waitId: z.uuid(), goesAt: z.string() })

/** The worker's: held back until its time; one that runs early (a retry, another clock) waits the rest here, at most the ten seconds. */
export function chatWaitHandler(options: { readonly sleep?: (ms: number) => Promise<void> } = {}): EventHandler {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  return defineHandler({
    name: CHAT_WAIT_HANDLER,
    events: ['thread.message_waits'],
    attempts: 8, // 1, 2, 4 … 64 s: longer than the minute after which one that was taken up is free again
    delayMs(event, now) {
      const goesAt = (event.payload as { goesAt?: unknown } | null)?.goesAt
      return typeof goesAt === 'string' ? Math.min(Math.max(new Date(goesAt).getTime() - now.getTime(), 0), CHAT_WAIT_MS) : 0
    },
    async handle(event, tools) {
      const { waitId, goesAt } = waitsPayload.parse(event.payload)
      const { database } = tools
      const person = database
        ? personNow(database, event.tenantId)
        : undefined
      const send = () => sendDue(tools.caller, waitId, { ...(person ? { person } : {}) })
      let outcome = await send()
      if (outcome === 'WAITS') {
        await sleep(Math.min(Math.max(new Date(goesAt).getTime() - serverClock.now().getTime(), 0), CHAT_WAIT_MS) + 50)
        outcome = await send()
      }
      // Somebody else has it (the writer's open page, mostly): looked at once more; a job never ends while the message is not over.
      if (outcome === 'GOING') {
        await sleep(GOING_LOOK_MS)
        outcome = await send()
      }
      if (outcome === 'WAITS' || outcome === 'GOING') throw new Error(`chat message ${waitId} is not over yet (${outcome}); it will be tried again`)
    },
  })
}
