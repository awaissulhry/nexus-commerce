import type { SystemSays } from '@nexus/factory-domain/threads/system-says'
import { productNamesIn, type ReaderLocale, wordsSaidFor } from '../portal/product-name'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { FILES_READ, THREADS_MANAGE, THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { saidAlways, said, inWords, ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import {
  audienceOf,
  cleanBody,
  FLOOR_NOTE_REFUSAL,
  newReplyToken,
  noteMayGoToFloor,
  noteProblems,
  threadMachine,
  uniqueIds,
  type AuthorKind,
  type MessageChannel,
  type MessageDirection,
  type ThreadStatus,
} from '@nexus/factory-domain/threads/rules'
import { decodeCursor, encodeCursor, type TimelineCursor } from '@nexus/factory-domain/threads/timeline'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { workerGatesFor } from '../../modules/people/privacy/worker-gate'
import { heldRoles, heldRolesOf } from '../auth/roles/access'
import { audienceSees, type FileAudience, type Viewer } from '../files/rules'
import type { AttachmentView, MessageView, ThreadView } from './contract'
import { followInCommand } from './followers'
import { mayOnThread, resolveRecord, type RecordScope } from './records'
import { writtenByMailOnly } from '@nexus/factory-domain/threads/by-mail-only'
import { byMailOnlyRefusal, mayShare, notShareableRefusal } from './records' // B-PR-08a
import { wallScopeOf, type WallScope } from './records' // B-PR-08a part 2
import { designerStepOf, livePartyOf } from './records' // B-SA-002; the designer's wall
import { orderMadeOf, threadPlaceOf, writePlaceOf } from './records' // B-SA-048
// ---- B-TH-027 / B-TH-028: the reader's own read mark; the office's head (who answers, what waits).
import { serverClock } from '../../core/time'
import { headOf } from './owner'
import { readingOf, whoOf, type Reading } from './reads'
import { peopleTagsOf, taggedFirst, tagLanguageOf, type TaggedPerson } from './people-tags' // T7
// B-TH-083: a measurement sheet on a card is locked for an office reader without sales.measurements.view.
import { isMeasurementSheet, MEASUREMENT_SHEET_PERMISSION } from '@nexus/factory-domain/files/measurements'
import { readableLinesOn, readableLinesOutside, sheetOpenerOf } from './file-sight' // session 6 (N22)
import { customerNameFor, faceChannel, inOwnLanguage, writtenFor } from './reader-words'
import { assertTellsCustomer, contactOf, onlyOffice, wordsWhere } from './designer-wall' // the designer's wall
import { designsSomewhere, type ContactStep } from '@nexus/factory-domain/threads/designer/contact'
// B-CP-023 (customer page plan, the money wall D6, L1; review B1): a priced file on a message, and as an attachment.
import { mayOpenPriced, opensMoneyPaper, PRICED_LOCK, seesPrices } from '@nexus/factory-domain/files/priced'
// ---- end B-TH-027 / B-TH-028
// ---- B-TH-049: a typed amount on an office note (price grain), and the price check of a note for the floor.
import { DomainError } from '@nexus/factory-domain/core/errors'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { AMOUNT_WORDS, amountProblems, floorPriceRefusal, type MessageAmount } from '@nexus/factory-domain/threads/price-check'
import { pricesInWordsRefusal, type PricesInWordsKind } from '@nexus/factory-domain/threads/price-check' // B-CP-020
// ---- B-TH-050: messages that point at messages (reply, correct).
import { excerptOf } from '@nexus/factory-domain/threads/rules'
// ---- end B-TH-049 / B-TH-050
// ---- B-TH-079: the feed tells everything (the audience view, erased messages, mail waiting for a person, an inbound mail's skipped files).
import type { FeedAudience } from '@nexus/factory-domain/threads/timeline'
import { erasedAmong, erasedForOutside, feedAudienceWhere, waitingMailOf, type SkippedPart, type WaitingMail } from './feed-depth'
import { nobodySignsIn } from './portal-reader'
import { broughtOf, inboundMailsOf, NO_INBOUND_MAILS, NOBODY_BROUGHT, type Brought, type MailDetails } from './feed-depth' // tw-s S.5: an inbound mail's details, office only
// ---- end B-TH-079
// ---- B-TH-092: what was typed has gone out — the sender's draft of the record is removed in the send's own command.
import { clearDraftInCommand } from './draft-keys'
// ---- B-TH-093: Done, a work state apart from Close (the office's head; a new shared message reopens it).
import { doneOf, reopenOnSharedMessage, type DoneView } from './work-state'
import { talkFor, type NowOrder, type TalkBefore } from './talk-before'
// ---- fix-wall-1: a file whose content is another customer's (an old copy of a mixed lot's photo) never reaches a portal or a link.
import { contentWalledFor, walledForOutside } from '../files/content-wall'
import { LIVE_FILE_STATUS } from '../files/live' // s3-files (N11)
// ---- B-SA-061: what a message is about (a part of its order), checked in words before the database's own guard.
import { aboutOf, aboutProblems, aboutShapeProblems, aboutsHeldBack, NONE_HELD, OFFICE_ONLY_ABOUT_KINDS, ABOUT_THREAD_TYPE, type About } from './about'
// owr-s5-1 (the floor chat): a basket's message on its work order's thread.
import { BASKET_ABOUT_KIND, BASKET_ABOUT_THREAD_TYPE, type BasketAbout } from './about'
// owb- po2.3 (order workflow): quiet lines in the feed — their event, grouped at read time.
import { feedEventOf, groupQuietLines, quietActorOf } from '@nexus/factory-domain/threads/quiet-lines'
import { portalQuietArgs, quietWhomOf } from '@nexus/factory-domain/threads/quiet-lines' // owr-s1-2: the person a quiet line names
import type { Face } from '@nexus/factory-domain/threads/chat/faces' // owr-s1-2
import { orderWallHolds, ownOrderHolds } from './order-wall' // owb- po2.4: the designer wall on an order's thread
import { openedRecord } from './office-record'
import { shownFactoryAuthorsFor } from './chat/faces' // owr-s1-1 step 4: THE face rule on a portal or link read
import { authorFacesFor, authorFacesOf } from './chat/faces' // owr-s1-2: the writers' Face keys and the quiet lines' people (one book)
import { deletionsOf, maskedMessage, notHiddenFor, noTakenOutMail } from './chat/deleted' // owr-s1-2 (R18): deleted for everyone / for me in every read
import { readsErasedText } from '@nexus/factory-domain/threads/chat/rules' // owr-s1-2 (D1 a): the Owner alone reads the old text
// ---- owr-s1-3 (S1 the chat, server B): "For the floor" in the office order chat (s3.5) and the shared chat's @ (s3.2).
import { waitingOf, type WaitingView } from './chat/waiting'
import { basketCodesOf, floorLabelOf, floorThreadsOf, floorWorkOf, NO_FLOOR, type FloorThreads, type FloorWorkFacts } from './chat/floor'
import { oksOf, withOks } from './chat/ok-reads'
import { openedByCustomer } from './chat/seen'
// Session 5 (Owner round 2026-12-17, N24): what a floor post is (Update · Question), and the rooms the floor reads (the money wall).
import { floorKindAllowed, isFloorReadRoom, OFFICE_FLOOR_WORDS, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import { brandPaperWaits, floorPaperWaits, hideAnswer, SHOW_TO } from '@nexus/factory-domain/threads/chat/floor-bridge' // session 5 N23: a floor paper the customer is not given yet; next round PR-11: Hide
import { floorBridgeOf, isFloorBridge, mayShowBridgeFile, paperSidesOf, type BridgePlace } from './chat/bridge-walls'
import { chatMentionIdsOf } from './chat/mentions'
// ---- end owr-s1-3
const NO_QUIET: ReadonlyMap<string, number> = new Map()

// ---- owr-s1-2 (the S1 lead's contract change): the writer's Face key of a message and of what it quotes, for its reader (THE face rule:
// on the portal a factory person not given to the customer is `factory:<n>`, never `u:`).
type LinkedView = MessageView['replyTo']
function faceKeyed(view: MessageView, keys: ReadonlyMap<string, string | null> | null): MessageView {
  if (!keys) return view
  const quote = (linked: LinkedView): LinkedView => (linked ? { ...linked, authorFaceKey: keys.get(linked.id) ?? null } : linked)
  return { ...view, authorFaceKey: keys.get(view.id) ?? null, ...(view.replyTo !== undefined ? { replyTo: quote(view.replyTo) } : {}), ...(view.corrects !== undefined ? { corrects: quote(view.corrects) } : {}) }
}
// ---- end owr-s1-2

/**
 * Record threads (plan A1 §2.3, §3.7; features COL-001, COL-003, COL-020):
 *
 *   read       GET /threads/<type>/<id>: the record's thread and a page of its messages, newest first. The office sees
 *              every message (within can(threads.read) over the record's company, site and party); a portal session
 *              only the messages shared with its party (row-level security first: an internal note never carries a
 *              party), a link only those of its own record. Each attachment is shown only when the reader's file rules
 *              let it see the file.
 *   note       POST …/notes (threads.postNote): an internal note. The record's thread is made with the first message
 *              (one per record, also when two first notes race), from the record's own company, site and party.
 *              Mentions name people who can read the thread (an event each); attachments are AVAILABLE files of the
 *              same record that the writer may read. A note stays in the office unless its writer says `forFloor`, on a
 *              work order only: then the tablets working on it read it too (B-W2b-F5; production/dispatch mywork-messages).
 *   status     PUT …/status (threads.setStatus): close a thread to new notes, or reopen it.
 *
 * The email steps write through the same seam inside their own commands: `ensureThread` and `writeMessage` with
 * direction OUTBOUND (the mail sent; its delivery state is the email step's own table) or INBOUND (the reply that
 * arrived, found by the thread's reply token). Every write goes through command() with its audit rows and events.
 */

const [messagePosted, userMentioned] = threadEvents

export interface RecordRef {
  readonly type: string
  readonly id: string
}

const THREAD_COMMON = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  recordType: true,
  recordId: true,
  status: true,
  version: true,
  createdAt: true,
} as const satisfies Prisma.ThreadSelect
/** What the office reads of a thread (the reply token stays in the API: the email steps use it). */
export const THREAD_OFFICE = { ...THREAD_COMMON, lastMessageAt: true } as const satisfies Prisma.ThreadSelect
export type ThreadRow = Prisma.ThreadGetPayload<{ select: typeof THREAD_OFFICE }>
type SeenThread = Prisma.ThreadGetPayload<{ select: typeof THREAD_COMMON }> & { lastMessageAt?: Date | null }

const MESSAGE_COMMON = {
  id: true,
  threadId: true,
  direction: true,
  audience: true,
  channel: true,
  authorKind: true,
  authorName: true,
  bodyText: true,
  bodyHtml: true,
  attachmentFileIds: true,
  at: true,
  // owb- po2.3 (order workflow): a quiet line's key and arguments (partner-readable; ids and short values only).
  eventKey: true,
  eventArgs: true,
} as const satisfies Prisma.MessageSelect
const MESSAGE_OFFICE = {
  ...MESSAGE_COMMON,
  authorId: true,
  mentionedUserIds: true,
  forFloor: true,
  // ---- B-TH-049: the typed amount (price grain; the partner role has no grant on it, the floor reads no message).
  amount: true,
  amountCurrency: true,
  // ---- B-TH-050: the message it answers or corrects.
  replyToMessageId: true,
  correctsMessageId: true,
  // ---- B-SA-061: the part of its order it is about (the office's read; a portal or link reader is not given it here).
  aboutKind: true,
  aboutId: true,
  // ---- session 5 N24: what a floor post is (Update · Question; the partner role reads no such column).
  floorKind: true,
  // ---- who of ours put a mail of the customer in by hand (the partner role reads no such column).
  broughtById: true,
} as const satisfies Prisma.MessageSelect
type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_COMMON }> & {
  authorId?: string | null
  mentionedUserIds?: string[]
  forFloor?: boolean
  amount?: number | null
  amountCurrency?: string | null
  replyToMessageId?: string | null
  correctsMessageId?: string | null
  aboutKind?: string | null // B-SA-061
  aboutId?: string | null // B-SA-061
  floorKind?: string | null // session 5 N24
}

const FILE_COMMON = {
  id: true,
  companyId: true,
  recordType: true,
  recordId: true,
  kind: true,
  originalName: true,
  contentType: true,
  sizeBytes: true,
  status: true,
  visibility: true,
  partyId: true,
  // B-TH-083: a measurement sheet (MEASUREMENTS) is locked for an office reader without the permission.
  category: true,
  // B-CP-023: a priced file is locked for a reader who does not see prices (any audience).
  priced: true,
} as const satisfies Prisma.StoredFileSelect
/**
 * The partner role cannot read a file's floor site; the office reads it for the audience check. owr-s1-23: + a voice note's length (the
 * portal's own read selects it in partner/service.ts since owr-s1-25; FILE_COMMON, a link's read, stays without it).
 */
const FILE_OFFICE = { ...FILE_COMMON, floorSiteId: true, durationSeconds: true, /* next round PR-11: whose a chat paper is (its first version's messages) */ seriesId: true } as const satisfies Prisma.StoredFileSelect

export function contextOf(caller: CommandCaller): RequestContext {
  if (!caller.factoryContext) throw new ApiError('unauthenticated')
  return caller.factoryContext
}

const isOffice = (context: RequestContext): context is OfficeContext => context.audience === 'office'
const iso = (date: Date | null): string | null => (date === null ? null : toUtcIso(date))
const recordWhere = (record: RecordRef) => ({ recordType: record.type, recordId: record.id })
export const scopeOfThread = (thread: Pick<SeenThread, 'companyId' | 'siteId' | 'partyId'>): ScopedRecord => ({
  companyId: thread.companyId,
  siteId: thread.siteId,
  partyId: thread.partyId,
})

function viewerOf(context: RequestContext): Viewer {
  switch (context.audience) {
    case 'office':
    case 'system':
      return { audience: context.audience }
    case 'partner':
      return { audience: 'partner', partyId: context.partyId }
    case 'link':
      return { audience: 'link', partyId: context.partyId, record: context.record }
    default:
      return { audience: 'platform' }
  }
}

/** A page cursor the screen sent back, or a 400. */
export function cursorOf(value: string | undefined): TimelineCursor | null {
  if (value === undefined || value === '') return null
  const cursor = decodeCursor(value)
  if (!cursor) throw new ValidationError('The cursor is not valid.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica l’elenco dall’inizio.') }], 'La pagina dell’elenco non va bene: ricarica l’elenco.')
  return cursor
}

