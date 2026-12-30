import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { SALES_INQUIRIES_MANAGE } from '@nexus/factory-domain/sales/inquiries/permissions'
import { cleanBody, excerptOf, MAX_BODY_LENGTH, type AuthorKind } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTx } from '../../core/command'
import { actorOf } from '../../core/context'
import { erasedAmong, erasedForOutside } from './feed-depth'
import { mayOnThread, mayShare, wallScopeOf } from './records'
import { wordsWhere } from './designer-wall' // the designer's wall
import { customerNameFor, inOwnLanguage, writtenFor } from './reader-words'
import { orderWallHolds } from './order-wall'
import { contextOf, ensureThread, officeRecord, writeMessage, type RecordRef } from './threads'
import { walledForOutside } from '../files/content-wall' // fix-wall-1
import { workerGatesFor } from '../../modules/people/privacy/worker-gate' // tw-s S.2: a pinned floor note behind the site's gate
import { shownFactoryAuthorsFor } from './chat/faces' // owr-s1-1 step 4: THE face rule on a portal reader's pins
import { deletionsOf } from './chat/deleted' // owr-s1-2 (R18): a pinned message deleted for everyone is blanked

/**
 * B-TH-091 (threads plan TH-9, N4, L2-G11; T2-F07 "2 pinned", T3-F12 "Pin for everyone", PROJ.thread-F06, O-SAL-INQ-LIST.pane-facts-F06;
 * wall W08 / T08): pins — a message (and so the files it carries) pinned on its conversation for everyone on the record, never a
 * personal bookmark and never a copy of the text: the line points at the message.
 *
 *   GET    /threads/<type>/<id>/pins                 the conversation's pins, oldest pin first: the office every pin (who pinned it,
 *                                                    when); a portal reader only the pins of messages shared with its own customer
 *                                                    (the database's partner policy: a pin carries its message's party, an office note's
 *                                                    pin none) — never who pinned it, never a pin of an office note
 *   PUT    /threads/<type>/<id>/pins/<messageId>     pin (threads.post over the record): a message of this conversation, not a mail
 *                                                    in its undo window or taken back; pinning one already pinned changes nothing
 *   DELETE /threads/<type>/<id>/pins/<messageId>     unpin (the same right); the history keeps who did it
 *   POST   /threads/Inquiry/<id>/pins/note           a request's own office note (Inquiry.note) moved into the conversation as an office
 *                                                    note, pinned first — one place for office notes (threads.post and sales.inquiries.
 *                                                    manage over the request); the field is emptied in the same command
 *
 * A pinned message erased after a privacy request stays pinned as a "removed" line (its words are gone, the pin is not).
 */

/** The most pins one conversation keeps (the popover scrolls; more is no longer a pin). */
export const PINS_MAX = 50

export const PIN_WORDS = Object.freeze({
  HELD: {
    it: 'Una mail ancora nel tempo per annullare l’invio, o ripresa, non si fissa.',
    en: 'A mail still in its undo window, or taken back, is not pinned.',
  },
  FULL: {
    it: `Questa conversazione ha già ${PINS_MAX} messaggi fissati: togline uno prima.`,
    en: `This conversation already has ${PINS_MAX} pinned messages: unpin one first.`,
  },
  NO_NOTE: {
    it: 'Questa richiesta non ha una nota da spostare nella conversazione.',
    en: 'This request has no note to move into the conversation.',
  },
  NOTE_ONLY_REQUEST: {
    it: 'Solo la nota di una richiesta si sposta nella conversazione come nota fissata.',
    en: 'Only a request’s note moves into the conversation as a pinned note.',
  },
})

const refusal = (code: keyof typeof PIN_WORDS): DomainError => new DomainError('conflict', PIN_WORDS[code].en, [{ path: `refusal/${code}`, ...inWords(PIN_WORDS[code].en, PIN_WORDS[code].it) }], { en: PIN_WORDS[code].en, it: PIN_WORDS[code].it })

