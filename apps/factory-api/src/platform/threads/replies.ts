import type { Prisma } from '@nexus/factory-db'
import { FILES_MANAGE, THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Permission, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { eventFor } from '@nexus/factory-domain/events/define'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { mayOwnFileGo } from '@nexus/factory-domain/threads/chat/waiting'
import { chatDoorWords } from '@nexus/factory-domain/threads/chat/words'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { REPLY_REFUSAL_WORDS, type ReplyRefusalCode } from '@nexus/factory-domain/threads/replies'
import { cleanBody, noteProblems, uniqueIds } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { contentWalledFor } from '../files/content-wall'
import { knownContentOf, OWN_FILE, wordFor } from '../files/known-content'
import { partyReaders } from '../portal/tasks/people'
import type { MessageView, ThreadView } from './contract'
import { writtenByMailOnly } from '@nexus/factory-domain/threads/by-mail-only'
import { byMailOnlyRefusal, designerStepOf, mayOnThread, mayShare, notShareableRefusal, wallScopeOf, type WallScope } from './records'
import { writePlaceOf } from './records' // B-SA-048
import { openedRecord } from './office-record'
import { answersTalkBefore } from './talk-before'
import { assertTellsCustomer } from './designer-wall' // the designer's wall
import { isPicture, isStrippable } from '@nexus/factory-domain/files/thumbs/strip'
import { hideFiles, showFiles } from './designer/show-files'
import { orderWallHolds } from './order-wall'
import { attachmentProblems, CONTENT_WALL_WORDS, contextOf, ensureThread, messageViewOf, officeRecord, scopeOfThread, THREAD_OFFICE, threadViewOf, visibleAttachments, writeMessage, type RecordRef, type ThreadRow } from './threads'
// B-TH-050: a reply names the shared message it answers, or corrects a portal reply of ours.
import { inPlace, messageLinkProblems, messageLinksOf } from './threads'
// B-TH-092: the sender's draft of the record goes with the reply.
import { clearDraftInCommand } from './draft-keys'
// B-SA-073: Reply to N checked on the server (one customer, at most 50 records) and the mis-send text check on every reply.
import { REPLY_BATCH_MAX } from '@nexus/factory-domain/threads/replies'
import { otherCustomers } from '../email-out/mis-send/check'
// B-SA-061: what the reply is about (a part of its order; never a work order: office only).
import { aboutProblems, aboutShapeProblems, type About } from './about'
// B-CP-020: a reply whose words look like a price is held once with a warning (Send it anyway: pricesInWordsOk).
import { pricesInWordsHeld } from './threads'
// Session 5 (Owner round 2026-12-17, N23): a chat the office opened with the floor — the floor never reads a price.
import { floorPriceHeld } from './threads'
import { isFloorBridge } from './chat/bridge-walls'
// owr-s1-3 s3.2: @ mentions in the shared chat (ChatMention rows; the bell for the office people who may read it).
import { chatMentionProblems, mentionPlanIn, writeChatMentions } from './chat/mentions'

/**
 * B-TH-044 (threads plan TH-3, G15; T5-F07 "Reply in the portal only"; wall W08): POST /threads/<type>/<id>/replies — a reply to
 * the record's party that it reads in its portal, with no mail: ONE command writes an OUTBOUND message on the PORTAL channel of
 * the record's own thread, by the office person (threads.post over the record; no email.send: nothing is sent). The portal's news
 * tells the party (platform/portal/notifications/rules/records.ts portalNews.messagePosted: the record's party only, its own
 * number for a request, quote or order) and their mail setting decides when they hear of it. B-TH-045: one action that replies on
 * several records sends the same `batchId` with each, so each reader's bell folds them into one item.
 *
 * Refused in words at `refusal/<CODE>` (factory-domain threads/replies.ts), never naming another party: a record with no party yet
 * (a prospect's request: make the customer first) NO_PARTY, a record that is never shared NOT_SHAREABLE (B-PR-08a), a closed
 * conversation CLOSED, and a party of which nobody may read the record in the portal now NO_PORTAL (reply by e-mail). The files
 * attached are the record's, already shared with its party (`attachmentProblems`, PARTNER).
 *
 * B-SA-073 (sales page plan R7, rule 7 / T11; review BW-6): Reply to N is checked HERE, not only in the browser. The replies that
 * share a `batchId` are one action of one customer: a reply whose record's customer is not the batch's (BATCH_TWO_CUSTOMERS) or that
 * would be the batch's 51st record (BATCH_FULL) is refused in words — so no action ever writes one message to two customers. The
 * batch is kept as audit rows of its own (recordType `ReplyBatch`, the batch's id: one row per reply with its customer and record),
 * read and written under the batch's own lock. Every reply also runs the mis-send text check (email-out/mis-send/check.ts
 * otherCustomers: another customer of the record's company named in the text): held (NAMES_OTHER_CUSTOMER) until the text changes or
 * the writer ticks "This text names no other customer" (`namesNoOtherCustomer`, the production notes' R-47 rule).
 *
 * B-SA-061 ("Discuss"): the reply may say which part of its order it is about (`about`: a line, shipment, invoice, deposit request,
 * gate or change request of THIS order — about.ts); another record's id is refused in words ("Not a part of this record."), and a
 * work order stays in office notes (a reply to the customer is never about one).
 */

export interface ReplyInput {
  readonly body: string
  readonly attachments?: readonly string[] | undefined
  readonly batchId?: string | undefined
  // ---- B-TH-050
  readonly replyToMessageId?: string | undefined
  readonly correctsMessageId?: string | undefined
  // ---- B-SA-073: the writer's tick "This text names no other customer" (R-47).
  readonly namesNoOtherCustomer?: boolean | undefined
  /** The writer's tick "The same file is in the factory already: it is right for this customer". */
  readonly sameFileOk?: boolean | undefined
  // ---- B-SA-061: the part of its order the reply is about (a sales order's reply only; never a work order).
  readonly about?: About | undefined
  // ---- B-CP-020: the writer's "Send it anyway" for words that look like a price.
  readonly pricesInWordsOk?: boolean | undefined
  // ---- owr-s1-3 s3.2: the people of the chat the reply names (each `mentionable` in its people read, else 400 MENTION_NOT_IN_CHAT).
  readonly mentions?: readonly string[] | undefined
  /** What goes for a designer (./designer/passes.ts): the office person's own unsent words on this record stay. Set by the API only. */
  readonly keepDraft?: boolean | undefined
  /** The caller's press has an Undo (writeMessage). */
  readonly undoable?: boolean | undefined
  /** What the caller writes in the SAME step as the message: refused there, nothing was sent. Not run again for a repeated key. */
  readonly within?: ((tools: CommandTools, messageId: string) => Promise<void>) | undefined
}

// ---- B-SA-073 ----------------------------------------------------------------------------------------------------------------
/** The audit record type that keeps a Reply to N's batch: one row per reply, keyed by the batch's id. */
export const REPLY_BATCH_RECORD = 'ReplyBatch'

/**
 * Inside the reply's command: the batch takes this record of this customer, or the reply is refused in words — another customer than
 * the batch's (BATCH_TWO_CUSTOMERS), or a 51st record (BATCH_FULL). A record already in the batch is no new record. Serialised on
 * the batch's id, so two replies of one batch sent at once never both pass.
 */
async function joinReplyBatch(tools: CommandTools, batchId: string, thread: ThreadRow): Promise<void> {
  const { tx } = tools
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.reply-batch', ${batchId}::uuid::text), 0))`
  const rows = await tx.auditLog.findMany({ where: { recordType: REPLY_BATCH_RECORD, recordId: batchId }, select: { after: true } })
  const taken = rows.map((row) => (row.after ?? {}) as { partyId?: string | null; recordType?: string; recordId?: string })
  if (taken.some((entry) => entry.partyId !== thread.partyId)) throw replyRefusal('BATCH_TWO_CUSTOMERS')
  const records = new Set(taken.map((entry) => `${entry.recordType}:${entry.recordId}`))
  const key = `${thread.recordType}:${thread.recordId}`
  if (!records.has(key) && records.size >= REPLY_BATCH_MAX) throw replyRefusal('BATCH_FULL')
  tools.audit({ action: 'threads.replyBatch', recordType: REPLY_BATCH_RECORD, recordId: batchId, companyId: thread.companyId, siteId: thread.siteId, after: { partyId: thread.partyId, recordType: thread.recordType, recordId: thread.recordId } })
}
// ---- end B-SA-073 -------------------------------------------------------------------------------------------------------------

/** The 409 of a refused reply: the words at `refusal/<code>`. */
export function replyRefusal(code: ReplyRefusalCode): DomainError {
  const words = REPLY_REFUSAL_WORDS[code]
  return new DomainError('conflict', words.en, [{ path: `refusal/${code}`, ...inWords(words.en, words.it) }])
}

/** The most companies of a tenant a company-less thread's portal readers are looked for in (a tenant has a handful). */
const MAX_COMPANIES = 50

/**
 * Whether someone of the thread's party may read it in the portal now: a person who could use the portal (active, the portal on,
 * the company's terms in force: platform/portal/tasks/people.ts) and whose roles reach the thread (threads.read). A thread with no
 * company (a tenant-wide party's account conversation) is read in each company's portal.
 */
async function portalReaderExists(tx: CommandTx, tenantId: string, thread: ThreadRow, now: Date): Promise<boolean> {
  const partyId = thread.partyId
  if (partyId === null) return false
  const scope: ScopedRecord = scopeOfThread(thread)
  const companies = thread.companyId ? [thread.companyId] : (await tx.company.findMany({ orderBy: { id: 'asc' }, take: MAX_COMPANIES, select: { id: true } })).map((row) => row.id)
  for (const companyId of companies) {
    const readers = await partyReaders(tx, tenantId, partyId, companyId, now)
    if (readers.some((reader) => can(reader.actor, THREADS_READ, scope))) return true
  }
  return false
}

const messageWaits = threadEvents.find((event) => event.type === 'thread.message_waits')!

/** A reply that passed every check, inside its own command. */
interface ReadyReply {
  readonly context: OfficeContext
  readonly actor: Actor
  readonly record: RecordRef
  readonly thread: ThreadRow
  readonly wall: WallScope
  readonly draft: { readonly bodyText: string; readonly attachments: readonly string[] }
  readonly mentions: readonly string[]
  readonly links: { readonly replyToMessageId: string | null; readonly correctsMessageId: string | null }
}

const sharedFilesProblems = (tx: CommandTx, context: OfficeContext, thread: ThreadRow, _wall: WallScope, fileIds: readonly string[], _now: Date, _sameFileOk: boolean): Promise<Issue[]> => attachmentProblems(tx, context, thread, fileIds, 'PARTNER')

/** Never whose the same file is, or where: only that it is no new one. */
function refusedFile(code: 'NO_SHARE_RIGHT' | 'SAME_FILE_ASK' | 'SAME_FILE_HERE', path: string): Issue[] {
  const words = chatDoorWords(code, 'office', 'en')
  return [{ path: `refusal/${code}`, message: words }, { path, message: words }]
}

/**
 * The files of a message that waits: files of this record its writer may open, whose content is this customer's to see, and that the customer has
 * already — or that the writer may share (files.manage over the customer; a designer the office lets write: their own), as every share asks; or, for who
 * manages this customer's orders, their own new file of a moment ago (factory-domain threads/chat/waiting CHAT_SWITCHES). What lies here already with the
 * same content (../files/known-content.ts) may hold it, or ask the writer once: `sameFileOk` is their "it is right for this customer".
 */
async function filesToShowProblems(tx: CommandTx, context: OfficeContext, thread: Pick<ThreadRow, 'recordType' | 'recordId' | 'companyId' | 'siteId' | 'partyId'>, wall: WallScope, fileIds: readonly string[], now: Date, sameFileOk: boolean): Promise<Issue[]> {
  const issues = await attachmentProblems(tx, context, thread, fileIds, 'OFFICE')
  if (issues.length > 0 || fileIds.length === 0 || thread.partyId === null) return issues
  const actor = actorOf(context)
  const rows = await tx.storedFile.findMany({
    where: { id: { in: [...fileIds] } },
    select: { ...OWN_FILE, id: true, companyId: true, partyId: true, visibility: true, sha256: true, contentType: true, supersededAt: true },
  })
  const walled = await contentWalledFor(tx, thread.partyId, fileIds)
  const carried = new Set((await tx.message.findMany({ where: { held: false /* a mail that was taken back never went */, attachmentFileIds: { hasSome: [...fileIds] } }, select: { attachmentFileIds: true } })).flatMap((message) => message.attachmentFileIds))
  const { partyId } = thread
  const known = await knownContentOf(tx, rows, { partyId, writerId: context.actorId })
  const own = designerStepOf(actor, thread.recordType, wall) === 'WRITE'
  const byId = new Map(rows.map((row) => [row.id, row] as const))
  return fileIds.flatMap((fileId, index): Issue[] => {
    const file = byId.get(fileId)!
    const path = `body/attachments/${index}`
    if (walled.has(fileId) || (file.partyId !== null && file.partyId !== thread.partyId)) return [{ path, message: CONTENT_WALL_WORDS }]
    // No copy without its place and camera data can be made of it, so the customer could never open it: said now, not to them later.
    if (isPicture(file.contentType) && !isStrippable(file.contentType)) {
      const why = chatDoorWords('PICTURE_STAYS', 'office', 'en')
      return [{ path: 'refusal/PICTURE_STAYS', message: why }, { path, message: why }]
    }
    if (file.visibility.includes('PARTNER')) return []
    // An earlier version is never shared more widely (the database holds the same rule): the newest one goes.
    if (file.supersededAt !== null) return [{ path, ...inWords('There is a newer version of this file: take that one.', 'C’è una versione più nuova di questo file: prendi quella.') }]
    const at = { companyId: file.companyId, siteId: null, partyId }
    const shares = (own && file.createdById === context.actorId) || can(actor, FILES_MANAGE, at)
    const mine = !shares && can(actor, ORDERS_MANAGE, at) && mayOwnFileGo({ ...file, onAMessage: carried.has(fileId) }, context.actorId, now)
    if (!shares && !mine) return refusedFile('NO_SHARE_RIGHT', path)
    const { asNew, anothers } = known.get(fileId)!
    const word = wordFor(actor, { companyId: file.companyId, partyId }, mine ? asNew : anothers)
    if (word === 'GOES' || (word === 'ASK' && sameFileOk)) return []
    return refusedFile(word === 'ASK' ? 'SAME_FILE_ASK' : 'SAME_FILE_HERE', path)
  })
}

/**
 * The files of a message that waited, asked again by its writer's rights of NOW, before one of them is shown (chat/waiting.ts). `writtenAt`: "a file of a
 * moment ago" is meant at the press, however late it goes. One that is shown already (a try after a crash) is not asked twice.
 */
export async function mayShowFiles(caller: CommandCaller, record: RecordRef, fileIds: readonly string[], writtenAt: Date, sameFileOk: boolean): Promise<void> {
  if (fileIds.length === 0) return
  const context = contextOf(caller) as OfficeContext
  // By the record itself while nobody wrote about it: an order made in the seconds this waited has no conversation yet.
  const issues = await caller.withClient((client) => showProblemsOf(client, context, record, fileIds, sameFileOk, writtenAt))
  if (issues.length > 0) throw new ValidationError('The reply is not valid.', issues, 'La risposta non va bene.')
}

/** What holds these files of the record back from its customer (none: they may go), for who writes now: the box's look, an e-mail (../email-out/files-shown.ts). */
export async function showProblemsOf(client: Parameters<typeof openedRecord>[0], context: OfficeContext, record: RecordRef, fileIds: readonly string[], sameFileOk: boolean, writtenAt: Date = serverClock.now()): Promise<Issue[]> {
  const { thread, scope } = await openedRecord(client, context, record)
  const at = thread ?? { recordType: record.type, recordId: record.id, companyId: scope.companyId ?? null, siteId: scope.siteId ?? null, partyId: scope.partyId ?? null }
  return filesToShowProblems(client as unknown as CommandTx, context, at, scope, fileIds, writtenAt, sameFileOk)
}

/** What the box says about these files before the press: each one's word (GOES, or why not), the same as at the press. */
export async function lookAtFiles(caller: CommandCaller, record: RecordRef, fileIds: readonly string[]): Promise<{ files: { fileId: string; word: 'GOES' | 'ASK' | 'STAYS' | 'NO' }[] }> {
  const context = contextOf(caller) as OfficeContext
  const at = (await caller.withClient((client) => writePlaceOf(client, record))) ?? record
  const issues = await caller.withClient(async (client) => {
    const { thread, scope } = await openedRecord(client, context, at)
    if (!mayOnThread(actorOf(context), THREADS_POST, at.type, scope)) throw new ForbiddenError()
    return filesToShowProblems(client as unknown as CommandTx, context, thread ?? { recordType: at.type, recordId: at.id, companyId: scope.companyId ?? null, siteId: scope.siteId ?? null, partyId: scope.partyId ?? null }, scope, fileIds, serverClock.now(), false)
  })
  const said = (index: number): 'GOES' | 'ASK' | 'STAYS' | 'NO' => {
    const issue = issues.find((one) => one.path === `body/attachments/${index}`)
    if (!issue) return 'GOES'
    return issue.message === chatDoorWords('SAME_FILE_ASK', 'office', 'en') ? 'ASK' : issue.message === chatDoorWords('SAME_FILE_HERE', 'office', 'en') ? 'STAYS' : 'NO'
  }
  return { files: fileIds.map((fileId, index) => ({ fileId, word: said(index) })) }
}

/** Every check of a message to the customer (this file's head), in one command that then writes it (`write`): the message now, or what waits. */
async function checkedReply<T>(caller: CommandCaller, asked: RecordRef, given: ReplyInput, act: { readonly name: Permission; readonly idempotencyKey?: string | undefined; /** Its files may still be the office's own: they are shown when it goes. */ readonly toShow?: boolean }, write: (tools: CommandTools, ready: ReadyReply) => Promise<T>): Promise<T> {
  // ---- B-SA-048 (review F-6): a reply about a change request goes into its order's conversation (one place to talk).
  const place = await caller.withClient((client) => writePlaceOf(client, asked))
  const record = place ?? asked
  const input = place ? inPlace(asked, given) : given
  // ---- end B-SA-048
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const draft = { bodyText: cleanBody(input.body), mentions: [] as string[], attachments: uniqueIds(input.attachments), forFloor: false }
  // B-SA-061: an about only on a sales order's reply, and never a work order (office only): refused in words before anything is read.
  const problems = [...noteProblems(draft), ...aboutShapeProblems(record.type, input.about, 'PARTNER')]
  if (problems.length > 0) throw new ValidationError('The reply is not valid.', problems, 'La risposta non va bene.')
  const { thread: existing, scope, on } = await caller.withClient(async (client) => {
    const read = await officeRecord(client, record)
    return { ...read, on: await orderWallHolds(client, context, record, read.scope) }
  })
  if (!mayOnThread(actor, THREADS_READ, record.type, scope) || !on) throw new NotFoundError('Record not found.')
  if (!mayOnThread(actor, THREADS_POST, record.type, scope)) throw new ForbiddenError()
  if (!mayShare(record.type)) throw notShareableRefusal()
  if (writtenByMailOnly(record.type)) throw byMailOnlyRefusal()
  assertTellsCustomer(context, record.type, scope) // a factory designer writes to the office; the office writes to the customer
  if (scope.partyId === null) throw replyRefusal('NO_PARTY')
  if (existing && existing.status !== 'OPEN') throw replyRefusal('CLOSED')
  // ---- session 5 N23: floor people read a chat the office opened with the floor (a bridge) — words that look like a price are held
  // HARD there (409 refusal/FLOOR_PRICE, as a note for the floor: no "send it anyway", `pricesInWordsOk` does not lift it).
  if (record.type === 'ChatGroup' && (await caller.withClient((client) => isFloorBridge(client, record.id)))) {
    const held = floorPriceHeld(draft.bodyText)
    if (held) throw held
  }
  // ---- end session 5
  // ---- B-CP-020 (customer page plan O5, L3): words that look like a price, held once with a warning (no amount repeated).
  const priced = pricesInWordsHeld(draft.bodyText, 'reply', record.type, input.pricesInWordsOk)
  if (priced) throw priced
  // ---- end B-CP-020
  // ---- owr-s1-3 s3.2: whom it names — checked before anything is written (a mention never opens the chat to a person outside it).
  const mentions = await chatMentionProblems(caller, record, input.mentions)
  // ---- end owr-s1-3

  // The designer's wall: a designer who may write shows their own pictures with the message (they hold no right over sharing); not sent, they are
  // the office's again.
  const own = !act.toShow && designerStepOf(actor, record.type, scope) === 'WRITE' && draft.attachments.length > 0 && scope.partyId ? { shownFor: newId(), record, partyId: scope.partyId, fileIds: draft.attachments } : null
  if (own) await showFiles(caller, context, { ...own, sameFileOk: input.sameFileOk === true }, (file) => file.createdById === context.actorId)
  const notSent = async (error: unknown): Promise<never> => {
    if (own) {
      await command(caller, { name: 'threads.designerPass.hideAgain', input: { shownFor: own.shownFor } }, async (tools) => {
        await hideFiles(tools, { ...own, companyId: scope.companyId ?? null })
        tools.audit({ recordType: record.type, recordId: record.id, companyId: scope.companyId ?? null, after: { shownFor: own.shownFor, notSent: true } })
        return null
      })
    }
    throw error
  }

  const { result } = await command(
    caller,
    { name: act.name, idempotencyKey: act.idempotencyKey, input: { recordType: record.type, recordId: record.id, bodyText: draft.bodyText, attachments: draft.attachments, batchId: input.batchId ?? null, replyToMessageId: input.replyToMessageId ?? null, correctsMessageId: input.correctsMessageId ?? null, /* asked once */ sameFileOk: input.sameFileOk === true, /* B-SA-073 */ namesNoOtherCustomer: input.namesNoOtherCustomer === true, /* B-SA-061 */ about: input.about ?? null, /* B-CP-020 */ pricesInWordsOk: input.pricesInWordsOk === true, /* owr-s1-3 */ ...(mentions.length === 0 ? {} : { mentions }) } },
    async (tools) => {
      const { thread } = await ensureThread(tools, record, context.actorId)
      // The thread as it is now (made by this command or a racing one): its scope decides — with its wall party, as the note route
      // checks it since B-PR-08a part 2 (a record never shared is refused before this; the rule stays the one rule).
      const wall = await wallScopeOf(tools.tx, thread)
      if (!mayOnThread(actor, THREADS_READ, record.type, wall)) throw new NotFoundError('Record not found.')
      if (!mayOnThread(actor, THREADS_POST, record.type, wall)) throw new ForbiddenError()
      if (thread.partyId === null) throw replyRefusal('NO_PARTY')
      if (thread.status !== 'OPEN') throw replyRefusal('CLOSED')
      if (!(await portalReaderExists(tools.tx, context.tenantId, thread, tools.now))) throw replyRefusal('NO_PORTAL')
      // ---- B-SA-073: the mis-send text check (another customer of the company named), then the batch's one customer and 50 records.
      if (input.namesNoOtherCustomer !== true && (await otherCustomers(tools.tx, draft.bodyText, thread.partyId, thread.companyId)).length > 0) throw replyRefusal('NAMES_OTHER_CUSTOMER')
      if (input.batchId) await joinReplyBatch(tools, input.batchId, thread)
      // ---- end B-SA-073
      const links = { replyToMessageId: input.replyToMessageId ?? null, correctsMessageId: input.correctsMessageId ?? null } // B-TH-050
      const issues = [
        ...(await (act.toShow ? filesToShowProblems : sharedFilesProblems)(tools.tx, context as OfficeContext, thread, wall, draft.attachments, tools.now, input.sameFileOk === true)),
        ...(await messageLinkProblems(tools.tx, thread, links, { direction: 'OUTBOUND', channel: 'PORTAL' })),
        ...(await aboutProblems(tools.tx, actor, thread, input.about, 'PARTNER')), // B-SA-061
      ]
      // Only the writer's word is missing: 409, as every question of the box.
      if (issues.length > 0 && issues.every((issue) => issue.path === 'refusal/SAME_FILE_ASK' || issues.some((other) => other.path === 'refusal/SAME_FILE_ASK' && other.message === issue.message))) throw new DomainError('conflict', issues[0]!.message, issues)
      if (issues.length > 0) throw new ValidationError('The reply is not valid.', issues, 'La risposta non va bene.')
      return write(tools, { context: context as OfficeContext, actor, record, thread, wall, draft, mentions, links })
    },
  ).catch(notSent)
  return result
}

/** The command of a reply (its receipts carry the name). */
export const REPLY_COMMAND = 'threads.postReply'

/** POST /threads/<type>/<id>/replies (threads.postReply): the reply, the thread made with it when the record has none yet. */
export async function postPortalReply(caller: CommandCaller, record: RecordRef, input: ReplyInput, idempotencyKey?: string): Promise<{ thread: ThreadView; message: MessageView }> {
  return checkedReply(caller, record, input, { name: REPLY_COMMAND, idempotencyKey }, async (tools, { context, actor, record: at, thread, wall, draft, mentions, links }) => {
    const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
    const message = await writeMessage(tools, thread, {
      direction: 'OUTBOUND',
      channel: 'PORTAL',
      author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null },
      bodyText: draft.bodyText,
      attachments: draft.attachments,
      ...(input.batchId ? { batchId: input.batchId } : {}),
      ...links, // B-TH-050
      ...(input.about ? { about: input.about } : {}), // B-SA-061
      ...(input.undoable ? { undoable: true } : {}),
    })
    await input.within?.(tools, message.id)
    await answersTalkBefore(tools, context, at)
    // ---- owr-s1-3 s3.2: the ChatMention rows and the bell, as each named office person's own walls allow (an order's: the order wall).
    const plan = await mentionPlanIn(tools.tx, context.tenantId, mentions, at, wall, tools.now)
    await writeChatMentions(tools, { id: message.id, threadId: thread.id, partyId: thread.partyId, recordType: thread.recordType, recordId: thread.recordId, companyId: thread.companyId, siteId: thread.siteId, authorId: context.actorId }, plan)
    // ---- end owr-s1-3
    // The designer's wall: a designer the office lets write is never alone with the customer: the office is told.
    if (designerStepOf(actor, at.type, wall) !== null) tools.emit({ type: 'thread.designer_wrote', subject: thread.recordId, companyId: thread.companyId, payload: { messageId: message.id, recordType: thread.recordType, recordId: thread.recordId, userId: context.actorId, partyId: thread.partyId } })
    if (!input.keepDraft) await clearDraftInCommand(tools, context.actorId, at) // B-TH-092
    const current = await tools.tx.thread.findUniqueOrThrow({ where: { id: thread.id }, select: THREAD_OFFICE })
    const attachments = await visibleAttachments(tools.tx, context, message.attachmentFileIds)
    // tw-s S.1: the quote counts the files of what it answers through the writer's own file walls.
    const linked = await messageLinksOf(tools.tx, thread.id, [message], { sharedOnly: false, workerShown: true, visibleFiles: (fileIds) => visibleAttachments(tools.tx, context, fileIds) })
    const view = messageViewOf(message, attachments, true, linked)
    return { thread: threadViewOf(current), message: plan.written.length === 0 ? view : { ...view, mentions: plan.written } } // owr-s1-3: whom it named
  })
}