/** Rows after the cursor in a newest-first feed ordered by (field, id). */
export function afterCursor(cursor: TimelineCursor | null, field: string): Record<string, unknown> {
  if (!cursor) return {}
  return { OR: [{ [field]: { lt: cursor.at } }, { [field]: cursor.at, id: { lt: cursor.id } }] }
}

/**
 * The record as the office sees it: its thread (if it has one) and its scope, the thread's own when it exists, else the
 * record's from its resolver. A record type without a thread, or a record that does not exist, is not found.
 */
// ---- B-PR-08a part 2: a work order's, hold's or NCR's scope carries its WALL party (records.ts), its share party stays none — also
// when its thread exists (the row is party-less): every office check through here (read, note, mention list, follow, owner, mail,
// timeline) reaches it only through its customer.
export async function officeRecord(client: FactoryClient | CommandTx, record: RecordRef): Promise<{ thread: ThreadRow | null; scope: WallScope }> {
  const thread = await client.thread.findFirst({ where: recordWhere(record), select: THREAD_OFFICE })
  if (thread) return { thread, scope: await wallScopeOf(client, thread) }
  const scope = await resolveRecord(client, record.type, record.id)
  if (!scope) throw new NotFoundError('Record not found.')
  return { thread: null, scope: mayShare(record.type) ? scope : { ...scope, partyId: null } }
}
// ---- end B-PR-08a

export function threadViewOf(row: SeenThread): ThreadView {
  return {
    id: row.id,
    recordType: row.recordType,
    recordId: row.recordId,
    companyId: row.companyId,
    siteId: row.siteId,
    partyId: row.partyId,
    status: row.status,
    ...('lastMessageAt' in row ? { lastMessageAt: iso(row.lastMessageAt ?? null) } : {}),
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
  }
}

/**
 * `workerShown`: the site's PERFORMANCE gate lets the office read who wrote a floor note; without it the note says a person did (B-W2b-F4).
 * B-SA-061 `aboutHeld`: the messages whose about this reader may not read (a work order it does not reach): null for them.
 */
function messageViewOf(row: MessageRow, attachments: ReadonlyMap<string, AttachmentView>, workerShown = true, links: MessageLinks = NO_LINKS, aboutHeld: ReadonlySet<string> = NONE_HELD, /* owb- po2.3 */ quiet: ReadonlyMap<string, number> = NO_QUIET, /* owb-po-f1b: the office's only */ quietWho: ReadonlyMap<string, string> | null = null, /* owr-s1-1: the office's only */ lines: ReadonlyMap<string, QuietLineWords> | null = null, /* owr-s1-2: the office's only */ whoms: ReadonlyMap<string, Face> | null = null): MessageView {
  const authorHidden = row.authorKind === 'WORKER' && !workerShown
  const event = feedEventOf(row, quiet)
  const actor = event && quietWho ? quietActorOf(row) : null
  // owr-s1-1 step 5 (look row r10, walk 110): the office's quiet line of a Lines save names its line — its words and pieces (no price).
  const lineId = event && lines ? quietLineIdOf(row) : null
  // owr-s1-2: a person added to / taken out of the chat — the office reads them as a face (`whom`); outside the office the person's id
  // never leaves (the argument is dropped).
  const whomId = event && whoms ? quietWhomOf(row) : null
  return {
    id: row.id,
    // owb- po2.3: a quiet line's event (its key, arguments and how many lines it stands for); null: an ordinary message.
    event: event && quietWho ? { ...event, who: actor ? (quietWho.get(actor) ?? null) : null, whoId: actor /* owr-s1-14: "You …" for the reader's own */, ...(lines && LINE_QUIET_KEYS.has(event.key) ? { line: lineId ? (lines.get(lineId) ?? null) : null } : {}), ...(whoms && PERSON_QUIET_KEYS.has(event.key) ? { whom: whomId ? (whoms.get(whomId) ?? null) : null } : {}) } : event ? { ...event, args: portalQuietArgs(event.args) } : event, // owb-po-f1b: who, for the office only
    threadId: row.threadId,
    direction: row.direction,
    audience: row.audience,
    channel: row.channel,
    author: { kind: row.authorKind, ...('authorId' in row ? { id: authorHidden ? null : (row.authorId ?? null) } : {}), name: authorHidden ? null : row.authorName },
    // owr-s1-2: the writer's Face key; here only an office writer's own (`u:<id>`, the office's read); every read sets it for its reader.
    authorFaceKey: 'authorId' in row && row.authorKind === 'USER' && row.eventKey === null && row.authorId ? `u:${row.authorId}` : null,
    ...('authorId' in row ? { authorHidden, forFloor: row.forFloor ?? false } : {}),
    body: row.bodyText,
    bodyHtml: row.bodyHtml,
    ...('mentionedUserIds' in row ? { mentions: row.mentionedUserIds ?? [] } : {}),
    attachments: row.attachmentFileIds.flatMap((fileId) => {
      const seen = attachments.get(fileId)
      return seen ? [seen] : []
    }),
    // ---- B-TH-231 / B-TH-029: files of the message the reader may not see are counted, never silently dropped ("One file you cannot open").
    // tw-s S.3 (B5): the office's read only — a portal or link reader is never told that a file it cannot open exists.
    ...('authorId' in row ? hiddenOf(row.attachmentFileIds, attachments) : {}),
    // ---- B-TH-049: the typed amount, the office's only (the answer drops it for a reader without the price grain: money.price).
    ...('amount' in row ? { amount: asMoney('price', row.amount === null || row.amount === undefined || !row.amountCurrency ? null : { value: row.amount, currency: row.amountCurrency }) } : {}),
    // ---- B-TH-050: what it answers or corrects, and the newest correction of it, as far as the reader may see them.
    ...linksOf(row, links),
    // ---- B-SA-061: the part of its order it is about, as far as the reader may read it (the office's read only).
    ...('aboutKind' in row ? { about: aboutHeld.has(row.id) ? null : aboutOf(row) } : {}),
    // ---- session 5 N24: office only — what a floor post is ("Update" · "Question"); null: a plain message.
    ...('floorKind' in row ? { floorKind: row.floorKind === 'UPDATE' || row.floorKind === 'QUESTION' ? row.floorKind : null } : {}),
    at: toUtcIso(row.at),
  }
}

// ---- owr-s1-1 step 5 (S1 THE CHAT; S1-contract § 1 "Office feed only"; look row r10, walk 110) -------------------------------------
/** A line a quiet line of a Lines save names, as the office's feed says it: its words and its pieces (never a price). */
export interface QuietLineWords {
  readonly words: string
  readonly pieces: number
}
/** The quiet lines the office's Lines save writes with the line's id (modules/sales/orders/amend.ts: `{ lineId }`). */
export const LINE_QUIET_KEYS: ReadonlySet<string> = new Set(['quiet.lineAdded', 'quiet.lineChanged', 'quiet.lineTakenOut'])
/** owr-s1-2: the quiet lines of a chat's people (chat/people-write.ts: `{ whom }`): every feed answers `whom` as a face. */
export const PERSON_QUIET_KEYS: ReadonlySet<string> = new Set(['quiet.personAdded', 'quiet.personTakenOut'])
export function quietLineIdOf(row: Pick<MessageRow, 'eventKey' | 'eventArgs'>): string | null {
  if (!row.eventKey || !LINE_QUIET_KEYS.has(row.eventKey) || row.eventArgs === null || typeof row.eventArgs !== 'object' || Array.isArray(row.eventArgs)) return null
  const lineId = (row.eventArgs as Record<string, unknown>).lineId
  return typeof lineId === 'string' && isUuid(lineId) ? lineId : null
}
/**
 * The lines a page's quiet lines name, in ONE read: only lines of THIS thread's sales order (a line of another order, or one gone: no
 * words). The words as the office sheet reads a line (modules/sales/orders/sheet.ts): its own description, else its product's name and
 * its colourway's; the pieces its quantity. Never a price.
 */
export async function quietLineWordsOf(client: FactoryClient | CommandTx, thread: Pick<SeenThread, 'recordType' | 'recordId'>, rows: readonly Pick<MessageRow, 'eventKey' | 'eventArgs'>[], /** the customer reads them: its product's name in its language */ locale?: ReaderLocale): Promise<Map<string, QuietLineWords>> {
  const ids = [...new Set(rows.flatMap((row) => quietLineIdOf(row) ?? []))]
  if (thread.recordType !== 'SalesOrder' || ids.length === 0) return new Map()
  const lines = await client.salesOrderLine.findMany({ where: { id: { in: ids }, orderId: thread.recordId }, select: { id: true, description: true, quantity: true, styleId: true, colourwayId: true, style: { select: { name: true } }, colourway: { select: { name: true } } } })
  const names = locale ? await productNamesIn(client, lines.map((line) => line.styleId), locale) : null
  const typed = await wordsSaidFor(client, lines, locale)
  return new Map(lines.map((line) => [line.id, { words: typed(line)?.trim() || [names?.get(line.styleId) ?? line.style.name, line.colourway.name].filter((part) => part && part.trim() !== '').join(' '), pieces: line.quantity }] as const))
}
// ---- end owr-s1-1 step 5

// ---- B-TH-050 (threads plan TH-3, thread-G19, thread-G20; T3-F07 Reply, T3-F09 Make a task, T3-F11 Correct) -------------------
/** A message another one points at, as a card shows it ("In reply to Anna, 14 Nov: …"). */
export interface LinkedMessage {
  readonly id: string
  readonly authorName: string | null
  readonly excerpt: string
  readonly at: string
  // ---- tw-s S.1 (thread rebuild W-030 / W-031): what the quote draws (contract linkedMessageView).
  readonly authorKind?: AuthorKind
  /** Office only; null for a floor worker the gate keeps back. */
  readonly authorId?: string | null
  /** Office only. */
  readonly audience?: 'OFFICE' | 'PARTNER'
  readonly erased?: boolean
  /** Portal only: the reader's own post. */
  readonly mine?: boolean
  /** The files of it THIS reader may open (absent: its files were not read). */
  readonly fileCount?: number
  readonly firstFile?: { readonly id: string; readonly kind: AttachmentView['kind']; readonly contentType: string } | null
  // ---- end tw-s S.1
  /** owr-s1-1 (THE face rule), portal only: a factory writer not given to the customer — no name, the web draws "The factory". */
  readonly authorHidden?: boolean
  /** owr-s1-2 (R18): deleted for everyone — no words, no file. */
  readonly deleted?: boolean
  /** owr-s1-2: the quoted writer's Face key for this reader (set by the read; null: a system line). */
  readonly authorFaceKey?: string | null
}
/** The messages a page's messages point at, and the newest correction of each, as far as its reader may see them. */
export interface MessageLinks {
  readonly linked: ReadonlyMap<string, LinkedMessage>
  readonly correctedBy: ReadonlyMap<string, { readonly id: string; readonly at: string }>
  /** tw-s S.1: the linked messages as read — a portal caller finishes them after its own read (`finishedLinks`). */
  readonly sources?: ReadonlyMap<string, LinkedSource>
}
export const NO_LINKS: MessageLinks = Object.freeze({ linked: new Map(), correctedBy: new Map() })
/** How long the excerpt of a message pointed at is. */
export const LINKED_EXCERPT_LENGTH = 140

// ---- tw-s S.1 (thread rebuild W-030 / W-031; walls R1, R2): the quote's own data, each reader's file walls its own.
/**
 * A message pointed at, as read, before the facts its reader adds after its own read (a portal reader: which it posted, which were
 * erased, which files are walled for it — read in the tenant's scope, outside the partner's own transaction).
 */
export interface LinkedSource {
  readonly id: string
  readonly authorKind: AuthorKind
  /** As stored (the erasure check reads it); the quote names nobody when `hidden`. */
  readonly authorName: string | null
  /** A floor worker the site's gate keeps back (no name, no id). */
  readonly hidden: boolean
  readonly channel: MessageChannel
  readonly bodyText: string
  readonly at: Date
  /** Office only: never read on a shared-only read (the partner role has no grant on Message.authorId). */
  readonly authorId?: string | null
  readonly audience?: 'OFFICE' | 'PARTNER'
  /** Its files as the reader's own file walls show them, in order (a locked one included, never counted); null: not read. */
  readonly files: readonly AttachmentView[] | null
  /** owr-s1-2 (R18, D1 a): deleted for everyone — the quote says "deleted": no words, no file. */
  readonly deleted?: boolean
}