const keyOf = (threadId: string, messageId: string): string => `pin:${threadId}:${messageId}`

export interface PinView {
  readonly messageId: string
  readonly pinnedAt: string
  /** Office only: who pinned it. */
  readonly pinnedBy?: { readonly id: string; readonly name: string | null }
  readonly message: {
    /** Null: a floor worker the site's gate keeps back (tw-s S.2, as the note's card). */
    readonly authorName: string | null
    /** owr-s1-1, portal only: a factory writer not given to the customer ("The factory"). */
    readonly authorHidden?: boolean
    /** owr-s1-2 (R18): deleted for everyone (no words, no files). */
    readonly deleted?: boolean
    /** tw-s S.2, office only: who wrote it (a WORKER with no name: "A person on the floor"). */
    readonly authorKind?: AuthorKind
    /** One line of its words (empty when it carries files only). */
    readonly excerpt: string
    readonly at: string
    /** Office only: OFFICE (a note) or PARTNER (shared with the customer or supplier). */
    readonly audience?: 'OFFICE' | 'PARTNER'
    readonly attachmentCount: number
    /** Erased after a privacy request: the line says "removed". */
    readonly removed: boolean
  }
}

type Reader = FactoryClient | CommandTx

/** The pins of a thread as the reader's client reads them (a portal client: its own customer's only), with their messages. */
async function pinsOf(client: Reader, threadId: string, office: boolean, /* the designer's wall */ words: Prisma.MessageWhereInput = {}): Promise<{ pins: Omit<PinView, 'message'>[]; messages: Map<string, { id: string; authorKind: AuthorKind; authorName: string | null; bodyText: string; at: Date; audience: 'OFFICE' | 'PARTNER'; attachmentFileIds: string[] }> }> {
  const rows: { messageId: string; pinnedAt: Date; pinnedById: string | null }[] = office
    ? await client.threadPin.findMany({ where: { threadId }, orderBy: [{ pinnedAt: 'asc' }, { id: 'asc' }], take: PINS_MAX, select: { messageId: true, pinnedAt: true, pinnedById: true } })
    : (await client.threadPin.findMany({ where: { threadId, partyId: { not: null } }, orderBy: [{ pinnedAt: 'asc' }, { id: 'asc' }], take: PINS_MAX, select: { messageId: true, pinnedAt: true } })).map((row) => ({ ...row, pinnedById: null as string | null }))
  const messageRows = rows.length === 0 ? [] : await client.message.findMany({ where: { AND: [{ threadId, id: { in: rows.map((row) => row.messageId) }, ...(office ? {} : { audience: 'PARTNER' as const }) }, words] }, select: { id: true, /* tw-s S.2 */ authorKind: true, authorName: true, bodyText: true, at: true, audience: true, attachmentFileIds: true } })
  const messages = new Map(messageRows.map((row) => [row.id, row]))
  const names = office ? new Map((await client.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => (row.pinnedById ? [row.pinnedById] : [])))] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName])) : new Map<string, string>()
  return {
    pins: rows.filter((row) => messages.has(row.messageId)).map((row) => ({ messageId: row.messageId, pinnedAt: toUtcIso(row.pinnedAt), ...(office && row.pinnedById ? { pinnedBy: { id: row.pinnedById, name: names.get(row.pinnedById) ?? null } } : {}) })),
    messages,
  }
}