/**
 * The same message, not gone yet: it waits on the server until its time (./chat/waiting.ts), with what it says as it was written. Checked now, and
 * once more when it goes.
 */
export async function replyWaits(caller: CommandCaller, record: RecordRef, input: ReplyInput, wait: { readonly goesInMs: number; readonly extra: Prisma.InputJsonObject }, idempotencyKey?: string): Promise<{ waitId: string }> {
  return checkedReply(caller, record, input, { name: 'threads.chatWait', idempotencyKey, toShow: true }, async (tools, { context, record: at, thread, draft }) => {
    const id = newId()
    const goesAt = new Date(tools.now.getTime() + wait.goesInMs)
    await tools.tx.chatWait.create({
      data: { id, companyId: thread.companyId, partyId: thread.partyId!, recordType: at.type, recordId: at.id, authorId: context.actorId, bodyText: draft.bodyText, attachmentFileIds: [...draft.attachments], extra: wait.extra, state: 'WAITS', goesAt, createdAt: tools.now, updatedAt: tools.now },
      select: { id: true },
    })
    // Never its words: they are nobody's but its writer's until it goes.
    tools.audit({ recordType: 'ChatWait', recordId: id, companyId: thread.companyId, siteId: thread.siteId, after: { recordType: at.type, recordId: at.id, state: 'WAITS', goesAt: goesAt.toISOString(), attachments: draft.attachments.length } })
    tools.emit(eventFor(messageWaits, { subject: at.id, companyId: thread.companyId, siteId: thread.siteId, payload: { waitId: id, recordType: at.type, recordId: at.id, goesAt: goesAt.toISOString() } }))
    await clearDraftInCommand(tools, context.actorId, at)
    return { waitId: id }
  })
}