/** What every reader reads of a message pointed at (the partner role's grant included). */
const LINKED_COMMON = { id: true, authorKind: true, authorName: true, bodyText: true, channel: true, attachmentFileIds: true, at: true } as const satisfies Prisma.MessageSelect
/** The office's read adds who wrote it and its audience. THE TRAP: never on a shared-only read, or every portal read fails at the database. */
const LINKED_OFFICE = { ...LINKED_COMMON, authorId: true, audience: true } as const satisfies Prisma.MessageSelect
type LinkedRow = Prisma.MessageGetPayload<{ select: typeof LINKED_COMMON }> & { authorId?: string | null; audience?: 'OFFICE' | 'PARTNER' }

function sourceOf(row: LinkedRow, files: ReadonlyMap<string, AttachmentView> | null, workerShown: boolean, /* owr-s1-2 */ deleted = false): LinkedSource {
  return {
    ...(deleted ? { deleted: true } : {}), // owr-s1-2
    id: row.id,
    authorKind: row.authorKind,
    authorName: row.authorName,
    hidden: row.authorKind === 'WORKER' && !workerShown,
    channel: row.channel,
    bodyText: row.bodyText,
    at: row.at,
    ...('authorId' in row ? { authorId: row.authorId ?? null, audience: row.audience } : {}),
    files: files === null ? null : [...new Set(row.attachmentFileIds)].flatMap((fileId) => {
      const seen = files.get(fileId)
      return seen ? [seen] : []
    }),
  }
}

/** The quote of a message pointed at, for its reader: its files counted from those THIS reader may open (never a locked or walled one). */
// owr-s1-1 step 4: `shown` (a portal reader's): the factory messages whose writer it may read by name; any other factory writer of a
// quote is hidden (THE face rule). Absent: the office's quote, as before.
function linkedViewOf(source: LinkedSource, told: { readonly erased: boolean; readonly mine?: boolean; readonly walled?: ReadonlySet<string>; readonly shown?: ReadonlySet<string> }): LinkedMessage {
  const open = source.files?.filter((file) => file.locked === undefined && file.status === 'AVAILABLE' && !(told.walled?.has(file.id) ?? false)) ?? null
  const first = open?.[0]
  const faceHidden = told.shown !== undefined && source.authorKind !== 'PARTY' && !told.shown.has(source.id) // owr-s1-1
  const gone = source.deleted === true // owr-s1-2: deleted for everyone — no words, no file, for every reader (the owner too)
  return {
    id: source.id,
    authorName: source.hidden || faceHidden ? null : source.authorName,
    ...(faceHidden ? { authorHidden: true } : {}), // owr-s1-1
    ...(gone ? { deleted: true } : {}), // owr-s1-2
    excerpt: gone ? '' : excerptOf(source.bodyText, LINKED_EXCERPT_LENGTH),
    at: toUtcIso(source.at),
    authorKind: source.authorKind,
    ...('authorId' in source ? { authorId: source.hidden ? null : (source.authorId ?? null) } : {}),
    ...(source.audience ? { audience: source.audience } : {}),
    ...(told.erased ? { erased: true } : {}),
    ...(told.mine !== undefined ? { mine: told.mine } : {}),
    ...(open === null ? {} : gone ? { fileCount: 0, firstFile: null } : { fileCount: open.length, firstFile: first ? { id: first.id, kind: first.kind, contentType: first.contentType } : null }),
  }
}

/**
 * The links of a portal page finished with what its caller read after its own read, in the tenant's scope: which messages pointed at were
 * erased, which the reader posted (`mine`), which of their files are walled for it (fix-wall-1: never counted, never the quote's file).
 */
// owr-s1-1 step 4: + `shown` — the face rule on a portal quote (a factory writer not given to the customer: "The factory").
export function finishedLinks(links: MessageLinks, told: { readonly erased: ReadonlySet<string>; readonly mine: ReadonlySet<string>; readonly walled: ReadonlySet<string>; readonly shown?: ReadonlySet<string> }): MessageLinks {
  if (!links.sources || links.sources.size === 0) return links
  const linked = new Map([...links.sources.values()].map((source) => [source.id, linkedViewOf(source, { erased: told.erased.has(source.id), mine: told.mine.has(source.id), walled: told.walled, ...(told.shown ? { shown: told.shown } : {}) })] as const))
  return { ...links, linked }
}
// ---- end tw-s S.1

function linksOf(row: Pick<MessageRow, 'id'> & { replyToMessageId?: string | null; correctsMessageId?: string | null }, links: MessageLinks) {
  if (!('replyToMessageId' in row)) return {}
  const linked = (id: string | null | undefined) => (id ? (links.linked.get(id) ?? null) : null)
  return { replyTo: linked(row.replyToMessageId), corrects: linked(row.correctsMessageId), correctedBy: links.correctedBy.get(row.id) ?? null }
}

/**
 * The links of a page of one thread's messages, in two reads: the messages they point at, and the messages that correct them.
 * `sharedOnly`: a portal reader — only messages shared with the party (row-level security keeps out a mail still waiting or taken
 * back); a link never points across (the database: a shared message points only at a shared one). `workerShown`: a floor worker's
 * name only while the site's gate is open (B-W2b-F4).
 * tw-s S.1: each message pointed at says who wrote it (its kind; the office also its id and audience — never read when `sharedOnly`:
 * the partner role has no grant on authorId), whether it was erased (the office's client reads the erasure records; a portal caller
 * tells it after its read, `finishedLinks`), and how many of its files THIS reader may open: `visibleFiles` is the caller's own file
 * walls (the office's visibleAttachments; the portal's own, its walled files left out after its read). Without it no file is counted.
 */
export async function messageLinksOf(
  client: FactoryClient | CommandTx,
  threadId: string,
  rows: readonly { readonly id: string; readonly replyToMessageId?: string | null; readonly correctsMessageId?: string | null }[],
  options: {
    readonly sharedOnly: boolean
    /** The designer's wall (./designer-wall wordsWhere): the messages this reader reads; one that points at a customer's words quotes nothing. */
    readonly words?: Prisma.MessageWhereInput
    /** The name that stands for the customer's people where this reader reads no person's (./reader-words.ts). */
    readonly customer?: string | null
    readonly workerShown: boolean
    /** tw-s S.1: the files of these ids the reader may see, by its own file rules (a locked one marked `locked`). */
    readonly visibleFiles?: (fileIds: readonly string[]) => Promise<ReadonlyMap<string, AttachmentView>>
  },
): Promise<MessageLinks> {
  if (rows.length === 0) return NO_LINKS
  const shared: Prisma.MessageWhereInput = { AND: [options.sharedOnly ? { audience: 'PARTNER' } : {}, options.words ?? {}] }
  const targets = [...new Set(rows.flatMap((row) => [row.replyToMessageId, row.correctsMessageId]).filter((id): id is string => typeof id === 'string'))]
  const [found, corrections] = await Promise.all([
    targets.length === 0 ? [] : client.message.findMany({ where: { AND: [{ threadId, id: { in: targets } }, shared] }, select: options.sharedOnly ? LINKED_COMMON : LINKED_OFFICE }),
    client.message.findMany({ where: { AND: [{ threadId, correctsMessageId: { in: rows.map((row) => row.id) } }, shared] }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { id: true, at: true, correctsMessageId: true } }),
  ])
  const linkedRows = found as LinkedRow[]
  // ---- tw-s S.1: the reader's own file walls over the files of the messages pointed at (one read), and — the office — which were erased.
  const fileIds = linkedRows.flatMap((row) => row.attachmentFileIds)
  const files = options.visibleFiles ? (fileIds.length === 0 ? new Map<string, AttachmentView>() : await options.visibleFiles(fileIds)) : null
  const erased = options.sharedOnly ? new Set<string>() : await erasedAmong(client, linkedRows)
  // owr-s1-2 (R18): the messages pointed at that were deleted for everyone (the reader's own scope: a portal reads its party's marks).
  const chatDeleted = (await deletionsOf(client, { userId: null }, linkedRows.map((row) => row.id))).erased
  const sources = new Map(linkedRows.map((row) => [row.id, sourceOf(writtenFor(row, options.customer ?? null), files, options.workerShown, chatDeleted.has(row.id))] as const))
  const linked = new Map<string, LinkedMessage>([...sources.values()].map((source) => [source.id, linkedViewOf(source, { erased: erased.has(source.id) })]))
  // ---- end tw-s S.1
  const correctedBy = new Map<string, { id: string; at: string }>()
  for (const row of corrections) if (row.correctsMessageId && !correctedBy.has(row.correctsMessageId)) correctedBy.set(row.correctsMessageId, { id: row.id, at: toUtcIso(row.at) })
  return { linked, correctedBy, sources }
}

/** The message a new one answers or corrects (at most one of the two), as a route takes it. */
export interface MessageLinkInput {
  readonly replyToMessageId?: string | null | undefined
  readonly correctsMessageId?: string | null | undefined
}

/**
 * What is wrong with what a new message points at (empty: nothing). The database holds the same rules for every login
 * (…_threads_composer_th_guards); here they are said in words first:
 *   - one of the two at most: it answers a message or corrects one;
 *   - a message of this thread (another thread's, or none, reads as not found);
 *   - a message shared with the party (OUTBOUND, INBOUND) points only at a shared message that is not held: never at an internal
 *     note, never at a mail still waiting in its undo window or taken back;
 *   - a correction keeps the direction of what it corrects (a note corrects a note, a message sent a message sent), and a message
 *     sent goes the same way as the one it corrects (a mail by mail, a portal reply in the portal): who got the first gets the
 *     correction; a correction of a note on the tablets goes to the tablets too (`forFloor`), so the floor never keeps the wrong one.
 */
export async function messageLinkProblems(
  tx: CommandTx,
  thread: Pick<ThreadRow, 'id'>,
  links: MessageLinkInput,
  facts: { readonly direction: MessageDirection; readonly channel: MessageChannel; readonly forFloor?: boolean; /* the designer's wall: the messages the writer reads */ readonly words?: Prisma.MessageWhereInput },
): Promise<Issue[]> {
  const replyTo = links.replyToMessageId ?? null
  const corrects = links.correctsMessageId ?? null
  if (replyTo === null && corrects === null) return []
  if (replyTo !== null && corrects !== null) return [{ path: 'body/correctsMessageId', ...inWords('A message answers one message or corrects one, not both.', 'Un messaggio risponde a un altro o ne corregge uno, non tutti e due.') }]
  const path = replyTo !== null ? 'body/replyToMessageId' : 'body/correctsMessageId'
  const target = await tx.message.findFirst({ where: { AND: [{ id: (replyTo ?? corrects)!, threadId: thread.id }, facts.words ?? {}] }, select: { audience: true, direction: true, channel: true, held: true, forFloor: true } })
  if (!target) return [{ path, ...inWords('Not a message of this conversation.', 'Non è un messaggio di questa chat.') }]
  const shared = audienceOf(facts.direction) === 'PARTNER'
  if (shared && (target.audience !== 'PARTNER' || target.held)) return [{ path, ...inWords('A message to the customer or supplier answers or corrects only a message they have: never an office note, never a mail still waiting or taken back.', 'Un messaggio al cliente o al fornitore risponde a un messaggio che anche loro hanno: mai a una nota dell’ufficio, mai a una e-mail che aspetta ancora o è stata ritirata.') }]
  if (corrects !== null) {
    if (target.direction !== facts.direction) return [{ path, message: target.direction === 'INTERNAL_NOTE' ? said('An office note is corrected by an office note.', 'Una nota dell’ufficio si corregge con una nota dell’ufficio.') : target.direction === 'OUTBOUND' ? said('A message we sent is corrected by a message we send.', 'Un messaggio che abbiamo mandato si corregge con un messaggio che mandiamo.') : said("Only the customer or supplier corrects their own message: answer it instead.", 'Solo il cliente o il fornitore corregge il suo messaggio: voi rispondete.') }]
    if (target.direction === 'OUTBOUND' && target.channel !== facts.channel) return [{ path, ...inWords(target.channel === 'EMAIL' ? 'A mail is corrected by a mail: whoever got it gets the correction.' : 'A reply in the portal is corrected by a reply in the portal.', target.channel === 'EMAIL' ? 'Una e-mail si corregge con una e-mail: chi l’ha avuta riceve la correzione.' : 'Una risposta nel portale si corregge con una risposta nel portale.') }]
    if (target.forFloor && !facts.forFloor) return [{ path: 'body/forFloor', ...inWords("The note you correct is on the floor's tablets: tick 'For the floor', so the floor reads the correction too.", 'La nota che correggi è sui tablet del reparto: spunta «Per il reparto», così anche il reparto legge la correzione.') }]
  }
  return []
}
// ---- end B-TH-050

/** B-TH-231: how many of a message's files the reader may not see (left out of `attachments`); absent when none. */
function hiddenOf(fileIds: readonly string[], attachments: ReadonlyMap<string, AttachmentView>): { hiddenAttachments?: number } {
  const hidden = new Set(fileIds.filter((fileId) => !attachments.has(fileId))).size
  return hidden > 0 ? { hiddenAttachments: hidden } : {}
}

/**
 * The attached files this reader may see (COL-050, through the files' own rules): row-level security first (a portal
 * or link reads only files shared with its party), then the audience (portal: PARTNER, link: LINK and its record),
 * AVAILABLE for anyone outside the office, and can(files.read) over the file. Anything else is left out, unannounced.
 */