/** `workerShown` (tw-s S.2, B3): the site's PERFORMANCE gate lets the office read who wrote a floor note; else the pin names nobody. */
// owr-s1-1 step 4: `shown` (a portal reader's; null for the office): the factory messages whose writer it may read by name — any other
// factory writer of a pinned message is hidden (THE face rule: "The factory").
function viewsOf(read: Awaited<ReturnType<typeof pinsOf>>, removed: ReadonlySet<string>, office: boolean, /* fix-wall-1 */ walled: ReadonlySet<string>, /* tw-s S.2 */ workerShown: boolean, /* owr-s1-1 */ shown: ReadonlySet<string> | null = null, /* owr-s1-2 */ gone: ReadonlySet<string> = new Set()): PinView[] {
  return read.pins.map((pin) => {
    const message = read.messages.get(pin.messageId)!
    const hidden = message.authorKind === 'WORKER' && !workerShown // tw-s S.2
    const faceHidden = shown !== null && message.authorKind !== 'PARTY' && !shown.has(message.id) // owr-s1-1
    const deleted = gone.has(message.id) // owr-s1-2 (R18): deleted for everyone — no words, no files, for every reader
    return {
      ...pin,
      message: { authorName: hidden || faceHidden ? null : message.authorName, ...(faceHidden ? { authorHidden: true } : {}), ...(deleted ? { deleted: true } : {}), excerpt: deleted ? '' : excerptOf(message.bodyText), at: toUtcIso(message.at), ...(office ? { audience: message.audience, /* tw-s S.2 */ authorKind: message.authorKind } : {}), attachmentCount: deleted ? 0 : message.attachmentFileIds.filter((fileId) => !walled.has(fileId)).length /* fix-wall-1 */, removed: removed.has(message.id) },
    }
  })
}

/** GET /threads/<type>/<id>/pins: the office's every pin; a portal reader's, only of messages shared with it. */
export async function listPins(caller: CommandCaller, record: RecordRef): Promise<{ pins: PinView[] }> {
  const context = contextOf(caller)
  const office = context.audience === 'office'
  if (!office && context.audience !== 'partner') throw new ForbiddenError()
  if (!office && !mayShare(record.type)) return { pins: [] }
  const actor = actorOf(context)
  const read = await caller.withClient(async (client) => {
    if (office) {
      const found = await officeRecord(client, record)
      if (!mayOnThread(actor, THREADS_READ, record.type, found.scope) || !(await orderWallHolds(client, context, record, found.scope))) throw new NotFoundError('Record not found.')
      if (!found.thread) return null
      const pins = await pinsOf(client, found.thread.id, true, wordsWhere(actor, record.type, found.scope))
      // tw-s S.2 (B3, worker privacy): a pinned floor note names its writer only through the thread's site's gate, as its card does —
      // the gate read once, and only when a pinned message is a floor worker's.
      const gates = await workerGatesFor(client, [...pins.messages.values()].some((message) => message.authorKind === 'WORKER') ? [found.thread.siteId] : [])
      const removed = await erasedAmong(client, [...pins.messages.values()])
      const customer = await customerNameFor(client, actor, record.type, found.scope) // the designer's wall: the customer, never its person
      for (const message of await inOwnLanguage(client, context.actorId, [...pins.messages.values()])) pins.messages.set(message.id, writtenFor(message, customer))
      return { pins, removed, workerShown: gates.at(found.thread.siteId).open, /* owr-s1-2 */ gone: new Set((await deletionsOf(client, { userId: null }, [...pins.messages.keys()])).erased.keys()) }
    }
    // Row-level security shows a partner only its own party's thread and pins; "none" and "not yours" look the same.
    const partyId = context.audience === 'partner' ? context.partyId : null
    const thread = await client.thread.findFirst({ where: { recordType: record.type, recordId: record.id }, select: { id: true, companyId: true, siteId: true, partyId: true } })
    // owr-s1-1 (D2 a): the thread's scope with its group's facts (a chat group's people: the group wall).
    if (!thread || partyId === null || thread.partyId !== partyId || !mayOnThread(actor, THREADS_READ, record.type, await wallScopeOf(client, { ...thread, recordType: record.type, recordId: record.id }))) return null
    // A portal reader never reads a floor note (an office note): no gate to read.
    const pins = await pinsOf(client, thread.id, false)
    return { pins, removed: null, workerShown: false, /* owr-s1-2 */ gone: new Set((await deletionsOf(client, { userId: null }, [...pins.messages.keys()])).erased.keys()) }
  })
  if (!read) return { pins: [] }
  const removed = read.removed ?? (await erasedForOutside(caller, context.tenantId, [...read.pins.messages.values()]))
  // fix-wall-1: a portal reader's count leaves out a file whose content is another customer's (it never sees it).
  const walled = office ? new Set<string>() : await walledForOutside(caller, [...read.pins.messages.values()].flatMap((message) => message.attachmentFileIds))
  // owr-s1-1 step 4: THE face rule on a portal reader's pins (a factory writer not given to the customer is "The factory").
  const shown = office || context.audience !== 'partner' ? null : await shownFactoryAuthorsFor(caller, context.tenantId, context.partyId, [...read.pins.messages.values()].filter((message) => message.authorKind !== 'PARTY').map((message) => message.id))
  return { pins: viewsOf(read.pins, removed, office, walled, read.workerShown, shown, read.gone) }
}