async function visibleAttachments(client: FactoryClient | CommandTx, context: RequestContext, fileIds: readonly string[]): Promise<Map<string, AttachmentView>> {
  const seen = new Map<string, AttachmentView>()
  const ids = [...new Set(fileIds)]
  if (ids.length === 0) return seen
  const rows = await client.storedFile.findMany({ where: { id: { in: ids } }, select: isOffice(context) ? FILE_OFFICE : FILE_COMMON })
  const actor = actorOf(context)
  const viewer = viewerOf(context)
  // B-TH-083: the office opens a record's measurement sheets only with sales.measurements.view over the record (read once per record).
  const opensSheetsOf = sheetOpenerOf(client, { actor, office: isOffice(context) }) // session 6 (N22): ./file-sight
  // Session 5 N23: a paper of a chat with the floor that waits for the office, whom it waits for, and whether this reader may show it (is
  // the chat group a chat with the floor? asked once per group, only for such a paper).
  const bridges = new Map<string, BridgePlace | null>()
  const bridgeOf = async (recordId: string): Promise<BridgePlace | null> => {
    if (!bridges.has(recordId)) bridges.set(recordId, await floorBridgeOf(client, recordId))
    return bridges.get(recordId) ?? null
  }
  const placeOf = (row: (typeof rows)[number]) => ({ companyId: row.companyId, floorSiteId: 'floorSiteId' in row && typeof row.floorSiteId === 'string' ? row.floorSiteId : null })
  // Next round PR-11 (D2 = A): a paper Show let through may be hidden again by the same people — whose it is decides from which side
  // (chat/bridge-walls paperSidesOf: one read of the messages that carry them, only for papers that could be hidden from some side).
  const shown = isOffice(context) ? rows.filter((row) => hideAnswer(row, 'brand', 'FLOOR') === 'HIDE' || hideAnswer(row, 'floor', 'BRAND') === 'HIDE') : []
  const sides = await paperSidesOf(client, shown.map((row) => ({ id: row.id, recordId: row.recordId, seriesId: 'seriesId' in row && typeof row.seriesId === 'string' ? row.seriesId : null })))
  const waitsOf = async (row: (typeof rows)[number]): Promise<Pick<AttachmentView, 'waitsForOffice' | 'waitsForFloor' | 'mayShow' | 'mayHide'>> => {
    if (!isOffice(context) || row.status === 'DELETED') return {}
    const side = sides.get(row.id)
    if (side !== undefined) {
      const from = SHOW_TO.find((one) => hideAnswer(row, one, side) === 'HIDE')
      const bridge = from ? await bridgeOf(row.recordId) : null
      return from && bridge && mayShowBridgeFile(actor, bridge, placeOf(row)) ? { mayHide: from } : {}
    }
    const forBrand = floorPaperWaits(row)
    if (!forBrand && !brandPaperWaits(row)) return {}
    const bridge = await bridgeOf(row.recordId)
    if (!forBrand && !bridge) return {}
    const mayShow = bridge !== null && row.status === 'AVAILABLE' && mayShowBridgeFile(actor, bridge, placeOf(row))
    return { ...(forBrand ? { waitsForOffice: true as const } : { waitsForFloor: true as const }), ...(mayShow ? { mayShow: true as const } : {}) }
  }
  const sees = seesPrices(actor) // B-CP-023
  for (const row of rows) {
    const scope = isOffice(context) ? { companyId: row.companyId } : { companyId: row.companyId, partyId: row.partyId }
    if (!audienceSees(viewer, { ...row, visibility: row.visibility as FileAudience[] })) continue
    if (!isOffice(context) && row.status !== 'AVAILABLE') continue
    if (!can(actor, FILES_READ, scope)) continue
    // B-CP-023: a priced file the reader may not open is shown locked — counted, "Priced document — you cannot open it", never named.
    if (!mayOpenPriced(row, sees) || !opensMoneyPaper(actor, row)) {
      seen.set(row.id, { id: row.id, kind: row.kind, originalName: '', contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, locked: PRICED_LOCK })
      continue
    }
    // B-TH-083: a sheet the reader may not open is shown locked — counted and named as a sheet, never by its own name.
    if (isMeasurementSheet(row) && !(await opensSheetsOf(row))) {
      seen.set(row.id, { id: row.id, kind: row.kind, originalName: '', contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, locked: 'MEASUREMENTS' })
      continue
    }
    // owr-s1-23: a voice note's kept length, for the office only (the row carries the column only under FILE_OFFICE).
    const seconds = row.kind === 'AUDIO' && 'durationSeconds' in row && typeof row.durationSeconds === 'number' ? row.durationSeconds : null
    seen.set(row.id, { id: row.id, kind: row.kind, originalName: row.originalName, contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, ...(seconds !== null ? { seconds } : {}), ...(await waitsOf(row)) /* session 5 N23 */ })
  }
  return seen
}

export interface ThreadPage {
  readonly thread: ThreadView | null
  readonly messages: MessageView[]
  readonly nextCursor: string | null
  // ---- B-TH-027 / B-TH-028
  readonly reading?: Reading | null
  readonly head?: Awaited<ReturnType<typeof headOf>>
  // ---- end B-TH-027 / B-TH-028
  // ---- B-TH-079: the office's only — mail for this conversation that waits for a person (null: none).
  readonly waitingMail?: WaitingMail | null
  // ---- B-TH-093: the office's only — marked done (null: open work).
  readonly done?: DoneView | null
  // ---- B-SA-048: the record whose thread this is, when the one asked has none of its own (a change request: its order).
  readonly place?: { readonly type: string; readonly id: string } | null
  // ---- the designer's wall: the office's only, and only for a factory designer — the contact they have with this record's customer
  // (absent: no designer). At NONE and PASS the page holds the office's words alone.
  readonly contact?: ContactStep
  /** The office's only, a sales order's page with its floor: whom a message for the floor can reach now. */
  readonly floorWork?: FloorWorkFacts
  /** The office's only: the reader's own messages for the customer that have not gone (chat/waiting.ts). Absent: none. */
  readonly waiting?: WaitingView[]
  /** The office's only: the talk before this order, and the order a sent order is now (./talk-before.ts). Absent: neither. */
  readonly before?: TalkBefore
  readonly now?: NowOrder
}

/**
 * B-TH-079: a message as the page shows it, told erased (privacy) and, for the office, with an inbound mail's skipped files. tw-s S.5: and,
 * for the office (`mails`; null: a portal or link reader, never told), every inbound mail with its details (null: its mail is not found).
 */
function withDepth(view: MessageView, erased: ReadonlySet<string>, skipped: ReadonlyMap<string, SkippedPart[]>, mails: ReadonlyMap<string, MailDetails> | null, brought: Brought): MessageView {
  const parts = skipped.get(view.id)
  const bringer = brought.get(view.id)
  return {
    ...view,
    ...(erased.has(view.id) ? { erased: true } : {}),
    ...(parts ? { skippedAttachments: parts } : {}),
    ...(mails !== null && view.direction === 'INBOUND' && view.channel === 'EMAIL' && !bringer ? { mail: mails.get(view.id) ?? null } : {}),
    ...(bringer ? { broughtBy: bringer } : {}),
  }
}

// ---- owr-s1-3: a message of the office's order page told its floor label (s3.5) and whom it names in the shared chat (s3.2).
function withChat(view: MessageView, floor: { workOrderId: string; workOrderNumber: string; basketCode: string | null; open: boolean } | null, named: readonly string[] | undefined): MessageView {
  const labelled = floor ? { ...view, floor } : view
  return named && named.length > 0 ? { ...labelled, mentions: [...new Set([...(labelled.mentions ?? []), ...named])] } : labelled
}

/** The links of a page that holds several threads' messages (the order's and its work orders'): each thread's own, merged. */
async function linksByThread(client: FactoryClient, context: RequestContext, rows: readonly MessageRow[], /* the designer's wall */ words: Prisma.MessageWhereInput, customer: string | null, workerShownOf: (threadId: string) => boolean): Promise<MessageLinks> {
  const linked = new Map<string, LinkedMessage>()
  const correctedBy = new Map<string, { readonly id: string; readonly at: string }>()
  const sources = new Map<string, LinkedSource>() // owr-s1-2: the quotes as read (their writers' Face keys)
  for (const threadId of new Set(rows.map((row) => row.threadId))) {
    const part = await messageLinksOf(client, threadId, rows.filter((row) => row.threadId === threadId), { sharedOnly: false, words, customer, workerShown: workerShownOf(threadId), visibleFiles: (fileIds) => visibleAttachments(client, context, fileIds) })
    for (const [id, one] of part.linked) linked.set(id, one)
    for (const [id, one] of part.correctedBy) correctedBy.set(id, one)
    for (const [id, one] of part.sources ?? []) sources.set(id, one)
  }
  return { linked, correctedBy, sources }
}
// ---- end owr-s1-3

/** The designer's wall: whether this reader reads the customer's words here (no designer, or one who writes to them). */
const contactWords = (contact: { readonly contact?: ContactStep }): boolean => contact.contact === undefined || contact.contact === 'WRITE'
/** The designer's wall: who waits on whom is said by the shared words: left out for whoever does not read them. */
const withoutWaiting = <T extends { readonly waiting: unknown }>(head: T, contact: { readonly contact?: ContactStep }): T => (contactWords(contact) ? head : { ...head, waiting: null })

/** A message we sent the customer, told whether somebody of the customer opened the chat since (the office's page only). */
const withSeen = (row: MessageRow, seen: Awaited<ReturnType<typeof openedByCustomer>> | null, view: MessageView): MessageView => (seen && row.direction === 'OUTBOUND' ? { ...view, seen: seen(row) } : view)

const EMPTY: ThreadPage = Object.freeze({ thread: null, messages: [], nextCursor: null })

/** GET /threads/<type>/<id>: the thread and one page of its messages the caller may see, newest first. */
export async function readThread(caller: CommandCaller, record: RecordRef, page: { readonly cursor?: string | undefined; readonly limit: number; /* B-TH-079 */ readonly audience?: FeedAudience | undefined; /* owr-s1-3 s3.5 */ readonly withFloor?: boolean | undefined }): Promise<ThreadPage> {
  // ---- B-SA-048 (review F-6): a record whose conversation is another record's (a change request's: its order's) answers that
  // thread, naming it as the place; the wall is the place's own (the same company and customer).
  // A one-off link opens exactly its own record: it is never moved.
  const place = caller.factoryContext?.audience === 'link' ? null : await caller.withClient((client) => threadPlaceOf(client, record))
  if (place) return { ...(await readThread(caller, place, page)), place }
  // ---- end B-SA-048
  const context = contextOf(caller)
  const actor = actorOf(context)
  const cursor = cursorOf(page.cursor)
  const office = isOffice(context)
  if (!office && context.audience !== 'partner' && context.audience !== 'link') throw new ForbiddenError()
  // A link opens one record: any other is not found.
  if (context.audience === 'link' && (context.record.type !== record.type || context.record.id !== record.id)) throw new NotFoundError('Record not found.')
  // ---- B-PR-08a: a portal or a link reads nothing of a work order's, hold's or NCR's thread — as "none", not even that it exists.
  if (!office && !mayShare(record.type)) return EMPTY
  // ---- end B-PR-08a
  // ---- B-TH-079: the view narrows only — outside the office the shared messages, whatever is asked ("Office notes" gives none).
  const audience: FeedAudience = page.audience ?? 'ALL'
  const viewWhere: Prisma.MessageWhereInput = office ? feedAudienceWhere(audience) : audience === 'OFFICE' ? { id: { in: [] } } : { audience: 'PARTNER' }
  // ---- end B-TH-079

  // owr-s1-2 (R18): the person whose "deleted for me" marks leave messages out of this page (a link keeps none).
  const me = context.audience === 'office' || context.audience === 'partner' ? context.actorId : null
  const read = await caller.withClient(async (client): Promise<ThreadPage> => {
    let thread: SeenThread | null
    // owr-s1-3 s3.5: the order's work orders' threads whose floor notes this office reader may read (none unless asked).
    let floor: FloorThreads = NO_FLOOR
    let words: Prisma.MessageWhereInput = {} // the designer's wall: the messages this reader reads
    let contact: { readonly contact?: ContactStep } = {}
    let waits: { readonly waiting?: WaitingView[] } = {} // the reader's own, before they go to the customer
    let customer: string | null = null // the designer's wall: the name that stands for the customer's people
    let work0: { readonly floorWork?: FloorWorkFacts } = {}
    let talk: { readonly before?: TalkBefore; readonly now?: NowOrder } = {}
    let portal: { readonly noPortal?: true } = {} // nobody of the customer can sign in: the box begins with an e-mail
    if (office) {
      const found = await officeRecord(client, record)
      if (!mayOnThread(actor, THREADS_READ, record.type, found.scope)) throw new NotFoundError('Record not found.')
      // owb- po2.4 (R20): an order's thread also needs orders.view, or orders.view.own while the reader is on the order.
      if (!(await orderWallHolds(client, context, record, found.scope))) throw new NotFoundError('Record not found.')
      thread = found.thread
      words = wordsWhere(actor, record.type, found.scope)
      contact = contactOf(actor, record.type, found.scope)
      customer = await customerNameFor(client, actor, record.type, found.scope)
      if (page.withFloor === true && record.type === 'SalesOrder') {
        floor = await floorThreadsOf(client, actor, record.id) // owr-s1-3 s3.5
        const facts = cursor === null ? await floorWorkOf(client, actor, record.id) : null // the newest page says it
        if (facts) work0 = { floorWork: facts }
      }
      // ---- B-TH-028: a record without a message yet still has who answers it and what waits (a request by its state).
      // owr-s1-3 s3.5: … unless its work orders' floor notes are asked and there are some: then the page holds those.
      if (cursor === null) {
        const own = await waitingOf(client, context as OfficeContext, record)
        if (own.length > 0) waits = { waiting: own }
        talk = await talkFor(client, context as OfficeContext, record)
        if (found.scope.partyId && mayShare(record.type) && (await nobodySignsIn(client, found.scope.partyId, serverClock.now()))) portal = { noPortal: true }
      }
      if (!thread && floor.threads.length === 0) return { ...EMPTY, reading: null, head: withoutWaiting(await headOf(client, record, null, serverClock.now()), contact), ...contact, ...work0, ...waits, ...talk, ...portal }
      // ---- end B-TH-028
    } else {
      // Row-level security shows a partner only its own party's threads; "none" and "not yours" look the same.
      thread = await client.thread.findFirst({ where: recordWhere(record), select: THREAD_COMMON })
      // owr-s1-1 (D2 a): the thread's scope with its group's facts (a chat group's people: the group wall); any other type as its row.
      if (thread && !mayOnThread(actor, THREADS_READ, record.type, await wallScopeOf(client, thread))) thread = null
    }
    if (!thread && floor.threads.length === 0) return EMPTY
    // owr-s1-3 s3.5: ONE read on ONE cursor — the order's own messages and its work orders' notes for the floor (never their other notes).
    const floorIds = floor.threads.map((one) => one.threadId)
    const placeWhere: Prisma.MessageWhereInput = floorIds.length === 0 ? { threadId: thread!.id } : { OR: [...(thread ? [{ threadId: thread.id }] : []), { threadId: { in: floorIds }, forFloor: true }] }
    // Session 6 (N22): a quiet line about a file this reader may not open is not on their page.
    const linesWhere: Prisma.MessageWhereInput = !thread ? {} : office ? await readableLinesOn(client, { actor, office: true }, thread.id) : await readableLinesOutside(caller, context.tenantId, actor, thread.id)
    const rows = (await client.message.findMany({
      where: { AND: [placeWhere, viewWhere /* B-TH-079 */, afterCursor(cursor, 'at') as Prisma.MessageWhereInput, notHiddenFor(me) /* owr-s1-2 */, office ? {} : noTakenOutMail, linesWhere, words] },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: page.limit + 1,
      select: office ? MESSAGE_OFFICE : MESSAGE_COMMON,
    })) as MessageRow[]
    const page0 = rows.slice(0, page.limit)
    // owb- po2.3: quiet lines of one side and key inside 10 minutes are ONE line (grouped here, at read time: messages are append-only).
    const grouped = groupQuietLines(page0)
    const shown = page0.filter((row) => !grouped.dropped.has(row.id))
    const told = office && me ? (await inOwnLanguage(client, me, shown)).map((row) => writtenFor(row, customer)) : shown // as this reader reads them (./reader-words.ts)
    const attachments = await visibleAttachments(client, context, shown.flatMap((row) => row.attachmentFileIds))
    const last = page0.at(-1)
    // A thread sits on one site: its gate is read once, and only for a page with a floor note (the office's: others read none).
    // tw-s S.3 (B4): or with a reply or a correction — a quoted floor note names its writer through the gate, also on a page without one.
    // owr-s1-3 s3.5: + each work order's site whose floor notes the page holds (a worker is named only through its own site's gate).
    const gateSites = [...(thread ? [thread.siteId] : []), ...floor.threads.map((one) => one.siteId)]
    const gates = await workerGatesFor(client, office && shown.some((row) => row.authorKind === 'WORKER' || Boolean(row.replyToMessageId) || Boolean(row.correctsMessageId)) ? gateSites : [])
    // ---- B-TH-027: the reader's own reading (office and portal people; a link has none). B-TH-028: the office's head only (W08).
    const who = whoOf(context)
    const reading = who && thread ? await readingOf(client, thread.id, who, words) : null
    // ---- B-TH-093: the office also reads the work state; a conversation marked done waits on nobody (it leaves the waiting views).
    const work = office && thread ? await client.thread.findUnique({ where: { id: thread.id }, select: { ownerId: true, doneAt: true, doneById: true } }) : null
    const fullHead = office ? await headOf(client, record, thread ? { ...thread, ownerId: work?.ownerId ?? null } : null, serverClock.now()) : undefined
    const head = fullHead ? withoutWaiting(work?.doneAt ? { ...fullHead, waiting: null } : fullHead, contact) : fullHead
    const done = office && work ? await doneOf(client, work) : undefined
    // ---- end B-TH-027 / B-TH-028
    // ---- B-TH-050: the office's page points at what its messages answer or correct (a portal or link reader: GET /portal/threads).
    const workerShown = thread ? gates.at(thread.siteId).open : false
    // owr-s1-3 s3.5: a work order's note is read through its own site's gate.
    const shownFor = (row: MessageRow): boolean => {
      const onFloor = floor.byThread.get(row.threadId)
      return onFloor ? gates.at(onFloor.siteId).open : workerShown
    }
    // tw-s S.1: a quote counts the files of what it quotes through the reader's own file walls (visibleAttachments).
    // owr-s1-3 s3.5: each thread's messages point within their own thread (the order's, each work order's).
    const links = !office ? NO_LINKS : floorIds.length === 0 ? await messageLinksOf(client, thread!.id, shown, { sharedOnly: false, words, customer, workerShown, visibleFiles: (fileIds) => visibleAttachments(client, context, fileIds) }) : await linksByThread(client, context, shown, words, customer, (threadId) => (floor.byThread.has(threadId) ? gates.at(floor.byThread.get(threadId)!.siteId).open : workerShown))
    // ---- B-TH-079: the office reads which messages were erased, an inbound mail's skipped files and the mail waiting for a person.
    const erased = office ? await erasedAmong(client, shown) : new Set<string>()
    // tw-s S.5 ("Email details"): ONE read of the page's inbound mails — their skipped files and their details, the office's only.
    const inbound = office ? await inboundMailsOf(client, shown) : NO_INBOUND_MAILS
    // A mail that somebody of ours put in by hand says who, for good; the office's only.
    const brought = office ? await broughtOf(client, shown) : NOBODY_BROUGHT
    const waitingMail = office ? (thread && contactWords(contact) ? await waitingMailOf(client, actor, thread.id) : null) : undefined
    // owr-s1-3 s3.5: each work order's note is labelled ("For the floor", "For the floor · B-<code>"); s3.2: whom a shared message names.
    const basketCodes = office && floorIds.length > 0 ? await basketCodesOf(client, shown) : new Map<string, string>()
    const chatMentions = office ? await chatMentionIdsOf(client, shown.filter((row) => row.audience === 'PARTNER').map((row) => row.id)) : new Map<string, string[]>()
    // ---- B-SA-061: a message about a work order this reader does not reach is read without it (the wall).
    const aboutHeld = office ? await aboutsHeldBack(client, actor, shown) : NONE_HELD
    // owb-po-f1b: the office names who caused each quiet line (one read of their names); a portal or link reader never reads who.
    const quietActors = office ? [...new Set(shown.flatMap((row) => quietActorOf(row) ?? []))] : []
    const quietWho = office ? new Map((quietActors.length > 0 ? await client.user.findMany({ where: { id: { in: quietActors } }, select: { id: true, displayName: true, partyId: true } }) : []).filter((user) => customer === null || user.partyId === null).map((user) => [user.id, user.displayName] as const)) : null
    // owr-s1-1 step 5: ONE read of the lines the page's quiet lines name (the office's only; a line of another order: none).
    const lines = office ? await quietLineWordsOf(client, thread ?? { recordType: record.type, recordId: record.id }, shown) : null // owr-s1-3: a floor-only page has no order thread
    // owr-s1-2: the people the page's quiet lines added or took out, as faces (ONE read; the office reads every name).
    const whomIds = office ? [...new Set(shown.flatMap((row) => quietWhomOf(row) ?? []))] : []
    // owr-s1-2 (the S1 lead's contract change): ONE face book of the answer — every writer's key (`authorFaceKey`, the quotes' too) and
    // the quiet lines' people (`whom`); the office names everybody.
    const faced = office && context.audience === 'office'
      ? await authorFacesOf(client, { door: 'OFFICE', userId: context.actorId, partyId: null, companyName: null }, [
          ...told.map((row) => ({ id: row.id, authorKind: row.authorKind, authorName: row.authorName, channel: faceChannel(row, customer), quiet: row.eventKey !== null, authorId: row.authorId ?? null })),
          ...[...(links.sources?.values() ?? [])].map((source) => ({ id: source.id, authorKind: source.authorKind, authorName: source.authorName, channel: faceChannel(source, customer), ...(source.authorId !== undefined ? { authorId: source.authorId } : {}) })),
        ], whomIds, serverClock.now())
      : null
    const whoms = office ? new Map(whomIds.flatMap((userId) => { const face = faced?.book.of(userId); return face && (customer === null || face.side !== 'CUSTOMER') ? [[userId, face] as const] : [] })) : null
    // owr-s1-2 (R18, D1 a): a message deleted for everyone is blanked for every reader; the Owner (threads.erased.read) alone reads its
    // old text and who deleted it.
    const gone = (await deletionsOf(client, { userId: null }, shown.map((row) => row.id))).erased
    // (a floor-only page has no order thread: its notes are read blank there; the order's own page names them.)
    // Which of our messages the customer opened (somebody of the company, never who).
    const seen = office && thread?.partyId ? await openedByCustomer(client, { id: thread.id, partyId: thread.partyId }) : null
    // What people said under them with one tap (the office's page; the portal's asks for its own).
    const oks = office ? await oksOf(client, shown.filter((row) => !gone.has(row.id)).map((row) => row.id), { id: context.actorId, names: 'ALL', customer }) : new Map<string, never>()
    const readsText = office && gone.size > 0 && thread !== null && readsErasedText(actor, scopeOfThread(thread))
    const byIds = readsText ? [...new Set([...gone.values()].flatMap((mark) => mark.byId ?? []))] : []
    const goneBy = new Map((byIds.length > 0 ? await client.user.findMany({ where: { id: { in: byIds } }, select: { id: true, displayName: true } }) : []).map((user) => [user.id, user.displayName] as const))
    const owner = readsText ? { byName: (byId: string) => goneBy.get(byId) ?? null } : null
    return {
      thread: thread ? threadViewOf(thread) : null,
      // owr-s1-3 withChat (the floor label, the @), then owr-s1-2's blank of a deleted message (its @ too) and the writers' Face keys.
      messages: told.map((row) => withOks(withSeen(row, seen, faceKeyed(maskedMessage(withChat(withDepth(messageViewOf(row, attachments, shownFor(row), links, aboutHeld, grouped.counts, quietWho, lines, whoms), erased, inbound.skipped, office ? inbound.mails : null, brought), office ? floorLabelOf(floor, row, basketCodes) : null, chatMentions.get(row.id)), gone.get(row.id), owner), faced?.keys ?? null)), oks)),
      nextCursor: rows.length > page.limit && last ? encodeCursor(last) : null,
      reading,
      ...(head ? { head } : {}),
      ...(waitingMail !== undefined ? { waitingMail } : {}),
      ...(done !== undefined ? { done } : {}), // B-TH-093
      ...contact,
      ...work0,
      ...waits,
      ...talk,
      ...portal,
    }
    // ---- end B-TH-079
  })
  // ---- B-TH-079: a portal or link reader is told an erased message too (read in the tenant's scope for the messages it holds).
  if (office || read.messages.length === 0) return read
  // ---- fix-wall-1: a walled file is left out of its message's files and out of its count (as if it were never attached).
  const walled = await walledForOutside(caller, read.messages.flatMap((message) => message.attachments.map((file) => file.id)))
  const unwalled = walled.size === 0 ? read : { ...read, messages: read.messages.map((message) => ({ ...message, attachments: message.attachments.filter((file) => !walled.has(file.id)) })) }
  // ---- end fix-wall-1
  const erased = await erasedForOutside(caller, context.tenantId, unwalled.messages.map((message) => ({ id: message.id, bodyText: message.body, authorName: message.author.name })))
  const told = erased.size === 0 ? unwalled : { ...unwalled, messages: unwalled.messages.map((message) => (erased.has(message.id) ? { ...message, erased: true } : message)) }
  // ---- end B-TH-079
  // ---- owr-s1-1 step 4 (THE face rule on every portal and link read, old messages too): a message of ours names its writer only when
  // they are given to the reader's customer (an open pool row, read in the tenant's scope after this read); a system, nameless or
  // not-given writer is hidden ("The factory"). The party's own messages keep their names.
  const partyId = context.audience === 'partner' || context.audience === 'link' ? context.partyId : null
  const ours = told.messages.filter((message) => message.direction !== 'INBOUND').map((message) => message.id)
  const shown = partyId && ours.length > 0 ? await shownFactoryAuthorsFor(caller, context.tenantId, partyId, ours) : new Set<string>()
  // owr-s1-2: every writer as a Face key for this reader (the face rule: `factory:<n>` for a factory person not given to the customer).
  const faced = partyId ? await authorFacesFor(caller, context.tenantId, { door: 'PORTAL', userId: me ?? '', partyId, companyName: null }, told.messages.map((message) => ({ id: message.id, authorKind: message.author.kind, authorName: message.author.name, channel: message.channel, quiet: message.event !== null && message.event !== undefined })), []) : null
  return {
    ...told,
    messages: told.messages.map((message) => {
      const keyed = { ...message, authorFaceKey: faced?.keys.get(message.id) ?? null }
      return message.direction === 'INBOUND' || shown.has(message.id) ? keyed : { ...keyed, author: { ...keyed.author, name: null, hidden: true } }
    }),
  }
  // ---- end owr-s1-1
}

/** The parts of command()'s tools the seam needs. */
export type ThreadTools = Pick<CommandTools, 'tx' | 'context' | 'now' | 'audit' | 'emit'>