/** The office writer's thread of the record (threads.post over it), or the refusal. */
async function writableThread(caller: CommandCaller, record: RecordRef) {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const found = await caller.withClient(async (client) => {
    const read = await officeRecord(client, record)
    return { ...read, on: await orderWallHolds(client, context, record, read.scope) }
  })
  if (!mayOnThread(actor, THREADS_READ, record.type, found.scope) || !found.on) throw new NotFoundError('Record not found.')
  if (!mayOnThread(actor, THREADS_POST, record.type, found.scope)) throw new ForbiddenError('Pinning needs the right to write on this conversation.', 'Per fissare un messaggio ti serve il permesso di scrivere in questa chat.')
  return { context, actor, thread: found.thread, words: wordsWhere(actor, record.type, found.scope) }
}

/** PUT /threads/<type>/<id>/pins/<messageId>: pin a message for everyone on the record. */
export async function pinMessage(caller: CommandCaller, record: RecordRef, messageId: string, idempotencyKey?: string): Promise<{ pins: PinView[] }> {
  const { context, thread, words } = await writableThread(caller, record)
  if (!thread || !isUuid(messageId)) throw new NotFoundError('Not a message of this conversation.')
  await command(caller, { name: 'threads.pin', idempotencyKey, input: { recordType: record.type, recordId: record.id, messageId } }, async (tools) => {
    const message = await tools.tx.message.findFirst({ where: { AND: [{ id: messageId, threadId: thread.id }, words] }, select: { id: true, held: true } })
    if (!message) throw new NotFoundError('Not a message of this conversation.')
    if (message.held) throw refusal('HELD')
    // ---- fix-pg-1: a second pin changes nothing — and says so in the audit (command() audits every write; without a row the
    // command refused with a 500), as a follow that changes nothing does (followers.ts threads.followUnchanged).
    const pinnedAlready = await tools.tx.threadPin.findFirst({ where: { threadId: thread.id, messageId }, select: { id: true } })
    if (pinnedAlready) {
      tools.audit({ action: 'threads.pinUnchanged', recordType: 'ThreadPin', recordId: pinnedAlready.id, companyId: thread.companyId, siteId: thread.siteId, after: { threadId: thread.id, messageId, pinned: true } })
      return null
    }
    // ---- end fix-pg-1
    if ((await tools.tx.threadPin.count({ where: { threadId: thread.id } })) >= PINS_MAX) throw refusal('FULL')
    const id = newId()
    // The pin's party is the message's, copied by the database (the app never writes it).
    await tools.tx.threadPin.create({ data: { id, threadId: thread.id, messageId, key: keyOf(thread.id, messageId), pinnedById: context.actorId, pinnedAt: tools.now, createdAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'threads.pin', recordType: 'ThreadPin', recordId: id, companyId: thread.companyId, siteId: thread.siteId, after: { threadId: thread.id, messageId } })
    return null
  })
  return listPins(caller, record)
}

/** DELETE /threads/<type>/<id>/pins/<messageId>: unpin (a message not pinned: nothing changes). */
export async function unpinMessage(caller: CommandCaller, record: RecordRef, messageId: string, idempotencyKey?: string): Promise<{ pins: PinView[] }> {
  const { thread, words } = await writableThread(caller, record)
  if (!thread || !isUuid(messageId)) throw new NotFoundError('Not a message of this conversation.')
  await command(caller, { name: 'threads.unpin', idempotencyKey, input: { recordType: record.type, recordId: record.id, messageId } }, async (tools) => {
    // The designer's wall: a pin on the customer's words is not a designer's to take off (it reads as not pinned).
    const pin = await tools.tx.threadPin.findFirst({ where: { threadId: thread.id, messageId, message: { is: words } }, select: { id: true } })
    // ---- fix-pg-1: a message not pinned changes nothing, audited as such (see pinMessage).
    if (!pin) {
      tools.audit({ action: 'threads.unpinUnchanged', recordType: 'Message', recordId: messageId, companyId: thread.companyId, siteId: thread.siteId, after: { threadId: thread.id, messageId, pinned: false } })
      return null
    }
    // ---- end fix-pg-1
    await tools.tx.threadPin.delete({ where: { id: pin.id } })
    tools.audit({ action: 'threads.unpin', recordType: 'ThreadPin', recordId: pin.id, companyId: thread.companyId, siteId: thread.siteId, before: { threadId: thread.id, messageId } })
    return null
  })
  return listPins(caller, record)
}

/**
 * POST /threads/Inquiry/<id>/pins/note (L2-G11): the request's own note moved into its conversation — an office note in the person's
 * name with the note's words, pinned, and the request's note emptied, in ONE command (the thread made when it has none).
 */
export async function pinRequestNote(caller: CommandCaller, record: RecordRef, idempotencyKey?: string): Promise<{ pins: PinView[]; messageId: string }> {
  if (record.type !== 'Inquiry') throw refusal('NOTE_ONLY_REQUEST')
  const { context, actor } = await writableThread(caller, record)
  const { result } = await command(caller, { name: 'threads.pinRequestNote', idempotencyKey, input: { recordType: record.type, recordId: record.id } }, async (tools) => {
    const request = await tools.tx.inquiry.findUnique({ where: { id: record.id }, select: { id: true, companyId: true, partyId: true, note: true, version: true } })
    if (!request) throw new NotFoundError('Record not found.')
    if (!can(actor, SALES_INQUIRIES_MANAGE, { companyId: request.companyId, partyId: request.partyId })) throw new ForbiddenError('Moving the request’s note needs the right to manage requests.', 'Per spostare la nota della richiesta ti serve il permesso di gestire le richieste.')
    const words = cleanBody(request.note ?? '').slice(0, MAX_BODY_LENGTH)
    if (words === '') throw refusal('NO_NOTE')
    const { thread } = await ensureThread(tools, record, context.actorId)
    if (!mayOnThread(actor, THREADS_POST, record.type, await wallScopeOf(tools.tx, thread))) throw new ForbiddenError()
    if ((await tools.tx.threadPin.count({ where: { threadId: thread.id } })) >= PINS_MAX) throw refusal('FULL')
    const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
    const message = await writeMessage(tools, thread, { direction: 'INTERNAL_NOTE', channel: 'APP', author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null }, bodyText: words })
    const pinId = newId()
    await tools.tx.threadPin.create({ data: { id: pinId, threadId: thread.id, messageId: message.id, key: keyOf(thread.id, message.id), pinnedById: context.actorId, pinnedAt: tools.now, createdAt: tools.now }, select: { id: true } })
    await tools.tx.inquiry.update({ where: { id: request.id }, data: { note: null, version: request.version + 1, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ action: 'threads.pinRequestNote', recordType: 'Inquiry', recordId: request.id, companyId: request.companyId, before: { note: 'SET' }, after: { note: null, messageId: message.id, pinId } })
    return { messageId: message.id }
  })
  return { ...(await listPins(caller, record)), messageId: result.messageId }
}