/**
 * The record's thread inside a command, made when it has none (COL-001: one per record). Two first messages that race
 * both insert with ON CONFLICT DO NOTHING on (tenant, record): one row wins, and both go on with it. The thread takes
 * the record's company, site and party from its resolver; a thread made before its record had a party takes the
 * party once it has one. No permission check here: the caller (a route, an email job) has done its own.
 * A sent order that became an order has the order's thread: a mail, an answer or a line of the system that names it goes there (records.ts writePlaceOf).
 */
// owb- po2.3: it needs only the transaction, the time and the audit (a quiet line's writer passes no more).
export async function ensureThread(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, record: RecordRef, createdById: string | null): Promise<{ thread: ThreadRow; created: boolean }> {
  const { tx, now } = tools
  const order = await orderMadeOf(tx, record)
  if (order) return ensureThread(tools, order, createdById)
  // ---- B-PR-08a: a work order's, hold's or NCR's party is a wall party, never the thread's share party (records.ts NOT_SHAREABLE):
  // its thread is made, and stays, without one.
  const resolved: RecordScope | null = await resolveRecord(tx, record.type, record.id)
  const scope: RecordScope | null = resolved && !mayShare(record.type) ? { ...resolved, partyId: null } : resolved
  // ---- end B-PR-08a
  let thread = await tx.thread.findFirst({ where: recordWhere(record), select: THREAD_OFFICE })
  if (!thread) {
    if (!scope) throw new NotFoundError('Record not found.')
    const id = newId()
    await tx.thread.createMany({
      data: [
        {
          id,
          companyId: scope.companyId,
          siteId: scope.siteId,
          partyId: scope.partyId,
          recordType: record.type,
          recordId: record.id,
          replyToken: newReplyToken(),
          createdAt: now,
          updatedAt: now,
          createdById,
        },
      ],
      skipDuplicates: true,
    })
    thread = await tx.thread.findFirst({ where: recordWhere(record), select: THREAD_OFFICE })
    if (!thread) throw new ApiError('internal_error', 'The record\'s thread was neither made nor found.')
    if (thread.id === id) {
      tools.audit({
        action: 'threads.open',
        recordType: 'Thread',
        recordId: id,
        companyId: thread.companyId,
        siteId: thread.siteId,
        after: { recordType: record.type, recordId: record.id, partyId: thread.partyId, status: thread.status },
      })
      return { thread, created: true }
    }
  }
  if (thread.partyId === null && scope?.partyId) {
    const partyId = scope.partyId
    thread = await tx.thread.update({ where: { id: thread.id }, data: { partyId }, select: THREAD_OFFICE })
    tools.audit({ action: 'threads.setParty', recordType: 'Thread', recordId: thread.id, companyId: thread.companyId, siteId: thread.siteId, before: { partyId: null }, after: { partyId } })
  }
  return { thread, created: false }
}

/** A message for the seam: what the note route writes now, and the email steps later. */
export interface MessageInput {
  readonly direction: MessageDirection
  readonly channel: MessageChannel
  readonly author: { readonly kind: AuthorKind; readonly id: string | null; readonly name: string | null }
  /** Already cleaned (`cleanBody`). */
  readonly bodyText: string
  /** The sanitised HTML of an inbound mail only. */
  readonly bodyHtml?: string | null
  /** Checked people (`mentionProblems`); internal notes only. */
  readonly mentions?: readonly string[]
  /** A note of the system: what the notice of those people says, in their language (threads/system-says). */
  readonly says?: SystemSays
  /** Checked files (`attachmentProblems`). */
  readonly attachments?: readonly string[]
  /** The tablets read it too (B-W2b-F5): an internal note of a work order only. Default: it stays in the office. */
  readonly forFloor?: boolean
  readonly emailMessageId?: string | null
  /** When it entered the thread. Default: the command's time. */
  readonly at?: Date
  // ---- B-TH-045 (production lane T6): the batch of one action that writes on several records (a note to N records, the answer to
  // N orders of one customer): its events carry it, and each reader's notifications of the batch fold into one bell item.
  readonly batchId?: string
  // ---- end B-TH-045
  // ---- B-TH-048 (undo send): the OUTBOUND mail's message waits with its mail (Message.held): no customer reads it until the mail
  // leaves its window (the database releases it); written only with a mail that has a sendAfter (email-out sendEmail).
  readonly held?: boolean
  // ---- end B-TH-048
  // ---- B-TH-049: a typed amount (price grain): an internal note that stays in the office only (checked first: amountProblems).
  readonly amount?: MessageAmount | undefined
  // ---- B-TH-050: the message it answers or corrects, one at most (checked first: messageLinkProblems).
  readonly replyToMessageId?: string | null | undefined
  readonly correctsMessageId?: string | null | undefined
  // ---- end B-TH-049 / B-TH-050
  // ---- B-SA-051 (Sales page plan R9 "ONE bell mechanism"): a CHANGE NOTE — a SYSTEM internal note about a change of a sales order,
  // on the order's thread (the system line, B-SA-052) or on a work order's (its floor note, B-SA-053). It rides on
  // thread.message_posted, and the followers' bell tells everyone on the order of it, ONE item per reader and change, never
  // `causedById` (the office person whose command made the change; null: nobody of the office — the customer, the system).
  // `orderId` is the order changed (on its own thread: that order); `stillToDo` the steps still to do after it, when counted.
  readonly change?: { readonly causedById: string | null; readonly orderId: string; readonly stillToDo?: number; /* B-SA-052: told of the same act by another notice (B-PR-32) */ readonly alreadyTold?: readonly string[]; /** Told although they are not on the record: nobody is (notifications/never-nobody.ts). */ readonly alsoTell?: readonly string[] }
  // ---- end B-SA-051
  /** The designer's wall: people another notice tells of the same act, and who did it: no second bell item (a system note alone). */
  readonly alreadyTold?: readonly string[] | undefined
  /** The press that sent it has an Undo: whoever is told outside is told a few seconds later, and not at all once it is taken back. */
  readonly undoable?: boolean | undefined
  /** owr-s3-asks (N14): the approval request this message answers (approvals-out settle.ts): rides on thread.message_posted. */
  readonly approvalRequestId?: string | undefined
  // ---- B-SA-061: the part of its order the message is about (checked first: aboutProblems; the database checks it again). A
  // message of a sales order's thread only; a message shared with the customer never about a work order (office only).
  readonly about?: About | null | undefined
  // ---- end B-SA-061
  // ---- owr-s5-1 (the floor chat; platform/threads/floor only): a basket's message on its work order's thread (`about` a BasketAbout,
  // office only), and the role it calls on ("@ Designer" · "@ Team leader": Message.floorMention, the database's
  // Message_floor_mention: an office note of a floor room's thread, or of a work order's thread for the floor).
  readonly basket?: BasketAbout | null | undefined
  readonly floorMention?: 'DESIGNER' | 'TEAM_LEADER' | null | undefined
  // ---- end owr-s5-1
  // ---- session 5 N24: what a floor post is (Message.floorKind: UPDATE · QUESTION), only in a conversation of the floor (the database's
  // Message_floor_kind: a floor room's, a team room's, a floor bridge's, or a work order's note for the floor). Never changed after.
  readonly floorKind?: FloorKind | null | undefined
  /** The office person who put this mail of the customer in by hand (./brought-mail.ts; Message_brought_mail_check). Never changed after. */
  readonly broughtById?: string | null | undefined
}

// ---- B-SA-051: a change note is a SYSTEM internal note on a sales order's thread (of that order) or on a work order's thread.
const CHANGE_NOTE_REFUSAL = saidAlways("A change note is the system's internal note on its sales order's thread or on a work order's.", 'Una nota di modifica è la nota interna del sistema nella chat del suo ordine di vendita, o di un ordine di lavoro.')
function changeNoteProblem(thread: ThreadRow, input: MessageInput): boolean {
  const change = input.change
  if (!change) return false
  if (input.author.kind !== 'SYSTEM' || input.direction !== 'INTERNAL_NOTE') return true
  if (change.stillToDo !== undefined && (!Number.isInteger(change.stillToDo) || change.stillToDo < 0)) return true
  if (thread.recordType === 'SalesOrder') return change.orderId !== thread.recordId
  return thread.recordType !== 'WorkOrder'
}
// ---- end B-SA-051

/**
 * Writes one message into a thread, in the command's transaction: the message (append-only), the thread's last
 * activity, the audit row, `thread.message_posted`, and `thread.user_mentioned` for each person mentioned (not the
 * author). A shared message (OUTBOUND, INBOUND) needs the thread's party and carries it.
 */
export async function writeMessage(tools: ThreadTools, thread: ThreadRow, input: MessageInput): Promise<Prisma.MessageGetPayload<{ select: typeof MESSAGE_OFFICE }>> {
  const audience = audienceOf(input.direction)
  // ---- B-PR-08a: nothing is shared on a work order, a quality hold or a nonconformance (409 refusal/NOT_SHAREABLE, in words).
  if (audience === 'PARTNER' && !mayShare(thread.recordType)) throw notShareableRefusal()
  // ---- end B-PR-08a
  // About one person: an e-mail to them, never a chat that all of the customer's people read.
  if (input.direction === 'OUTBOUND' && input.channel !== 'EMAIL' && writtenByMailOnly(thread.recordType)) throw byMailOnlyRefusal()
  // The designer's wall, the last door every message passes: nothing a factory designer does writes to the customer by itself.
  if (input.direction === 'OUTBOUND' && tools.context?.audience === 'office' && designsSomewhere(actorOf(tools.context))) {
    const wall = await wallScopeOf(tools.tx, thread)
    assertTellsCustomer(tools.context, thread.recordType, wall)
    // Never an e-mail, whatever the office opened: a designer who may write does so in the order's chat, where the office reads along.
    if (input.channel === 'EMAIL' && designerStepOf(actorOf(tools.context), thread.recordType, wall) !== null) throw onlyOffice('ONLY_OFFICE')
  }
  if (audience === 'PARTNER' && thread.partyId === null) throw new ConflictError('This record has no customer or supplier to share a message with.', 'Questa scheda non ha un cliente o un fornitore a cui scrivere.')
  // The brand wall: a service case that went to another customer after its thread was made (before modules/sales/service refused
  // that, or in a race with the first message): nothing the office writes on it reaches the first customer any more.
  if (input.direction === 'OUTBOUND' && thread.recordType === 'ServiceCase' && (await resolveRecord(tools.tx, thread.recordType, thread.recordId))?.partyId !== thread.partyId) {
    throw new ConflictError("This case is another customer's now, and its conversation is still the first customer's: open a new case to write to this customer.", 'Questa pratica adesso è di un altro cliente, e la sua chat è ancora del primo: per scrivere a questo cliente apri una pratica nuova.')
  }
  const mentions = uniqueIds(input.mentions)
  const attachments = uniqueIds(input.attachments)
  if (mentions.length > 0 && input.direction !== 'INTERNAL_NOTE') throw new ApiError('internal_error', 'Only an internal note mentions people.')
  const forFloor = input.forFloor ?? false
  if (forFloor && (input.direction !== 'INTERNAL_NOTE' || !noteMayGoToFloor(thread.recordType))) throw new ApiError('internal_error', FLOOR_NOTE_REFUSAL)
  // ---- B-TH-049: an amount only on an office note that stays in the office (the routes say it in words first).
  if (input.amount && (input.direction !== 'INTERNAL_NOTE' || forFloor)) throw new ApiError('internal_error', forFloor ? AMOUNT_WORDS.FLOOR.en : AMOUNT_WORDS.SHARED.en)
  // ---- end B-TH-049
  if (changeNoteProblem(thread, input)) throw new ApiError('internal_error', CHANGE_NOTE_REFUSAL) // B-SA-051
  // ---- B-SA-061: an about only on a sales order's thread, and never an office-only kind on a shared message (the routes say it first).
  if (input.about && (thread.recordType !== ABOUT_THREAD_TYPE || (audience === 'PARTNER' && OFFICE_ONLY_ABOUT_KINDS.has(input.about.kind)))) throw new ApiError('internal_error', 'A message is about a part of its own sales order, and a message to the customer never about a work order.')
  // ---- owr-s5-1: a basket only on an office message of its work order's thread (the database checks the basket is of that work order);
  // the floor's @ only on an office note of a floor room's thread or of a work order's thread for the floor.
  if (input.basket && (input.about || input.basket.kind !== BASKET_ABOUT_KIND || thread.recordType !== BASKET_ABOUT_THREAD_TYPE || audience !== 'OFFICE')) throw new ApiError('internal_error', "A message is about a basket only in its work order's office notes.")
  if (input.floorMention && (input.direction !== 'INTERNAL_NOTE' || !(thread.recordType === 'FloorRoom' || (thread.recordType === BASKET_ABOUT_THREAD_TYPE && forFloor)))) throw new ApiError('internal_error', 'Only a floor chat message calls on a floor role.')
  // ---- end owr-s5-1
  // ---- session 5 N24: Update / Question only in a conversation of the floor (the floor chat's routes say it first).
  if (input.floorKind && !floorKindAllowed({ recordType: thread.recordType, forFloor, isBridge: thread.recordType === 'ChatGroup' && (await isFloorBridge(tools.tx, thread.recordId)) })) throw new ApiError('internal_error', 'Only a floor post says it is an update or a question.')
  const id = newId()
  const at = input.at ?? tools.now
  const row = await tools.tx.message.create({
    data: {
      id,
      threadId: thread.id,
      partyId: audience === 'PARTNER' ? thread.partyId : null,
      direction: input.direction,
      audience,
      channel: input.channel,
      authorKind: input.author.kind,
      authorId: input.author.id,
      authorName: input.author.name,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml ?? null,
      mentionedUserIds: mentions,
      attachmentFileIds: attachments,
      forFloor,
      emailMessageId: input.emailMessageId ?? null,
      at,
      createdAt: tools.now,
      ...(input.held ? { held: true } : {}), // B-TH-048
      ...(input.amount ? { amount: input.amount.value, amountCurrency: input.amount.currency } : {}), // B-TH-049
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}), // B-TH-050
      ...(input.correctsMessageId ? { correctsMessageId: input.correctsMessageId } : {}), // B-TH-050
      ...(input.about ? { aboutKind: input.about.kind, aboutId: input.about.id } : {}), // B-SA-061
      ...(input.basket ? { aboutKind: input.basket.kind, aboutId: input.basket.id } : {}), // owr-s5-1
      ...(input.floorMention ? { floorMention: input.floorMention } : {}), // owr-s5-1
      ...(input.floorKind ? { floorKind: input.floorKind } : {}), // session 5 N24
      ...(input.broughtById ? { broughtById: input.broughtById } : {}),
    },
    select: MESSAGE_OFFICE,
  })
  await tools.tx.thread.updateMany({ where: { id: thread.id, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: at } }] }, data: { lastMessageAt: at } })
  // ---- B-TH-093: a message shared with the party (theirs or ours) makes a conversation marked done open work again.
  if (audience === 'PARTNER' && (await reopenOnSharedMessage(tools.tx, thread.id))) {
    tools.audit({ action: 'threads.reopenWork', recordType: 'Thread', recordId: thread.id, companyId: thread.companyId, siteId: thread.siteId, before: { done: true }, after: { done: false, messageId: id } })
  }
  // ---- end B-TH-093
  tools.audit({
    recordType: 'Message',
    recordId: id,
    companyId: thread.companyId,
    siteId: thread.siteId,
    after: {
      threadId: thread.id,
      recordType: thread.recordType,
      recordId: thread.recordId,
      direction: input.direction,
      audience,
      channel: input.channel,
      attachments,
      mentions,
      forFloor,
      // B-TH-049: the amount as marked money (the history shows it only to a reader with the price grain).
      ...(input.amount ? { amount: markMoney('price', { value: input.amount.value, currency: input.amount.currency }) } : {}),
      // B-TH-050: what it answers or corrects.
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
      ...(input.correctsMessageId ? { correctsMessageId: input.correctsMessageId } : {}),
      // B-SA-061: what it is about.
      ...(input.about ? { about: { kind: input.about.kind, id: input.about.id } } : {}),
      // owr-s5-1: the basket of a floor chat message, and the floor role it calls on.
      ...(input.basket ? { about: { kind: input.basket.kind, id: input.basket.id } } : {}),
      ...(input.floorMention ? { floorMention: input.floorMention } : {}),
      ...(input.broughtById ? { broughtById: input.broughtById } : {}),
    },
  })
  // B-TH-045: the batch rides on both events (absent for a message of its own).
  const about = { threadId: thread.id, messageId: id, recordType: thread.recordType, recordId: thread.recordId, ...(input.batchId ? { batchId: input.batchId } : {}) }
  const where = { subject: thread.recordId, companyId: thread.companyId, siteId: thread.siteId }
  // B-SA-002: the record's customer for the office's live wall (the thread's party, a work order's, hold's or NCR's wall party).
  const liveParty = livePartyOf(await wallScopeOf(tools.tx, thread))
  // B-SA-051: a change note names who made the change (never told of it), the order changed and the steps still to do.
  const change = input.change ? { causedById: input.change.causedById, orderId: input.change.orderId, ...(input.change.stillToDo !== undefined ? { stillToDo: input.change.stillToDo } : {}), /* B-SA-052 */ ...(input.change.alreadyTold && input.change.alreadyTold.length > 0 ? { alreadyTold: [...new Set(input.change.alreadyTold)] } : {}), ...(input.change.alsoTell && input.change.alsoTell.length > 0 ? { alsoTell: [...new Set(input.change.alsoTell)] } : {}) } : {}
  tools.emit(eventFor(messagePosted, { ...where, payload: { ...about, direction: input.direction, audience, partyId: liveParty, ...change, ...(input.alreadyTold ? { alreadyTold: [...input.alreadyTold] } : {}), ...(input.approvalRequestId ? { approvalRequestId: input.approvalRequestId } : {}) /* owr-s3-asks */, ...(input.undoable ? { undoable: true as const } : {}) } }))
  // B-W2a-20 (COL-006, COL-011): each person the note mentions (not its author) gets a mention row with the note (where
  // was I mentioned), follows the record unless they have a follow row (muted stays muted), and is told (the event).
  const told = mentions.filter((userId) => userId !== input.author.id)
  if (told.length > 0) {
    const authorId = input.author.kind === 'USER' ? input.author.id : null
    await tools.tx.messageMention.createMany({
      data: told.map((userId) => ({ id: newId(), messageId: id, threadId: thread.id, recordType: thread.recordType, recordId: thread.recordId, userId, authorId, at, createdAt: tools.now })),
    })
    for (const userId of told) await followInCommand(tools, { type: thread.recordType, id: thread.recordId, companyId: thread.companyId, siteId: thread.siteId, livePartyId: liveParty /* B-SA-002 */ }, userId, 'MENTIONED', input.author.id)
  }
  for (const userId of told) tools.emit(eventFor(userMentioned, { ...where, payload: { ...about, userId, authorId: input.author.id, ...(input.says ? { says: { ...input.says, supplier: input.says.supplier.slice(0, 300) } } : {}) } }))
  return row
}

/**
 * What is wrong with the files a message attaches (empty: none). Each must be a file of the thread's record, AVAILABLE,
 * readable by an office writer (can(files.read) over its company; the system writes for itself), and for a shared
 * message also shared with the thread's party (by portal or link): a file the party may not see never goes to it.
 */
export async function attachmentProblems(tx: CommandTx, context: RequestContext, thread: Pick<ThreadRow, 'recordType' | 'recordId' | 'companyId' | 'siteId' | 'partyId'>, fileIds: readonly string[], audience: 'OFFICE' | 'PARTNER'): Promise<Issue[]> {
  if (fileIds.length === 0) return []
  const rows = await tx.storedFile.findMany({ where: { id: { in: [...fileIds] } }, select: { id: true, companyId: true, recordType: true, recordId: true, kind: true, createdById: true, status: true, partyId: true, category: true, priced: true /* B-CP-023 */ } })
  const byId = new Map(rows.map((row) => [row.id, row]))
  const actor = actorOf(context)
  const problems: Issue[] = []
  // B-TH-083: a measurement sheet goes with a message only from a writer who may open it (sales.measurements.view over the record).
  const opensSheets = !isOffice(context) || !rows.some(isMeasurementSheet) || mayOnThread(actor, MEASUREMENT_SHEET_PERMISSION, thread.recordType, (await resolveRecord(tx, thread.recordType, thread.recordId)) ?? scopeOfThread(thread))
  // fix-wall-1: a shared message (a portal reply, a mail) never carries a file whose content is another customer's (the writer's
  // own transaction reads every file of the tenant: the office or the system).
  const walled = audience === 'PARTNER' && thread.partyId ? await contentWalledFor(tx, thread.partyId, rows.map((row) => row.id)) : new Set<string>()
  // B-CP-023: a priced file goes with a message (an office note, a reply to the customer, a mail: email-out/outbound.ts asks this
  // check) only from a writer who sees prices; for anyone else it is as unknown as a wrong id. The system writes for itself.
  const sees = seesPrices(actor)
  fileIds.forEach((fileId, index) => {
    const path = `body/attachments/${index}`
    const row = byId.get(fileId)
    if (!row || (isOffice(context) && !can(actor, FILES_READ, { companyId: row.companyId })) || (isMeasurementSheet(row) && !opensSheets) || !mayOpenPriced(row, sees) || !opensMoneyPaper(actor, row)) problems.push({ path, ...inWords('File not found.', 'Il file non si trova.') })
    else if (row.recordType !== thread.recordType || row.recordId !== thread.recordId) problems.push({ path, ...inWords('Only a file of this record can be attached.', 'Si può allegare solo un file di questa scheda.') })
    else if (row.status !== 'AVAILABLE') problems.push({ path, ...inWords(`This file is ${row.status}; only an available file can be attached.`, 'Questo file non è disponibile: si allega solo un file disponibile.') })
    else if (audience === 'PARTNER' && row.partyId !== thread.partyId) problems.push({ path, ...inWords("Share the file with the record's party first.", 'Prima condividi il file con il cliente o il fornitore della scheda.') })
    else if (audience === 'PARTNER' && walled.has(fileId)) problems.push({ path, message: CONTENT_WALL_WORDS })
  })
  return problems
}

// ---- fix-wall-1: the office's words (only the office and the system write these messages): why, never which other customer.
export const CONTENT_WALL_WORDS = saidAlways("This file shows goods of another customer, or of several customers (it is a copy of such a record's file): it is never sent to this customer. Attach a file of this customer's own goods instead.", 'Questo file mostra la merce di un altro cliente, o di più clienti (è la copia di un file di quelle schede): non va mai a questo cliente. Allega invece un file della sua merce.')
// ---- end fix-wall-1

/**
 * The designer's wall: a name in a note puts its person on the order (their follow row). The office gives an order that way; a factory designer
 * names only people who see it already.
 */
const mayGiveOrder = (context: RequestContext, recordType: string, scope: WallScope): boolean => context.audience !== 'office' || designerStepOf(actorOf(context), recordType, scope) === null
const reachesOrder = async (client: FactoryClient | CommandTx, context: RequestContext, reader: Actor, record: RecordRef, scope: WallScope): Promise<boolean> =>
  context.audience !== 'office' || !reader.userId || ownOrderHolds(client, { ...context, actorId: reader.userId, grants: reader.grants }, record, scope)

/** What is wrong with the people a note mentions (empty: none): each an ACTIVE person whose roles let them read the thread. */
export async function mentionProblems(tx: CommandTx, context: RequestContext, thread: ThreadRow, userIds: readonly string[], now: Date): Promise<Issue[]> {
  if (userIds.length === 0) return []
  if (context.audience === 'platform') throw new ApiError('internal_error', 'Mentions belong to a tenant.')
  const active = new Set((await tx.user.findMany({ where: { id: { in: [...userIds] }, status: 'ACTIVE' }, select: { id: true } })).map((user) => user.id))
  const scope = await wallScopeOf(tx, thread) // B-PR-08a part 2: a work order's, hold's or NCR's customer decides who may be mentioned
  const gives = mayGiveOrder(context, thread.recordType, scope)
  const problems: Issue[] = []
  for (const [index, userId] of userIds.entries()) {
    const path = `body/mentions/${index}`
    if (!active.has(userId)) {
      problems.push({ path, ...inWords('Not an active person of this tenant.', 'Non è una persona attiva.') })
      continue
    }
    // Their grants as a signed-in session would hold them (two-factor taken as proved: they will prove it to open it).
    // owr-s1-1: + the person (a chat group's people: the group wall; never a grant).
    const reader: Actor = { audience: 'office', tenantId: context.tenantId, userId, grants: sessionGrants({ requireMfa: false }, await heldRoles(tx, userId, now), true) }
    if (!mayOnThread(reader, THREADS_READ, thread.recordType, scope) || !(gives || (await reachesOrder(tx, context, reader, { type: thread.recordType, id: thread.recordId }, scope)))) problems.push({ path, ...inWords("This person cannot read this record's thread.", 'Questa persona non può leggere la chat di questa scheda.') })
  }
  return problems
}

/** The most people the mention list reads (a tenant's office staff, by name). */
export const MAX_MENTIONABLE = 500

/**
 * GET /threads/<type>/<id>/people: who a note on the record may mention (COL-006) — the same rule `mentionProblems`
 * checks at write: ACTIVE people whose roles let them read the record's thread (two-factor taken as proved). Office
 * writers only (threads.post over the record); names only, never an address or a role.
 */
export async function mentionablePeople(caller: CommandCaller, record: RecordRef, now: Date): Promise</* T7 */ TaggedPerson[]> {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const { scope } = await openedRecord(client, context, record)
    if (!mayOnThread(actor, THREADS_POST, record.type, scope)) throw new ForbiddenError()
    const users = await client.user.findMany({
      where: { status: 'ACTIVE' },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: MAX_MENTIONABLE,
      select: { id: true, displayName: true },
    })
    const gives = mayGiveOrder(context, record.type, scope)
    const people: Array<{ id: string; name: string }> = []
    const held = await heldRolesOf(client, users.map((user) => user.id), now) // gh-s4 (speed sweep S2): one read, not one per person
    for (const user of users) {
      // owr-s1-1: + the person (a chat group's people: the group wall; never a grant).
      const reader: Actor = { audience: 'office', tenantId: context.tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, held.get(user.id) ?? [], true) }
      if (mayOnThread(reader, THREADS_READ, record.type, scope) && (gives || (await reachesOrder(client, context, reader, record, scope)))) people.push({ id: user.id, name: user.displayName })
    }
    // ---- T7 (production lane agreement): the tags a module registered (./people-tags: the record's production supervisor),
    // tagged people first, in the reader's language; a tag only marks a person already listed.
    const locale = (await client.user.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? null
    return taggedFirst(people, await peopleTagsOf(client, record), tagLanguageOf(locale))
    // ---- end T7
  })
}

export interface NoteInput {
  readonly body: string
  readonly mentions?: readonly string[] | undefined
  readonly attachments?: readonly string[] | undefined
  /** "For the floor" (B-W2b-F5): a work order's only. */
  readonly forFloor?: boolean | undefined
  // ---- B-TH-049: a price in its own field (price grain), never for the floor.
  readonly amount?: MessageAmount | undefined
  // ---- B-TH-050: the message it answers or corrects (one at most).
  readonly replyToMessageId?: string | undefined
  readonly correctsMessageId?: string | undefined
  // ---- B-SA-061: the part of its order the note is about (a sales order's note only).
  readonly about?: About | undefined
  // ---- B-CP-020: the writer's "Send it anyway" for words that look like a price (never for a note for the floor).
  readonly pricesInWordsOk?: boolean | undefined
  /** The basket an answer to a basket's message is about (chat/floor.ts only: no route takes it): it stands in that basket's chat. */
  readonly basket?: BasketAbout | undefined
}

// ---- B-CP-020 (customer page plan O5, L3; review F5): an office note or reply whose words look like a price is held once with a
// warning (409 refusal/NAMES_A_PRICE; the words repeat no amount) until the writer sends it anyway (`pricesInWordsOk`); a purchase's
// thread is not warned (factory-domain threads/price-check pricesInWordsRefusal). Shared with ./replies.ts.
export function pricesInWordsHeld(bodyText: string, kind: PricesInWordsKind, recordType: string, pricesInWordsOk: boolean | undefined): DomainError | null {
  const refusal = pricesInWordsRefusal(bodyText, { kind, recordType, pricesInWordsOk: pricesInWordsOk === true })
  return refusal ? new DomainError('conflict', refusal.words.en, [{ path: `refusal/${refusal.code}`, ...inWords(refusal.words.en, refusal.words.it) }], { en: refusal.words.en, it: refusal.words.it }) : null
}
// ---- end B-CP-020

// ---- B-TH-049: a note for the floor whose words look like a price is held (409 refusal/FLOOR_PRICE, the reason named).
export function floorPriceHeld(bodyText: string): DomainError | null {
  const refusal = floorPriceRefusal(bodyText)
  return refusal ? new DomainError('conflict', refusal.words.en, [{ path: `refusal/${refusal.code}`, ...inWords(refusal.words.en, refusal.words.it) }], { en: refusal.words.en, it: refusal.words.it }) : null
}
// ---- end B-TH-049

/**
 * Session 5 N24: the files of an office note in a room the floor reads — each shared with the floor (its FLOOR mark) and never priced (a
 * priced file never has the mark: files pricedFileProblem; asked again here); else the words "share it with the floor first". A file
 * attachmentProblems refused already (unknown, another record's) is not named twice.
 */
async function floorRoomFileProblems(tx: CommandTx, fileIds: readonly string[]): Promise<Issue[]> {
  if (fileIds.length === 0) return []
  const shared = new Set((await tx.storedFile.findMany({ where: { id: { in: [...fileIds] }, status: LIVE_FILE_STATUS, visibility: { has: 'FLOOR' }, priced: false }, select: { id: true } })).map((row) => row.id))
  const known = new Set((await tx.storedFile.findMany({ where: { id: { in: [...fileIds] } }, select: { id: true } })).map((row) => row.id))
  return fileIds.flatMap((fileId, index) => (known.has(fileId) && !shared.has(fileId) ? [{ path: `body/attachments/${index}`, ...inWords(OFFICE_FLOOR_WORDS.ROOM_FILE_NOT_FLOOR.en, OFFICE_FLOOR_WORDS.ROOM_FILE_NOT_FLOOR.it) }] : []))
}

/** What was written about a sent order goes into the order's conversation: there it answers or corrects no message of the talk before. */
export const inPlace = <T extends { readonly replyToMessageId?: string | null | undefined; readonly correctsMessageId?: string | null | undefined }>(asked: RecordRef, input: T): T =>
  asked.type === 'PortalOrderRequest' ? { ...input, replyToMessageId: undefined, correctsMessageId: undefined } : input

/** POST /threads/<type>/<id>/notes (threads.postNote): an internal note, the thread made with the first one. */
export async function postNote(caller: CommandCaller, record: RecordRef, input: NoteInput, idempotencyKey?: string): Promise<{ thread: ThreadView; message: MessageView }> {
  // ---- B-SA-048 (review F-6): a note on a change request goes into its order's conversation (one place to talk).
  const place = await caller.withClient((client) => writePlaceOf(client, record))
  if (place) return postNote(caller, place, inPlace(record, input), idempotencyKey)
  // ---- end B-SA-048
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const draft = { bodyText: cleanBody(input.body), mentions: uniqueIds(input.mentions), attachments: uniqueIds(input.attachments), forFloor: input.forFloor ?? false }
  // ---- session 5 N24 (the lead's yes; research 4-chat § 5 "the leak"): the floor reads EVERY office note of a site's room ("Floor ·
  // everybody") and of a team's room (floor/access.ts roomMessagesWhere) — so a note there is a note for the floor, ticked or not: the
  // HARD floor price hold below (never "send it anyway"), no amount, and only files shared with the floor (never a priced one).
  const floorRoom = isFloorReadRoom(record.type)
  // ---- B-TH-049: the amount's own problems (a whole number of cents, ISO 4217, never for the floor). B-SA-061: an about only on a
  // sales order's note.
  const problems = [
    ...noteProblems(draft),
    ...(input.amount ? amountProblems(input.amount, { forFloor: draft.forFloor }) : []),
    ...(input.amount && floorRoom ? [{ path: 'body/amount', ...inWords(OFFICE_FLOOR_WORDS.ROOM_AMOUNT.en, OFFICE_FLOOR_WORDS.ROOM_AMOUNT.it) }] : []), // session 5 N24
    ...aboutShapeProblems(record.type, input.about, 'OFFICE'),
  ]
  if (problems.length > 0) throw new ValidationError('The note is not valid.', problems, 'La nota non va bene.')
  const { scope, wallHolds } = await caller.withClient(async (client) => {
    const found = await officeRecord(client, record)
    // owb-po-f1b (base ask 13:39): the order wall (po2.4, R20) on a note too, as on the read and the timeline: not on the order = not found.
    return { scope: found.scope, wallHolds: await orderWallHolds(client, context, record, found.scope) }
  })
  if (!mayOnThread(actor, THREADS_READ, record.type, scope) || !wallHolds) throw new NotFoundError('Record not found.')
  if (!mayOnThread(actor, THREADS_POST, record.type, scope)) throw new ForbiddenError()
  if (draft.forFloor && !noteMayGoToFloor(record.type)) throw new ValidationError('The note is not valid.', [{ path: 'body/forFloor', message: FLOOR_NOTE_REFUSAL }], 'La nota non va bene.')
  // ---- B-TH-049: a note for the floor that looks like it holds a price is held before it goes, with the reason. Session 5 N24: a note in
  // a room the floor reads is one (the leak: it was only warned once, NAMES_A_PRICE, and "send it anyway" put it on every tablet).
  const forTheFloor = draft.forFloor || floorRoom
  const held = forTheFloor ? floorPriceHeld(draft.bodyText) : null
  if (held) throw held
  // ---- end B-TH-049
  // ---- B-CP-020: an office note whose words look priced is held once (a note for the floor was held above, whatever the tick).
  const priced = forTheFloor ? null : pricesInWordsHeld(draft.bodyText, 'note', record.type, input.pricesInWordsOk)
  if (priced) throw priced
  // ---- end B-CP-020
  const links: MessageLinkInput = { replyToMessageId: input.replyToMessageId ?? null, correctsMessageId: input.correctsMessageId ?? null } // B-TH-050

  const { result } = await command(
    caller,
    { name: 'threads.postNote', idempotencyKey, input: { recordType: record.type, recordId: record.id, ...draft, amount: input.amount ?? null, ...links, /* B-SA-061 */ about: input.about ?? null, /* B-CP-020 */ pricesInWordsOk: input.pricesInWordsOk === true } },
    async (tools) => {
      const { thread } = await ensureThread(tools, record, context.actorId)
      // The thread as it is now (made by this command or a racing one): its scope decides (B-PR-08a part 2: with its wall party).
      const wall = await wallScopeOf(tools.tx, thread)
      if (!mayOnThread(actor, THREADS_POST, record.type, wall)) throw new ForbiddenError()
      const words = wordsWhere(actor, record.type, wall) // the designer's wall: what the note may answer, and quote
      if (thread.status !== 'OPEN') throw new InvalidStateError('This thread is closed; reopen it to write a note.', 'Questa chat è chiusa: riaprila per scrivere una nota.')
      const issues = [
        ...(await attachmentProblems(tools.tx, context, thread, draft.attachments, 'OFFICE')),
        ...(floorRoom ? await floorRoomFileProblems(tools.tx, draft.attachments) : []), // session 5 N24
        ...(await mentionProblems(tools.tx, context, thread, draft.mentions, tools.now)),
        ...(await messageLinkProblems(tools.tx, thread, links, { direction: 'INTERNAL_NOTE', channel: 'APP', forFloor: draft.forFloor, words })), // B-TH-050
        ...(await aboutProblems(tools.tx, actor, thread, input.about, 'OFFICE')), // B-SA-061
      ]
      if (issues.length > 0) throw new ValidationError('The note is not valid.', issues, 'La nota non va bene.')
      const author = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } })
      const message = await writeMessage(tools, thread, {
        direction: 'INTERNAL_NOTE',
        channel: 'APP',
        author: { kind: 'USER', id: context.actorId, name: author?.displayName ?? null },
        bodyText: draft.bodyText,
        mentions: draft.mentions,
        attachments: draft.attachments,
        forFloor: draft.forFloor,
        ...(input.amount ? { amount: input.amount } : {}), // B-TH-049
        ...links, // B-TH-050
        ...(input.about ? { about: input.about } : {}), // B-SA-061
        ...(input.basket ? { basket: input.basket } : {}),
      })
      await clearDraftInCommand(tools, context.actorId, record) // B-TH-092
      const current = await tools.tx.thread.findUniqueOrThrow({ where: { id: thread.id }, select: THREAD_OFFICE })
      const attachments = await visibleAttachments(tools.tx, context, message.attachmentFileIds)
      // tw-s S.3 (B4): the answer's quote names a floor worker only through the site's gate, as the thread's read does.
      const gates = await workerGatesFor(tools.tx, links.replyToMessageId || links.correctsMessageId ? [thread.siteId] : [])
      const linked = await messageLinksOf(tools.tx, thread.id, [message], { sharedOnly: false, words, workerShown: gates.at(thread.siteId).open, /* tw-s S.1 */ visibleFiles: (fileIds) => visibleAttachments(tools.tx, context, fileIds) }) // B-TH-050
      return { thread: threadViewOf(current), message: messageViewOf(message, attachments, true, linked) }
    },
  )
  return result
}

/** PUT /threads/<type>/<id>/status (threads.setStatus): close or reopen the record's thread. */
export async function setThreadStatus(
  caller: CommandCaller,
  record: RecordRef,
  input: { readonly status: ThreadStatus; readonly version: number; readonly reason?: string | undefined },
  idempotencyKey?: string,
): Promise<ThreadView> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  // ---- B-PR-08a part 2: closing or reopening a work order's, hold's or NCR's thread asks its wall party too.
  const { thread, scope } = await caller.withClient(async (client) => {
    const found = await client.thread.findFirst({ where: recordWhere(record), select: THREAD_OFFICE })
    return { thread: found, scope: found ? await wallScopeOf(client, found) : null }
  })
  if (!thread || !scope || !mayOnThread(actor, THREADS_READ, record.type, scope)) throw new NotFoundError('This record has no thread.')
  if (!mayOnThread(actor, THREADS_MANAGE, record.type, scope)) throw new ForbiddenError()
  // ---- end B-PR-08a
  // ---- B-TH-066 (PROJ.record-F04): a CLOSED project's thread opens only with the project (Reopen on the project: one command).
  if (record.type === 'Project' && input.status === 'OPEN') {
    const project = await caller.withClient((client) => client.project.findUnique({ where: { id: record.id }, select: { status: true } }))
    if (project?.status === 'CLOSED') throw new ConflictError('This project is closed: reopen the project, and its conversation opens with it.', 'Questo progetto è chiuso: riapri il progetto, e la sua chat si apre con lui.')
  }
  // ---- end B-TH-066
  return writeThreadStatus(caller, record, thread.id, input, idempotencyKey)
}

/**
 * The status write itself (threads.setStatus): its caller asked the right first — setThreadStatus above (threads.manage), or session 5 N23
 * chat/bridges.ts setBridgeStatus (a chat with the floor: the person who opened it, or the owner).
 */
export async function writeThreadStatus(
  caller: CommandCaller,
  record: RecordRef,
  threadId: string,
  input: { readonly status: ThreadStatus; readonly version: number; readonly reason?: string | undefined },
  idempotencyKey?: string,
): Promise<ThreadView> {
  const { result } = await command(
    caller,
    {
      name: 'threads.setStatus',
      idempotencyKey,
      input: { recordType: record.type, recordId: record.id, ...input },
      record: { type: 'Thread', id: threadId, expectedVersion: input.version, transition: { machine: threadMachine, to: input.status } },
    },
    async ({ tx, audit, record: guarded }) => {
      const row = await tx.thread.findUniqueOrThrow({ where: { id: threadId }, select: THREAD_OFFICE })
      audit({
        recordType: 'Thread',
        recordId: threadId,
        companyId: row.companyId,
        siteId: row.siteId,
        before: { status: guarded?.from ?? null },
        after: { status: row.status },
        ...(input.reason ? { reason: input.reason } : {}),
      })
      return threadViewOf(row)
    },
  )
  return result
}

// ---- B-TH-044: the portal reply (./replies.ts) answers as the note route does: the message as the office reads it, its files.
export { messageViewOf, visibleAttachments }
// ---- end B-TH-044
