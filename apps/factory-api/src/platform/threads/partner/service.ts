import type { ReaderLocale } from '../../portal/product-name'
import type { FastifyRequest } from 'fastify'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { PORTAL_COMMENT } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_READ, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { cleanBody, excerptOf, uniqueIds, type ThreadStatus } from '@nexus/factory-domain/threads/rules'
import { composerOf, partnerThreadWords, PARTNER_THREADS_SCAN, postProblems, sideOf } from '@nexus/factory-domain/threads/partner/rules'
import { encodeCursor } from '@nexus/factory-domain/threads/timeline'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { systemCallerOf } from '../../files/files'
import { audienceSees, type FileAudience } from '../../files/rules'
import { kindsOfSession, partnerCallerOf, partnerReaderOf, type PartnerCaller } from '../../search/partner/session'
import type { PartnerReader, PartnerRecord } from '../../search/partner/view'
import { partnerViewOf, viewFits } from '../../search/partner/views'
import type { AttachmentView } from '../contract'
import { afterCursor, cursorOf, ensureThread, type RecordRef } from '../threads'
// ---- B-TH-050: what a shared message answers or corrects, as the partner may see it.
import { messageLinksOf, NO_LINKS, type MessageLinks } from '../threads'
import { finishedLinks } from '../threads' // tw-s S.1: the quotes finished after the partner's read (mine, erased, walled files)
import type { LinkedMessage } from '../threads' // pt-s S.4: the quote of what a portal post answers
// ---- B-TH-085: the customer attaches files to its own record from the portal (behind the outside-upload gate and the scanner).
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { FILES_MANAGE, FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { isMeasurementSheet } from '@nexus/factory-domain/files/measurements'
import { PORTAL_FILES_PER_RECORD, portalFileKindOf, portalUploadWords } from '@nexus/factory-domain/threads/partner/uploads'
import { SYSTEM_ACTOR_ID, type SystemContext } from '../../../core/context'
import { completeUpload, requestUpload } from '../../files/files'
import { keepVoiceLength } from '../floor/voice-length'
import { assertOutsideUploadsOpen, outsideUploadsWordsFor } from '../../files/multipart/outside'
import { ownerOf } from '../../files/owned'
import { normaliseContentType } from '../../files/rules'
import type { FilesRuntime } from '../../files/service'
// ---- end B-TH-085
import type { PartnerMessageView } from './contract'
// ---- B-TH-027: the person's own read mark (their post moves it; "New since your last visit"; the list's new counts).
import { markThreadRead, readingOf, unreadCounts } from '../reads'
import { readOwnMessage } from '../reads' // pg-s1 S1.4: the one helper every portal write path calls
// ---- end B-TH-027
// ---- B-TH-079: a message erased after a privacy request is told apart from one that only carries files.
import { erasedForOutside } from '../feed-depth'
import { sentForDesigner } from '../designer/passes' // the designer's wall
// ---- B-TH-092: the person's draft of the record goes with their post.
import { clearDraftInCommand } from '../draft-keys'
// ---- B-TH-093: their post makes a conversation marked done open work again (the same bookkeeping as its last activity).
import { reopenOnSharedMessage } from '../work-state'
// ---- fix-wall-1: a file whose content is another customer's (an old copy of a mixed lot's photo) is never shown, counted or attached.
import { plainFloorNames, walledForOutside } from '../../files/content-wall'
// ---- B-CP-023 (customer page plan, the money wall D6, L1): a priced file on a portal message, for a brand reader without prices.
import { mayOpenPriced, PRICED_LOCK, seesPrices } from '@nexus/factory-domain/files/priced'
// ---- end B-CP-023
// ---- B-CP-079: "Ask the factory designer" rides on the post (checked before it; the note after it).
import { askDesignerAfterPost, cappedAnswer, planDesignerAsk, type DesignerAskAnswer } from './designer-ask'
import { feedEventOf, groupQuietLines } from '@nexus/factory-domain/threads/quiet-lines' // owb- po2.3
// owr-s1-1 step 4: THE face rule on every portal read (a factory writer not given to the customer is "The factory", old messages too).
import { shownFactoryAuthorsFor } from '../chat/faces'
// ---- end owr-s1-1
// ---- owr-s1-2: a quiet line's person as a face; never their id as an argument.
import { authorFacesFor } from '../chat/faces'
import { portalQuietArgs, quietActorOf, quietWhomOf } from '@nexus/factory-domain/threads/quiet-lines'
import type { Face, FaceReader } from '@nexus/factory-domain/threads/chat/faces'
import { PERSON_QUIET_KEYS } from '../threads'
import { LINE_QUIET_KEYS, quietLineIdOf, quietLineWordsOf, type QuietLineWords } from '../threads' // owr-s1-c2
import type { FaceBook } from '../chat/faces' // owr-s1-c2
import { putInByHand } from '../feed-depth'
import { deletionsOf, maskedMessage, notHiddenFor, noTakenOutMail } from '../chat/deleted' // R18: deleted for everyone / for me
// ---- end owr-s1-2
import { talkForPortal, type NowOrder } from '../talk-before'
import { orderMadeOf, portalReadsThread } from '../records' // session 6 (N22): a quote's or an invoice's conversation with the price right
import { readableLinesOutside } from '../file-sight' // session 6 (N22)
// ---- owr-s1-3 (S1 the chat, server B): @ mentions in a portal post (s3.2) and voice messages from the composer (s3.3).
import { PORTAL_VOICE_PER_RECORD } from '@nexus/factory-domain/threads/partner/uploads'
import { serverClock } from '../../../core/time'
import { chatMentionIdsOf, chatMentionProblems, mentionPlanFor, portalMentionFacesOf, writeChatMentions } from '../chat/mentions'
import { chatReaderOf } from '../chat/chat-reader'
// Session 5 (Owner round 2026-12-17, N23): in a chat the office opened with the floor, a customer's price words never reach the floor.
import { floorPriceRefusal } from '@nexus/factory-domain/threads/price-check'
import { floorKindsOf, isFloorBridge, messagesWithWaitingPaper } from '../chat/bridge-walls'
import { writersOn } from '../chat/known-people'
import { chatRefusal } from '../chat/refusals'
import { oksOf, withOks } from '../chat/ok-reads'
import { openedByFactory } from '../chat/seen'
import { portalWaitingOf } from '../chat/portal-waiting'
import { voiceLengthFits, voiceTooLong } from '../chat/voice'
import { UPLOAD_ACTION } from './upload-action'
// ---- end owr-s1-3
import { LIVE_FILE_STATUS } from '../../files/live' // s3-files (N11)

/**
 * A record's thread in a portal session (B-W2b-168; COL-059, COL-060; design portal.frame › thread "Ask a question /
 * Messages", portal.customer.home › recent-messages). Everything is read in the PARTNER scope (factory_partner_runtime:
 * the party's row-level security; a thread of another party, an internal note, who in the office wrote a message and the
 * thread's last activity are not there to read), and a record is one the partner may open (its partner view,
 * search/partner/views: the party's own record of a kind the person's portal shows, in the state the partner knows it in,
 * threads.read over its company — the session's — and the party).
 *
 *   read   GET /portal/threads/<type>/<id>: the record as the partner knows it (their reference first), the shared
 *          messages newest first with the files the partner may see, and the composer: whether the person may write
 *          (portal.comment, an open thread, not a preview), why not in their language, and "You can also answer our
 *          e-mails" when our mail on this thread carries its reply address (COL-060).
 *   list   GET /portal/threads: the party's conversations by their newest shared message (from=company: ours), for the
 *          Messages list and Home's "recent messages from us".
 *   post   POST /portal/threads/<type>/<id>/messages: a portal post (COL-060: one thread whichever way the partner answers).
 *          The record's thread is made first when it has none, in the tenant's system scope (the partner role cannot
 *          insert a Thread; ensureThread takes the record's company, site and party from its resolver, and a thread of
 *          another party refuses). Then ONE command in the partner's own scope writes the Message — INBOUND, PARTNER,
 *          PORTAL, author PARTY by the person's name, never an author id, mention or floor flag (no column grant; the
 *          portal-frame guard holds the same shape) — with its audit row (the actor is the person) and
 *          `thread.message_posted` (the office's followers are told "a reply arrived"). Attachments: files of the
 *          record shared with the party, available. A CLOSED thread refuses in words (the email step holds a mail to a
 *          closed thread for a person; the portal says so at once). Right after, the thread's last activity moves to the
 *          post in the system scope (the partner role cannot update a Thread): bookkeeping, as the session's idle slide.
 * A link session is not served here (its own record's shared messages stay on GET /threads/<type>/<id>).
 */

const [messagePosted] = threadEvents

/** What the partner role reads of a message (never the author id, the mentions or the floor flag). */
const MESSAGE_PARTNER = {
  id: true,
  threadId: true,
  direction: true,
  channel: true,
  authorKind: true,
  authorName: true,
  bodyText: true,
  bodyHtml: true,
  attachmentFileIds: true,
  at: true,
  // B-TH-050: the shared message it answers or corrects (partner-readable: a shared message points only at a shared one).
  replyToMessageId: true,
  correctsMessageId: true,
  // owb- po2.3: a quiet line's key and arguments.
  eventKey: true,
  eventArgs: true,
} as const satisfies Prisma.MessageSelect
type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_PARTNER }>

/** What the partner role reads of a thread (never the reply token, the last activity or who opened it). */
const THREAD_PARTNER = { id: true, companyId: true, siteId: true, partyId: true, recordType: true, recordId: true, status: true } as const satisfies Prisma.ThreadSelect
type ThreadRow = Prisma.ThreadGetPayload<{ select: typeof THREAD_PARTNER }>

const FILE_PARTNER = { id: true, companyId: true, recordType: true, recordId: true, kind: true, originalName: true, contentType: true, sizeBytes: true, status: true, visibility: true, partyId: true, /* B-CP-023 */ priced: true } as const satisfies Prisma.StoredFileSelect

/** The audit action of a portal post: its actor is the person who wrote it (`mine`). */
export const POST_ACTION = 'portal.postMessage'

interface OpenRecord {
  readonly record: PartnerRecord
  readonly scope: ScopedRecord
}

/** The record if the partner may open it (its view, the person's kinds, threads.read over it; session 6 N22: a quote's or an invoice's conversation with the price right), else 404 in words. */
async function openRecord(client: FactoryClient, caller: PartnerCaller, ref: RecordRef, /* B-TH-069 */ reader: PartnerReader): Promise<OpenRecord> {
  const view = partnerViewOf(ref.type)
  const kinds = await kindsOfSession(client, caller)
  if (!view || !viewFits(view, kinds)) throw new NotFoundError('Record not found.', 'Non si trova.')
  const [record] = await view.read(client, [ref.id], reader)
  const scope = { companyId: record?.companyId ?? null, partyId: caller.context.partyId }
  if (!record || !can(caller.actor, THREADS_READ, scope) || !portalReadsThread(caller.actor, ref.type, scope)) throw new NotFoundError('Record not found.', 'Non si trova.')
  return { record, scope }
}

// ---- B-TH-092: the portal's drafts open a record the same way (../drafts.ts).
export { openRecord as openPartnerRecord }
// ---- end B-TH-092
// ---- owr-s1-3 s3.1 / s3.3 / s3.4: the chat's search, small previews and profiles see a portal reader's files through the same walls.
export { visibleAttachments as partnerVisibleAttachments }
// ---- end owr-s1-3

// ---- owr-s1-2: the portal person's face reader (THE face rule), and the Face keys of what a portal message quotes.
const portalFaceReaderOf = (caller: PartnerCaller): FaceReader => ({ door: 'PORTAL', userId: caller.context.actorId, partyId: caller.context.partyId, companyName: caller.session.company.name })
function quotesKeyed(view: PartnerMessageView, keys: ReadonlyMap<string, string | null>): PartnerMessageView {
  const quote = (linked: PartnerMessageView['replyTo']): PartnerMessageView['replyTo'] => (linked ? { ...linked, authorFaceKey: keys.get(linked.id) ?? null } : linked)
  return { ...view, ...(view.replyTo !== undefined ? { replyTo: quote(view.replyTo) } : {}), ...(view.corrects !== undefined ? { corrects: quote(view.corrects) } : {}) }
}
// ---- end owr-s1-2

// TH-5 follow-up (B-TH-253): + the record's date as its partner view gives it (a project's target date; the search already sends it).
const recordViewOf = (type: string, record: PartnerRecord) => ({ type, id: record.id, theirRef: record.theirRef, ourRef: record.ourRef, subtitle: record.subtitle, status: record.status, date: record.date ? toUtcIso(record.date) : null })

/** The attached files the partner may see: shared with its party's portal, available, and files.read over them. */
async function visibleAttachments(client: FactoryClient | CommandTx, caller: PartnerCaller, fileIds: readonly string[]): Promise<Map<string, AttachmentView>> {
  const seen = new Map<string, AttachmentView>()
  const ids = [...new Set(fileIds)]
  if (ids.length === 0) return seen
  const viewer = { audience: 'partner' as const, partyId: caller.context.partyId }
  const sees = seesPrices(caller.actor) // B-CP-023: the brand's Buyer, Finance, Admin (the partner price grain)
  // owr-s1-25 (the Owner's 2A): + a voice note's kept length, which the partner role reads since 202612012330_files_voice_partner_policies.
  // Session 5 N23 (the brand wall): a file a floor person sent in a chat with the brand has its plain name here, and everywhere that reads by this.
  for (const row of await plainFloorNames(client, await client.storedFile.findMany({ where: { id: { in: ids } }, select: { ...FILE_PARTNER, durationSeconds: true } }))) {
    if (row.status !== 'AVAILABLE' || !audienceSees(viewer, { ...row, visibility: row.visibility as FileAudience[] })) continue
    if (!can(caller.actor, FILES_READ, { companyId: row.companyId, partyId: row.partyId })) continue
    // B-CP-023: a priced file the reader may not open (a Designer, a Viewer) is shown locked — counted, never named (opening is 404).
    if (!mayOpenPriced(row, sees)) {
      seen.set(row.id, { id: row.id, kind: row.kind, originalName: '', contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, locked: PRICED_LOCK })
      continue
    }
    // owr-s1-25: a voice note's kept length, only on a file that passed every check above (the reader may already play it).
    const seconds = row.kind === 'AUDIO' && typeof row.durationSeconds === 'number' ? row.durationSeconds : null
    seen.set(row.id, { id: row.id, kind: row.kind, originalName: row.originalName, contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, ...(seconds !== null ? { seconds } : {}) })
  }
  return seen
}

/**
 * The messages of these ids the reader wrote in the portal (their posts' audit rows name them), read as the system. tw-s S.1: a page's
 * messages and the messages they quote, in one call.
 */
// owr-s1-1: exported for the chat list (platform/threads/chat/conversations: the last line's "you").
export async function minePosts(request: FastifyRequest, caller: PartnerCaller, rows: readonly { readonly id: string; readonly authorKind: string; readonly channel: string }[]): Promise<Set<string>> {
  const ids = rows.filter((row) => row.authorKind === 'PARTY' && row.channel === 'PORTAL').map((row) => row.id)
  if (ids.length === 0) return new Set()
  const audits = await systemCallerOf(request)(caller.context.tenantId).withClient((client) =>
    client.auditLog.findMany({ where: { recordType: 'Message', recordId: { in: ids }, action: POST_ACTION, actorId: caller.context.actorId }, select: { recordId: true } }),
  )
  return new Set(audits.map((row) => row.recordId))
}

// ---- owr-s1-c2 (finish audit CHAT row 2 + the walk's W3; prototype chat.js:47 sysLine, core.js:491, ui.js:97 msgFace) ---------------
/**
 * What the portal's feed may name, read ONCE per page in the tenant's scope after the partner's own read (as the faces): `whos` — the
 * people who made the page's quiet lines that THE face rule names for this reader (the reader, the customer's own people, an office
 * person given to the customer; a hidden face, a floor worker or the system: absent, the side's words); `lines` — the lines the quiet
 * lines name (words and pieces, never a price; this thread's sales order only); `roles` — a NAMED factory writer's role in words.
 */
interface PortalNamed {
  readonly whos: ReadonlyMap<string, { readonly name: string; readonly you: boolean }>
  readonly lines: ReadonlyMap<string, QuietLineWords>
  readonly roles: ReadonlyMap<string, { readonly en: string; readonly it: string }>
}
const NO_NAMED: PortalNamed = { whos: new Map(), lines: new Map(), roles: new Map() }

/** The faces the page's quiet lines may name (see PortalNamed). */
function namedWhos(book: FaceBook | null, actorIds: readonly string[]): Map<string, { name: string; you: boolean }> {
  return new Map(actorIds.flatMap((userId) => {
    const face = book?.of(userId)
    return face && !face.hidden && face.name ? [[userId, { name: face.name, you: face.you }] as const] : [] // the name only: never an id
  }))
}

/** A named factory writer's role by message (its face key `u:<id>` in this answer); a customer's person or "The factory": none. */
function namedRoles(book: FaceBook | null, keys: ReadonlyMap<string, string | null>): Map<string, { en: string; it: string }> {
  const out = new Map<string, { en: string; it: string }>()
  for (const [messageId, key] of keys) {
    // Session 5 N23: a floor person of the customer's chat with the floor reads with their role words ("Factory floor").
    const floor = key?.startsWith('floor:') ? (book?.floor?.(key) ?? null) : null
    if (floor?.role) out.set(messageId, { en: floor.role.en, it: floor.role.it })
    if (!key?.startsWith('u:')) continue
    const face = book?.of(key.slice(2))
    if (face && face.side === 'FACTORY' && !face.hidden && face.role) out.set(messageId, { en: face.role.en, it: face.role.it })
  }
  return out
}

/** The lines the page's quiet lines name, in the tenant's scope (the office's own reader); fails closed (no words) on any error. */
async function portalQuietLines(request: FastifyRequest, tenantId: string, ref: RecordRef, rows: readonly MessageRow[], locale: ReaderLocale): Promise<Map<string, QuietLineWords>> {
  if (ref.type !== 'SalesOrder' || !rows.some((row) => quietLineIdOf(row) !== null)) return new Map()
  try {
    return await systemCallerOf(request)(tenantId).withClient((db) => quietLineWordsOf(db, { recordType: ref.type, recordId: ref.id }, rows, locale))
  } catch {
    return new Map()
  }
}
// ---- end owr-s1-c2

/**
 * owr-s1-1 step 4 (THE face rule, S1-contract § 0): a message of ours names its writer only when they are given to this customer (an
 * open pool row: `shown`, read in the tenant's scope after the partner read); a system message, a nameless one and one of an office
 * person not given to the customer answer `name: null, hidden: true` (the web draws "The factory") — old messages too. The party's own
 * messages keep their writer's name. `shown` null: not read — every factory name stays hidden (fails closed).
 */
function messageViewOf(_caller: PartnerCaller, row: MessageRow, attachments: ReadonlyMap<string, AttachmentView>, mine: ReadonlySet<string>, links: MessageLinks = NO_LINKS, /* owb- po2.3 */ quiet: ReadonlyMap<string, number> = new Map(), /* owr-s1-1 */ shown: ReadonlySet<string> | null = null, /* owr-s1-2 */ whoms: ReadonlyMap<string, Face> | null = null, /* owr-s1-2 */ faceKeys: ReadonlyMap<string, string | null> | null = null, /* owr-s1-c2 */ portalNamed: PortalNamed = NO_NAMED): PartnerMessageView {
  const side = sideOf(row.direction)
  const linked = (id: string | null) => (id ? (links.linked.get(id) ?? null) : null) // B-TH-050
  const named = side !== 'COMPANY' || (shown?.has(row.id) ?? false) // owr-s1-1
  // owr-s1-2: a person added to / taken out of the chat is a face (THE face rule: "The factory" for one not given to the customer); the
  // person's id never reaches the portal as an argument.
  const event = feedEventOf(row, quiet)
  const whomId = quietWhomOf(row)
  const actorId = event ? quietActorOf(row) : null // owr-s1-c2
  const lineId = event ? quietLineIdOf(row) : null // owr-s1-c2
  return {
    id: row.id,
    side,
    event: event
      ? {
          ...event,
          args: portalQuietArgs(event.args, event.key),
          ...(PERSON_QUIET_KEYS.has(event.key) ? { whom: whomId ? (whoms?.get(whomId) ?? null) : null } : {}),
          // owr-s1-c2: who made the change, when THE face rule names them for this reader (else null: the side's words).
          who: actorId ? (portalNamed.whos.get(actorId) ?? null) : null,
          ...(LINE_QUIET_KEYS.has(event.key) ? { line: lineId ? (portalNamed.lines.get(lineId) ?? null) : null } : {}),
        }
      : null, // owb- po2.3
    channel: row.channel,
    author: { name: named ? row.authorName : null, mine: mine.has(row.id), hidden: !named },
    // owr-s1-2: the writer's Face key for this reader (THE face rule: `factory:<n>` for a factory person not given to the customer).
    authorFaceKey: faceKeys?.get(row.id) ?? null,
    authorRole: portalNamed.roles.get(row.id) ?? null, // owr-s1-c2 (walk W3): a named factory writer's role
    body: row.bodyText,
    bodyHtml: row.bodyHtml,
    attachments: row.attachmentFileIds.flatMap((fileId) => {
      const seen = attachments.get(fileId)
      return seen ? [seen] : []
    }),
    // ---- B-TH-050
    replyTo: linked(row.replyToMessageId),
    corrects: linked(row.correctsMessageId),
    correctedBy: links.correctedBy.get(row.id) ?? null,
    at: toUtcIso(row.at),
  }
}

const threadOf = (client: FactoryClient | CommandTx, ref: RecordRef): Promise<ThreadRow | null> =>
  client.thread.findFirst({ where: { recordType: ref.type, recordId: ref.id }, select: THREAD_PARTNER })

/** The composer's state for the person on this record. */
async function composerFor(client: FactoryClient, caller: PartnerCaller, scope: ScopedRecord, thread: ThreadRow | null, /** Why no file can come from outside now. */ closed: string | null, /** A sent order that is an order now: written there. */ now?: NowOrder) {
  const state = composerOf({ threadStatus: now ? 'CLOSED' : (thread?.status ?? null), mayComment: can(caller.actor, PORTAL_COMMENT, scope), preview: caller.session.preview })
  const replyByEmail = thread !== null && (await client.message.findFirst({ where: { threadId: thread.id, direction: 'OUTBOUND', channel: 'EMAIL' }, select: { id: true } })) !== null
  const locale = caller.session.person.locale
  const company = caller.session.company.name
  return {
    canPost: state.canPost,
    reason: state.reason,
    words: now && state.reason === 'CLOSED' ? partnerThreadWords('IS_ORDER', locale, company) : state.reason ? partnerThreadWords(state.reason, locale, company) : null,
    replyByEmail,
    hint: replyByEmail ? partnerThreadWords('REPLY_BY_EMAIL', locale, company) : null,
    uploads: uploadsFor(caller, scope, state, closed), // B-TH-085
  }
}

// ---- B-TH-085: whether the composer takes files now, and why not (the first reason that holds), in the person's language.
function uploadsFor(caller: PartnerCaller, scope: ScopedRecord, state: ReturnType<typeof composerOf>, closed: string | null): { open: boolean; words: string | null } {
  const locale = caller.session.person.locale
  if (!state.canPost) return { open: false, words: state.reason ? partnerThreadWords(state.reason, locale, caller.session.company.name) : null }
  if (!can(caller.actor, PORTAL_UPLOAD, scope)) return { open: false, words: portalUploadWords('NO_UPLOAD', locale) }
  return closed ? { open: false, words: closed } : { open: true, words: null }
}
// ---- end B-TH-085

/** GET /portal/threads/<type>/<id>: the record's thread as the partner sees it, one page of messages newest first. */
export async function readPartnerThread(request: FastifyRequest, ref: RecordRef, page: { readonly cursor?: string | undefined; readonly limit: number }) {
  const caller = partnerCallerOf(request)
  const cursor = cursorOf(page.cursor)
  const closed = await outsideUploadsWordsFor(request, caller.session.person.locale) // glitch hunt C8: in the person's language, as the other two reasons
  const read = await request.withClient(async (client) => {
    const { record, scope } = await openRecord(client, caller, ref, partnerReaderOf(request, caller))
    const thread = await threadOf(client, ref)
    const rows = thread
      ? await client.message.findMany({
          // owr-s1-2 (R18): what the person deleted for themselves is not on their page. Session 6 (N22): nor a quiet line about a file they may not open.
          where: { AND: [{ threadId: thread.id, audience: 'PARTNER' }, afterCursor(cursor, 'at') as Prisma.MessageWhereInput, notHiddenFor(caller.context.actorId), noTakenOutMail, await readableLinesOutside(request as CommandCaller, caller.context.tenantId, caller.actor, thread.id)] },
          orderBy: [{ at: 'desc' }, { id: 'desc' }],
          take: page.limit + 1,
          select: MESSAGE_PARTNER,
        })
      : []
    // owb- po2.3: quiet lines of one side and key inside 10 minutes are ONE line (grouped at read time).
    const grouped = groupQuietLines(rows.slice(0, page.limit))
    const shown = rows.slice(0, page.limit).filter((row) => !grouped.dropped.has(row.id))
    const partner = partnerReaderOf(request, caller)
    const talk = cursor === null ? await talkForPortal(client, caller.context.actorId, ref, async (other) => (await openRecord(client, caller, other, partner)).record) : {}
    return {
      grouped,
      record,
      thread,
      talk,
      rows,
      shown,
      attachments: await visibleAttachments(client, caller, shown.flatMap((row) => row.attachmentFileIds)),
      composer: await composerFor(client, caller, scope, thread, closed, talk.now),
      // B-TH-050: the shared messages these answer or correct, and their corrections (the partner's own scope: shared only).
      // tw-s S.1: their files through the partner's own file rules (no author id, no audience: shared only).
      links: thread ? await messageLinksOf(client, thread.id, shown, { sharedOnly: true, workerShown: false, visibleFiles: (fileIds) => visibleAttachments(client, caller, fileIds) }) : NO_LINKS,
      // B-TH-027: the person's own reading.
      reading: thread ? await readingOf(client, thread.id, { userId: caller.context.actorId, office: false }) : null,
      // owr-s1-2 (R18, D1 a): the page's messages deleted for everyone (its party's marks): blanked, never their words or files.
      gone: (await deletionsOf(client, { userId: null }, shown.map((row) => row.id))).erased,
      // owr-s1-3 s3.2: whom each shared message names (ChatMention rows of its own party's messages).
      named: await chatMentionIdsOf(client, shown.map((row) => row.id)),
    }
  })
  // ---- tw-s S.1: the messages the page quotes are told with it — one call each over the page and what it quotes.
  const quoted = [...(read.links.sources?.values() ?? [])]
  const mine = await minePosts(request, caller, [...read.shown, ...quoted])
  // fix-wall-1: a walled file is left out of its message's files (and so of what the page counts) — tw-s: and of every quote's count.
  const walled = await walledForOutside(request as CommandCaller, [...read.attachments.keys(), ...quoted.flatMap((source) => (source.files ?? []).map((file) => file.id))])
  for (const fileId of walled) read.attachments.delete(fileId)
  const last = read.rows.slice(0, page.limit).at(-1)
  const erased = await erasedForOutside(request as CommandCaller, caller.context.tenantId, [...read.shown, ...quoted]) // B-TH-079
  // The designer's wall: which of our messages the office sent for one of its designers (one tenant read; an order's conversation alone).
  // And who of them writes with the customer here, by the office's yes: said once, by first name.
  const { type: refType } = ref
  const { forDesigner, designers } =
    refType === 'SalesOrder' || refType === 'PortalOrderRequest'
      ? await systemCallerOf(request)(caller.context.tenantId).withClient(async (db) => ({
          forDesigner: await sentForDesigner(db, ref, read.shown.filter((row) => sideOf(row.direction) === 'COMPANY').map((row) => row.id)),
          designers: await writersOn(db, { type: refType, id: ref.id }, caller.context.partyId, serverClock.now()),
        }))
      : { forDesigner: new Set<string>(), designers: [] }
  // owr-s1-1 step 4: the face rule over the page's factory messages and the factory messages it quotes (one tenant read).
  const shownNames = await shownFactoryAuthorsFor(request as CommandCaller, caller.context.tenantId, caller.context.partyId, [...read.shown.filter((row) => sideOf(row.direction) === 'COMPANY').map((row) => row.id), ...quoted.filter((source) => source.authorKind !== 'PARTY').map((source) => source.id)])
  // owr-s1-2: ONE face book of the answer, in the tenant's scope after the read — the writers' keys (the quotes' too) and the people the
  // page's quiet lines added or took out (THE face rule).
  const whomIds = [...new Set(read.shown.flatMap((row) => quietWhomOf(row) ?? []))]
  const actorIds = [...new Set(read.shown.flatMap((row) => quietActorOf(row) ?? []))] // owr-s1-c2: who made each quiet line
  const faced = await authorFacesFor(request as CommandCaller, caller.context.tenantId, portalFaceReaderOf(caller), [
    ...read.shown.map((row) => ({ id: row.id, authorKind: row.authorKind, authorName: row.authorName, channel: row.channel, quiet: row.eventKey !== null })),
    ...quoted.map((source) => ({ id: source.id, authorKind: source.authorKind, authorName: source.authorName, channel: source.channel })),
  ], [...new Set([...whomIds, ...actorIds])])
  const whoms = new Map(whomIds.flatMap((userId) => {
    const face = faced.book?.of(userId)
    return face ? [[userId, face] as const] : []
  }))
  const links = finishedLinks(read.links, { erased, mine, walled, shown: shownNames })
  // owr-s1-c2: who made each quiet line, the lines they name, the named factory writers' roles (one tenant read for the lines).
  const named: PortalNamed = { whos: namedWhos(faced.book, actorIds), lines: await portalQuietLines(request, caller.context.tenantId, ref, read.shown, caller.session.person.locale.toLowerCase().startsWith('it') ? 'it' : 'en'), roles: namedRoles(faced.book, faced.keys) }
  // ---- end tw-s S.1
  // Two ticks: somebody of the office opened the chat after a message of theirs (read in the tenant's scope; answered as a yes, never who).
  const theirs = read.shown.filter((row) => sideOf(row.direction) === 'PARTNER' && !read.gone.has(row.id) && !erased.has(row.id))
  const opened = read.thread && theirs.length > 0 ? await partnerReaderOf(request, caller).inTenant((db) => openedByFactory(db, read.thread!.id)) : () => false
  const seen = new Set(theirs.filter(opened).map((row) => row.id))
  const mentionFaces = read.named.size === 0 ? new Map() : await portalMentionFacesOf(chatReaderOf(request), read.named) // owr-s1-3 s3.2
  // Session 5 N23: a floor paper the office has not let out yet — one neutral word on its message, nothing of the file (a message deleted
  // for everyone or erased says nothing).
  const fileWaits =
    ref.type === 'ChatGroup'
      ? await messagesWithWaitingPaper((work) => partnerReaderOf(request, caller).inTenant(work), read.shown.filter((row) => !read.gone.has(row.id) && !erased.has(row.id)), read.attachments)
      : new Set<string>()
  // A mail of theirs that somebody of the office put in: said as it is, without a name.
  const handed = await putInByHand((work) => partnerReaderOf(request, caller).inTenant(work), read.shown.filter((row) => !erased.has(row.id)))
  // Session 5 N24 (screens): "Update" · "Question" on a floor person's post (never on a message deleted for everyone or erased).
  const floorKinds = ref.type === 'ChatGroup' ? await floorKindsOf((work) => partnerReaderOf(request, caller).inTenant(work), read.shown.filter((row) => !read.gone.has(row.id) && !erased.has(row.id))) : new Map()
  // What people said under them with one tap: the person's colleagues by name, the factory's people only counted.
  const oks = await partnerReaderOf(request, caller).inTenant((db) => oksOf(db, read.shown.filter((row) => !read.gone.has(row.id) && !erased.has(row.id)).map((row) => row.id), { id: caller.context.actorId, names: { partyId: caller.context.partyId } }))
  // The person's own messages in their ten seconds (theirs alone; an office preview reads none).
  const waiting = cursor === null && !caller.session.preview ? await partnerReaderOf(request, caller).inTenant((db) => portalWaitingOf(db, caller, ref)) : []
  return {
    ...(waiting.length > 0 ? { waiting } : {}),
    record: recordViewOf(ref.type, read.record),
    thread: read.thread ? { id: read.thread.id, status: read.thread.status } : null,
    // owr-s1-3's @ faces first, then owr-s1-2's blank of a deleted message (its @ too) and the quoted writers' Face keys.
    messages: read.shown.map((row) => withOks(quotesKeyed(maskedMessage({ ...fromDesignerView(messageViewOf(caller, row, read.attachments, mine, links, read.grouped.counts, shownNames, whoms, faced.keys, named), forDesigner.has(row.id)), ...(erased.has(row.id) ? { erased: true } : {}), ...(mentionFaces.has(row.id) ? { mentions: mentionFaces.get(row.id) } : {}), ...(fileWaits.has(row.id) ? { fileWaits: true as const } : {}), ...(floorKinds.has(row.id) ? { floorKind: floorKinds.get(row.id) } : {}), ...(seen.has(row.id) ? { seen: true as const } : {}), ...(handed.has(row.id) ? { byHand: true as const } : {}) }, read.gone.get(row.id), null), faced.keys), oks)),
    nextCursor: read.rows.length > page.limit && last ? encodeCursor(last) : null,
    composer: read.composer,
    reading: read.reading,
    ...(designers.length > 0 ? { designers } : {}),
    ...read.talk,
  }
}

/** The designer's wall: "from our designer" beside who sent it. */
const fromDesignerView = <T extends { readonly author: object }>(view: T, from: boolean): T => (from ? { ...view, author: { ...view.author, fromDesigner: true } } : view)

// ---- B-TH-027: POST /portal/threads/<type>/<id>/read — the record as the partner may open it, then the person's own mark.
export async function markPartnerThreadRead(request: FastifyRequest, ref: RecordRef, body: { readonly messageId?: string | undefined }, idempotencyKey?: string) {
  const caller = partnerCallerOf(request)
  await request.withClient((client) => openRecord(client, caller, ref, partnerReaderOf(request, caller)))
  return markThreadRead(request as CommandCaller, ref, body, idempotencyKey, { preview: caller.session.preview })
}
// ---- end B-TH-027

/** GET /portal/threads: the party's conversations by their newest shared message (ours only with from=company). */
export async function listPartnerThreads(request: FastifyRequest, query: { readonly from: 'any' | 'company'; readonly limit: number }) {
  const caller = partnerCallerOf(request)
  return request.withClient(async (client) => {
    const kinds = await kindsOfSession(client, caller)
    // The party's newest shared messages (ids and times only), the newest of each thread, then those messages whole.
    // owb- po2.3: a quiet line is no conversation's last message (it never bumps a thread in the list).
    const newest = await client.message.findMany({
      // owr-s1-2 (R18): what the person deleted for themselves is never a conversation's last message.
      where: { audience: 'PARTNER', eventKey: null, ...(query.from === 'company' ? { direction: 'OUTBOUND' as const } : {}), ...notHiddenFor(caller.context.actorId), ...noTakenOutMail },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: PARTNER_THREADS_SCAN,
      select: { id: true, threadId: true },
    })
    const newestIds = new Map<string, string>()
    for (const row of newest) if (!newestIds.has(row.threadId)) newestIds.set(row.threadId, row.id)
    const lastOf = new Map((await client.message.findMany({ where: { id: { in: [...newestIds.values()] } }, select: MESSAGE_PARTNER })).map((row) => [row.threadId, row]))
    const threads = await client.thread.findMany({ where: { id: { in: [...lastOf.keys()] } }, select: THREAD_PARTNER })
    // Each thread's record through its partner view: a record the person may not open is left out, unannounced.
    const records = new Map<string, PartnerRecord>()
    for (const type of new Set(threads.map((thread) => thread.recordType))) {
      const view = partnerViewOf(type)
      if (!view || !viewFits(view, kinds)) continue
      for (const record of await view.read(client, threads.filter((thread) => thread.recordType === type).map((thread) => thread.recordId), partnerReaderOf(request, caller))) {
        const scope = { companyId: record.companyId, partyId: caller.context.partyId }
        if (can(caller.actor, THREADS_READ, scope) && portalReadsThread(caller.actor, type, scope)) records.set(`${type}:${record.id}`, record) // session 6 (N22)
      }
    }
    // owr-s1-2 (R18, D1 a): the last messages deleted for everyone (blanked in the list).
    const gone = (await deletionsOf(client, { userId: null }, [...lastOf.values()].map((row) => row.id))).erased
    const conversations = threads
      .flatMap((thread) => {
        const record = records.get(`${thread.recordType}:${thread.recordId}`)
        const last = lastOf.get(thread.id)
        return record && last ? [{ thread, record, last }] : []
      })
      .sort((a, b) => b.last.at.getTime() - a.last.at.getTime() || b.last.id.localeCompare(a.last.id))
      .slice(0, query.limit)
    return { conversations, kinds, gone }
  }).then(async ({ conversations, gone }) => {
    // ---- B-TH-027: each conversation's messages new to the person (one grouped read).
    const counts = conversations.length === 0 ? new Map<string, number>() : new Map((await unreadCounts(request as CommandCaller, conversations.map(({ thread }) => ({ type: thread.recordType, id: thread.recordId })))).counts.map((count) => [`${count.recordType}:${count.recordId}`, count.newCount]))
    // ---- end B-TH-027
    // fix-wall-1: the last message's count leaves out a file whose content is another customer's.
    const walled = await walledForOutside(request as CommandCaller, conversations.flatMap(({ last }) => last.attachmentFileIds))
    // owr-s1-1 step 4: the face rule — a message of ours names its writer only when given to this customer (else "The factory").
    const shownNames = await shownFactoryAuthorsFor(request as CommandCaller, caller.context.tenantId, caller.context.partyId, conversations.filter(({ last }) => sideOf(last.direction) === 'COMPANY').map(({ last }) => last.id))
    return {
      conversations: conversations.map(({ thread, record, last }) => {
        const side = sideOf(last.direction)
        const named = side !== 'COMPANY' || shownNames.has(last.id) // owr-s1-1
        return {
          record: recordViewOf(thread.recordType, record),
          thread: { id: thread.id, status: thread.status },
          last: {
            id: last.id,
            side,
            channel: last.channel,
            authorName: named ? last.authorName : null,
            authorHidden: !named, // owr-s1-1
            // owr-s1-2 (R18): deleted for everyone — no words, no files.
            ...(gone.has(last.id) ? { deleted: true } : {}),
            excerpt: gone.has(last.id) ? '' : excerptOf(last.bodyText),
            attachmentCount: gone.has(last.id) ? 0 : last.attachmentFileIds.filter((fileId) => !walled.has(fileId)).length, // fix-wall-1
            at: toUtcIso(last.at),
          },
          newCount: counts.get(`${thread.recordType}:${thread.recordId}`) ?? 0,
        }
      }),
    }
  })
}

/** What is wrong with the files a portal post attaches: files of the record, shared with the party, available, readable. */
async function attachmentProblems(tx: CommandTx, caller: PartnerCaller, thread: ThreadRow, fileIds: readonly string[], /* fix-wall-1 */ walled: ReadonlySet<string> = new Set()): Promise<Issue[]> {
  if (fileIds.length === 0) return []
  const rows = new Map((await tx.storedFile.findMany({ where: { id: { in: [...fileIds] } }, select: FILE_PARTNER })).map((row) => [row.id, row]))
  const viewer = { audience: 'partner' as const, partyId: caller.context.partyId }
  const sees = seesPrices(caller.actor) // B-CP-023
  const problems: Issue[] = []
  fileIds.forEach((fileId, index) => {
    const path = `body/attachments/${index}`
    const row = rows.get(fileId)
    // B-CP-023: a priced file the writer may not open goes with no message (as a wrong id).
    if (!row || walled.has(fileId) /* fix-wall-1: as a wrong id */ || !mayOpenPriced(row, sees) /* B-CP-023 */ || !audienceSees(viewer, { ...row, visibility: row.visibility as FileAudience[] }) || !can(caller.actor, FILES_READ, { companyId: row.companyId, partyId: row.partyId })) {
      problems.push({ path, ...inWords('File not found.', 'Il file non si trova.') })
    } else if (row.recordType !== thread.recordType || row.recordId !== thread.recordId) problems.push({ path, ...inWords('Only a file of this record can be attached.', 'Si può allegare solo un file di questa pagina.') })
    else if (row.status !== 'AVAILABLE') problems.push({ path, ...inWords(`This file is ${row.status}; only an available file can be attached.`, 'Questo file non è ancora pronto: si allega solo un file pronto.') })
  })
  return problems
}

/** A CLOSED thread refuses a portal post, in the person's language. */
function closedRefusal(caller: PartnerCaller): DomainError {
  const words = partnerThreadWords('CLOSED', caller.session.person.locale, caller.session.company.name)
  return new DomainError('invalid_state', words, [{ path: 'thread/CLOSED', message: words }])
}

// ---- pt-s S.2 (S.6, the portal reply link; walls: the office note, the held mail, the brand) ----------------------------------------
/** Where the refusal of a reply is told: ONE neutral issue for every case (the web reads it, never which case it was). */
const REPLY_REFUSED_ISSUE = 'refusal/REPLY_REFUSED'

/**
 * A portal post answers only a shared message of this record's conversation that the person reads: a message that is not there for
 * them, an office note, a mail held or taken back, another record's or another customer's — all refused alike (409), in the person's
 * language, and nothing is written.
 */
function replyRefusal(caller: PartnerCaller): DomainError {
  const words = partnerThreadWords('REPLY_REFUSED', caller.session.person.locale, caller.session.company.name)
  return new DomainError('conflict', words, [{ path: REPLY_REFUSED_ISSUE, message: words }])
}
// ---- end pt-s S.2

// ---- pt-s S.4: the quote of what a portal post answers, as the portal read quotes it ----------------------------------------------
/**
 * The shared message a portal post answers, quoted as readPartnerThread quotes it: read in the person's own scope (shared only: no
 * author id, no audience, a floor writer never named; its files by the partner's own file rules), then finished as the read finishes
 * it — `mine` for the reader's own post, erased after a privacy request, a walled file never counted. Read after the post's command,
 * as the read reads its quotes after its own read: a repeated request (its Idempotency-Key) answers with the same quote, and the
 * stored answer stays plain JSON. Null: not there for this reader.
 */
async function quoteOfPost(request: FastifyRequest, caller: PartnerCaller, threadId: string, message: { readonly id: string; readonly replyToMessageId: string }): Promise<LinkedMessage | null> {
  const read = await request.withClient((client) => messageLinksOf(client, threadId, [message], { sharedOnly: true, workerShown: false, visibleFiles: (fileIds) => visibleAttachments(client, caller, fileIds) }))
  const quoted = [...(read.sources?.values() ?? [])]
  if (quoted.length === 0) return null
  const mine = await minePosts(request, caller, quoted)
  const walled = await walledForOutside(request as CommandCaller, quoted.flatMap((source) => (source.files ?? []).map((file) => file.id)))
  const erased = await erasedForOutside(request as CommandCaller, caller.context.tenantId, quoted)
  // owr-s1-1 step 4: the face rule on the quote too.
  const shown = await shownFactoryAuthorsFor(request as CommandCaller, caller.context.tenantId, caller.context.partyId, quoted.filter((source) => source.authorKind !== 'PARTY').map((source) => source.id))
  const quote = finishedLinks(read, { erased, mine, walled, shown }).linked.get(message.replyToMessageId) ?? null
  if (!quote) return null
  // owr-s1-2: the quoted writer's Face key, as the read gives it.
  const faced = await authorFacesFor(request as CommandCaller, caller.context.tenantId, portalFaceReaderOf(caller), quoted.map((source) => ({ id: source.id, authorKind: source.authorKind, authorName: source.authorName, channel: source.channel })), [])
  return { ...quote, authorFaceKey: faced.keys.get(quote.id) ?? null }
}
// ---- end pt-s S.4

export interface PartnerPostInput {
  readonly body: string
  readonly attachments?: readonly string[] | undefined
  /** B-CP-079: also ask the customer's factory designer (one ask per message; ./designer-ask.ts). */
  readonly askFactoryDesigner?: boolean | undefined
  /** pt-s S.1: the shared message of this record's conversation the post answers (never a correction: the portal does not correct). */
  readonly replyToMessageId?: string | undefined
  /** owr-s1-3 s3.2: the people of the chat the post names (each `mentionable` in the chat's people read, else 400 MENTION_NOT_IN_CHAT). */
  readonly mentions?: readonly string[] | undefined
}

/** POST /portal/threads/<type>/<id>/messages: the person's post into the record's thread (COL-060). */
// ---- B-TH-010: the customer's request words as the first message of the request's thread --------------------------------
/**
 * How a post is allowed: a portal person who may comment (portal.comment, the default), or — B-TH-010 — the person who just
 * sent the request from the portal (modules/sales/portal-requests: portal.orderRequests.manage, checked by its route): their
 * own words become the request's first message, the same INBOUND PORTAL post by their name.
 */
export interface PartnerPostOptions {
  readonly firstOfRequest?: boolean
  /** The post waits its ten seconds: checked as every post, then handed to this instead of being written (../chat/waiting.ts). */
  readonly wait?: (ready: { readonly caller: PartnerCaller; readonly thread: ThreadRow; readonly draft: { readonly bodyText: string; readonly attachments: readonly string[] }; readonly designerAsk: DesignerAskAnswer | null }) => Promise<unknown>
  /** B-TH-085: the person who sends requests attaches the files they uploaded to their own open request (portal.orderRequests.manage, checked by its route). */
  readonly requester?: boolean
}
// ---- end B-TH-010

/** The same post, not posted yet: checked now, in the person's scope, then `write` keeps it until its time (../chat/waiting.ts). */
export const partnerPostWaits = <T>(request: FastifyRequest, ref: RecordRef, input: PartnerPostInput, write: NonNullable<PartnerPostOptions['wait']> & ((...ready: Parameters<NonNullable<PartnerPostOptions['wait']>>) => Promise<T>)): Promise<T> => postPartnerMessage(request, ref, input, undefined, { wait: write }) as unknown as Promise<T>

export async function postPartnerMessage(request: FastifyRequest, asked: RecordRef, given: PartnerPostInput, idempotencyKey?: string, options: PartnerPostOptions = {}) {
  const caller = partnerCallerOf(request)
  // A sent order that became an order meanwhile: what is written about it goes into the order's conversation (../records.ts writePlaceOf).
  const order = await request.withClient((client) => orderMadeOf(client, asked))
  const ref: RecordRef = order ?? asked
  const input: PartnerPostInput = order ? { ...given, replyToMessageId: undefined } : given
  const draft = { bodyText: cleanBody(input.body), attachments: uniqueIds(input.attachments) }
  const problems = postProblems(draft)
  if (problems.length > 0) throw new ValidationError('The message is not valid.', problems, 'Il messaggio così non si può mandare.')
  const replyToMessageId = input.replyToMessageId ?? null // pt-s S.2: the message it answers (null: none)

  const opened = await request.withClient(async (client) => {
    const { scope } = await openRecord(client, caller, ref, partnerReaderOf(request, caller)) // owr-s1-l48: a deleted group is not found
    if (caller.session.preview) throw new ForbiddenError(partnerThreadWords('PREVIEW', caller.session.person.locale, caller.session.company.name))
    if (!options.firstOfRequest && !options.requester && !can(caller.actor, PORTAL_COMMENT, scope)) throw new ForbiddenError(partnerThreadWords('NO_COMMENT', caller.session.person.locale, caller.session.company.name))
    return threadOf(client, ref)
  })
  // ---- pt-s S.2 (A9): no conversation yet, so nothing to answer — refused BEFORE the thread is made, so a refused reply writes nothing.
  if (replyToMessageId !== null && opened === null) throw replyRefusal(caller)
  // ---- B-CP-079: the ask is checked BEFORE anything is posted (409 in words: nothing is written, the box keeps the text).
  const askPlan = input.askFactoryDesigner === true ? await planDesignerAsk(request, caller, ref) : null
  // ---- end B-CP-079
  // ---- owr-s1-3 s3.2: whom it names — checked BEFORE anything is made or posted (400 MENTION_NOT_IN_CHAT: nothing is written).
  const mentions = await chatMentionProblems(request, ref, input.mentions)
  // ---- end owr-s1-3
  let thread = opened
  if (!thread) thread = await openThreadFor(request, caller, ref)
  if (thread.status === 'CLOSED') throw closedRefusal(caller)
  // ---- session 5 N23: floor people read a chat the office opened with the floor — words that look like a price are refused there, in
  // words (409 refusal/BRIDGE_PRICE: nothing is written, the box keeps the text). Whether it is one: read in the person's tenant scope
  // after the partner read above (the partner role has no grant on the bridge tables).
  if (ref.type === 'ChatGroup' && floorPriceRefusal(draft.bodyText) !== null && (await partnerReaderOf(request, caller).inTenant((db) => isFloorBridge(db, ref.id)))) {
    throw chatRefusal('BRIDGE_PRICE', { door: 'PORTAL', locale: caller.session.person.locale })
  }
  // ---- end session 5
  // owr-s1-3 s3.2: who of the named gets the row and the bell, by each office person's own walls (read in the tenant's scope: the partner
  // reads no roles); an order's chat: the order wall decides.
  const plan = await mentionPlanFor(request, ref, mentions, serverClock.now())

  const known = thread
  // fix-wall-1: read before the post's own transaction (as the tenant's system).
  const walled = await walledForOutside(request as CommandCaller, draft.attachments)
  // The ten seconds before the factory reads it (chat/waiting.ts): the post's own checks now, in the person's scope; then it waits, and is posted later.
  if (options.wait) {
    await request.withClient(async (client) => {
      const issues = await attachmentProblems(client, caller, known, draft.attachments, walled)
      if (issues.length > 0) throw new ValidationError('The message is not valid.', issues, 'Il messaggio così non si può mandare.')
      if (replyToMessageId !== null && !(await client.message.findFirst({ where: { id: replyToMessageId, threadId: known.id, audience: 'PARTNER' }, select: { id: true } }))) throw replyRefusal(caller)
    })
    return options.wait({ caller, thread: known, draft, designerAsk: askPlan?.capped ? cappedAnswer(caller) : null }) as never
  }
  const { result } = await command(
    request as CommandCaller,
    // pt-s S.2: the message it answers is part of the request (a repeated key with another one is refused); absent, the input is as before.
    { name: POST_ACTION, idempotencyKey, input: { recordType: ref.type, recordId: ref.id, ...draft, ...(replyToMessageId === null ? {} : { replyToMessageId }), /* owr-s1-3 */ ...(mentions.length === 0 ? {} : { mentions }) } },
    async (tools) => {
      // The thread as it is now, as the partner reads it (closed meanwhile? still the party's?).
      const current = await threadOf(tools.tx, ref)
      if (!current || current.id !== known.id || current.partyId !== caller.context.partyId) throw new NotFoundError('Record not found.', 'Non si trova.')
      if (current.status === 'CLOSED') throw closedRefusal(caller)
      // ---- pt-s S.2: what it answers, read AS THE PERSON and only its id. Row-level security keeps out an office note, a mail held or
      // taken back and another customer's message; the thread keeps out another record's. THE TRAP: never `messageLinkProblems` here —
      // it reads Message.forFloor, which the partner role has no grant on, so every portal reply would fail at the database.
      if (replyToMessageId !== null) {
        const target = await tools.tx.message.findFirst({ where: { id: replyToMessageId, threadId: current.id, audience: 'PARTNER' }, select: { id: true } })
        if (!target) throw replyRefusal(caller)
      }
      // ---- end pt-s S.2
      const issues = await attachmentProblems(tools.tx, caller, current, draft.attachments, walled)
      if (issues.length > 0) throw new ValidationError('The message is not valid.', issues, 'Il messaggio così non si può mandare.')
      const id = newId()
      const row = await tools.tx.message.create({
        data: {
          id,
          threadId: current.id,
          partyId: caller.context.partyId,
          direction: 'INBOUND',
          audience: 'PARTNER',
          channel: 'PORTAL',
          authorKind: 'PARTY',
          authorName: caller.session.person.displayName,
          bodyText: draft.bodyText,
          bodyHtml: null,
          attachmentFileIds: [...draft.attachments],
          emailMessageId: null,
          at: tools.now,
          createdAt: tools.now,
          // pt-s S.3: the shared message it answers (checked above; the database's composer guard reads it as the person again).
          ...(replyToMessageId === null ? {} : { replyToMessageId }),
        },
        select: MESSAGE_PARTNER,
      })
      tools.audit({
        recordType: 'Message',
        recordId: id,
        companyId: current.companyId,
        siteId: current.siteId,
        // pt-s S.3: + the message it answers, when it answers one.
        after: { threadId: current.id, recordType: current.recordType, recordId: current.recordId, direction: 'INBOUND', audience: 'PARTNER', channel: 'PORTAL', attachments: [...draft.attachments], ...(replyToMessageId === null ? {} : { replyToMessageId }) },
      })
      tools.emit(
        eventFor(messagePosted, {
          subject: current.recordId,
          companyId: current.companyId,
          siteId: current.siteId,
          // B-SA-002: the thread row's own party (a partner writes only on a shareable record of its party: checked above).
          payload: { threadId: current.id, messageId: id, recordType: current.recordType, recordId: current.recordId, direction: 'INBOUND', audience: 'PARTNER', partyId: current.partyId },
        }),
      )
      // ---- owr-s1-3 s3.2: one ChatMention per named person (the guard: only in its own party's posts), the bell for the office people.
      // The event names the poster (a portal person, never stored on the message): the bell reads "<person> mentioned you".
      await writeChatMentions(tools, { id, threadId: current.id, partyId: caller.context.partyId, recordType: current.recordType, recordId: current.recordId, companyId: current.companyId, siteId: current.siteId, authorId: caller.context.actorId }, plan)
      // ---- end owr-s1-3
      // ---- B-TH-027: the person's own post is read by them (their mark moves to it; a preview writes none). pg-s1 S1.4: through the one
      // helper of every portal write path.
      await readOwnMessage(tools, current, { userId: caller.context.actorId, preview: caller.session.preview }, { id, at: tools.now })
      // ---- end B-TH-027
      if (!caller.session.preview) await clearDraftInCommand(tools, caller.context.actorId, ref) // B-TH-092
      const attachments = await visibleAttachments(tools.tx, caller, row.attachmentFileIds)
      // owr-s1-2: the writer's own post: its own Face key.
      return { thread: { id: current.id, status: current.status as ThreadStatus }, message: messageViewOf(caller, row, attachments, new Set([id]), NO_LINKS, new Map(), null, null, new Map([[id, `u:${caller.context.actorId}`]])) }
    },
  )
  await touchThread(request, caller, result.thread.id, new Date(result.message.at))
  // ---- pt-s S.4: the answer quotes what the post answers, as the read does (a repeated request reads it again: the same quote).
  const quoted: PartnerMessageView = replyToMessageId === null ? result.message : { ...result.message, replyTo: await quoteOfPost(request, caller, result.thread.id, { id: result.message.id, replyToMessageId }) }
  // ---- owr-s1-3 s3.2: the answer names whom it named, as the portal's faces of that chat (a hidden face never carries an id).
  const message: PartnerMessageView = plan.written.length === 0 ? quoted : { ...quoted, mentions: (await portalMentionFacesOf(chatReaderOf(request), new Map([[quoted.id, plan.written]]))).get(quoted.id) ?? [] }
  // ---- B-CP-079: the note that asks the factory designer (over the day's cap: posted without it, and the answer says so).
  const designerAsk: DesignerAskAnswer | null = askPlan === null ? null : askPlan.capped ? cappedAnswer(caller) : await askDesignerAfterPost(request, caller, ref, result, askPlan, idempotencyKey)
  return { ...result, message, designerAsk }
  // ---- end B-CP-079
}

/** The record's thread made in the tenant's system scope (the partner role cannot insert one), for this party only. */
async function openThreadFor(request: FastifyRequest, caller: PartnerCaller, ref: RecordRef): Promise<ThreadRow> {
  const { result } = await command(
    systemCallerOf(request)(caller.context.tenantId),
    { name: 'portal.openThread', input: { recordType: ref.type, recordId: ref.id, partyId: caller.context.partyId, personId: caller.context.actorId } },
    async (tools) => {
      const { thread, created } = await ensureThread(tools, ref, caller.context.actorId)
      // A thread of another party (or of none) never takes this party's post.
      if (thread.partyId !== caller.context.partyId) throw new NotFoundError('Record not found.', 'Non si trova.')
      if (!created) tools.audit({ recordType: 'Thread', recordId: thread.id, companyId: thread.companyId, siteId: thread.siteId, after: { recordType: ref.type, recordId: ref.id, openedFor: caller.context.actorId, created: false } })
      return { id: thread.id }
    },
  )
  const thread = await request.withClient((client) => client.thread.findUnique({ where: { id: result.id }, select: THREAD_PARTNER }))
  if (!thread) throw new NotFoundError('Record not found.', 'Non si trova.')
  return thread
}

/**
 * The thread's last activity moves to the post (only later: the thread guard), in the tenant's system scope: the partner
 * role cannot update a Thread. Bookkeeping right after the post's command (its audit row is the post's), like the office's
 * writeMessage does inside its own.
 */
async function touchThread(request: FastifyRequest, caller: PartnerCaller, threadId: string, at: Date): Promise<void> {
  await systemCallerOf(request)(caller.context.tenantId).withClient(async (client) => {
    await client.thread.updateMany({ where: { id: threadId, OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: at } }] }, data: { lastMessageAt: at } })
    await reopenOnSharedMessage(client, threadId) // B-TH-093
  })
}

// ---- B-TH-085 (threads plan TH-7, the rest of G1; T6-F01…F08, P-CUS-NEW.files, X-P-CUS-REQ.thread; walls W25 and W37) ------------
/**
 * The customer attaches a file to a record of its own from the portal: the thread composer of any record its portal opens
 * (POST /portal/threads/<type>/<id>/files, then …/files/<fileId>/complete), and — through modules/sales/portal-requests — its own
 * request right after Send. The checks, in order:
 *   1. outside uploads are open here (staging and production: only with the virus scanner, B-W2b-160 GATE-SPEND; a 503 in words);
 *   2. the record is one the partner may open (its partner view, threads.read over it): another party's record is not found (W25);
 *   3. not an office preview; the person may write here (portal.comment — or, `requester`, the request's sender) and holds the upload
 *      capability (portal.upload); the conversation is not closed (refused in the person's words);
 *   4. at most PORTAL_FILES_PER_RECORD of the party's own uploads on the record.
 * Then the files module is called as the tenant's system with files.upload and files.manage over the record's company and the
 * party only (the partner role writes no file): the file goes on the record, shared with the party (OFFICE, PARTNER), its kind
 * from its type (factory-domain threads/partner/uploads: a picture a PHOTO, a ZIP a DOCUMENT, else an ATTACHMENT; the files module
 * refuses a page type or a design file as a photo in words), filed MEASUREMENTS when ticked. With the scanner a file stays
 * QUARANTINED until its scan says CLEAN: nobody outside the office sees it before (the files' own rule). The completion records,
 * in the person's own scope, who of the party sent it.
 */
export interface PartnerFileBody {
  readonly originalName: string
  readonly contentType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly measurementSheet?: boolean | undefined
  /** owr-s1-3 s3.3: a voice message's announced length (required for a sound, at most 120 s); checked, and kept on the file (owr-s1-23). */
  readonly durationSeconds?: number | undefined
}

export interface PartnerFileOptions {
  /** The request's sender adds files to its own request (portal.orderRequests.manage, checked by modules/sales/portal-requests). */
  readonly requester?: boolean
}

/** The tenant's system holding files.upload and files.manage over the record's company and the party only. */
// B-CP-072: also the draft order's files (modules/sales/portal-ordering/draft-files.ts), with files.delete for the customer's removal.
export function partnerUploader(request: FastifyRequest, tenantId: string, companyId: string | null, partyId: string, more: readonly Permission[] = []): CommandCaller {
  const view = Object.create(request) as FastifyRequest
  const grant: Grant = { permissions: [FILES_UPLOAD, FILES_MANAGE, ...more], companies: companyId ? [companyId] : 'all', sites: 'all', parties: [partyId] }
  const context: SystemContext = Object.freeze({ audience: 'system', tenantId, actorId: SYSTEM_ACTOR_ID, requestId: String(request.id), grants: [grant] })
  view.factoryContext = context
  return view as CommandCaller
}

/** The record as the partner may upload onto it now (steps 2 and 3 above), or the refusal. */
async function uploadPlace(request: FastifyRequest, caller: PartnerCaller, ref: RecordRef, options: PartnerFileOptions): Promise<{ readonly companyId: string | null; readonly partyId: string }> {
  const locale = caller.session.person.locale
  const company = caller.session.company.name
  return request.withClient(async (client) => {
    // B-TH-081 (found while giving the repair its portal thread): the person the partner view reads for, as every other caller of
    // openRecord passes it since B-TH-069 (a project opens to its members only).
    const { record, scope } = await openRecord(client, caller, ref, partnerReaderOf(request, caller)) // owr-s1-l48: a deleted group is not found
    if (caller.session.preview) throw new ForbiddenError(partnerThreadWords('PREVIEW', locale, company))
    if (!options.requester && !can(caller.actor, PORTAL_COMMENT, scope)) throw new ForbiddenError(partnerThreadWords('NO_COMMENT', locale, company))
    if (!can(caller.actor, PORTAL_UPLOAD, scope)) {
      const words = portalUploadWords('NO_UPLOAD', locale)
      throw new DomainError('forbidden', words, [{ path: 'refusal/NO_UPLOAD', message: words }])
    }
    const thread = await threadOf(client, ref)
    if (thread?.status === 'CLOSED') throw closedRefusal(caller)
    return { companyId: record.companyId, partyId: caller.context.partyId }
  })
}

const fileViewOf = (file: { readonly id: string; readonly originalName: string; readonly kind: string; readonly sizeBytes: number; readonly status: string; readonly category?: string | null }) => ({
  id: file.id,
  originalName: file.originalName,
  kind: file.kind,
  sizeBytes: file.sizeBytes,
  status: file.status,
  measurementSheet: isMeasurementSheet(file),
})

/** POST /portal/threads/<type>/<id>/files (and a request's own, `requester`): the file announced, and where to PUT its bytes. */
export async function announcePartnerFile(files: FilesRuntime, request: FastifyRequest, ref: RecordRef, body: PartnerFileBody, idempotencyKey?: string, options: PartnerFileOptions = {}) {
  await assertOutsideUploadsOpen(request)
  const caller = partnerCallerOf(request)
  const place = await uploadPlace(request, caller, ref, options)
  const tenantId = caller.context.tenantId
  const uploader = partnerUploader(request, tenantId, place.companyId, place.partyId)
  // ---- owr-s1-3 s3.3: a sound from the composer is a VOICE message (AUDIO): its length announced (≤ 120 s; kept on the file right after
  // the announce, owr-s1-23; the portal's own read answers it since owr-s1-25) and its own
  // cap (PORTAL_VOICE_PER_RECORD), counted apart from the 50 files — a voice never fills the files' room, nor a file the voices'.
  const contentType = normaliseContentType(body.contentType)
  const asSent = portalFileKindOf(contentType, { voice: true })
  // A photo of a record whose photos are its module's own evidence (a claim's: files/owned.ts) goes with the conversation as any other file.
  const kind = ownerOf(ref.type, asSent) ? 'ATTACHMENT' : asSent
  if (kind === 'AUDIO' && !voiceLengthFits(body.durationSeconds)) throw voiceTooLong('portal', caller.session.person.locale)
  // The party's own uploads on the record (made by the system for the portal: no office person made them), voice and the rest apart.
  const held = await uploader.withClient((client) => client.storedFile.count({ where: { recordType: ref.type, recordId: ref.id, partyId: place.partyId, createdById: null, status: LIVE_FILE_STATUS /* s3-files: a removed file frees its room (put back never counts again) */, kind: kind === 'AUDIO' ? 'AUDIO' : { not: 'AUDIO' } } }))
  if (kind === 'AUDIO' && held >= PORTAL_VOICE_PER_RECORD) {
    const words = portalUploadWords('TOO_MANY_VOICE', caller.session.person.locale)
    throw new DomainError('conflict', words, [{ path: 'refusal/TOO_MANY_VOICE', message: words }])
  }
  // ---- end owr-s1-3
  if (kind !== 'AUDIO' && held >= PORTAL_FILES_PER_RECORD) {
    const words = portalUploadWords('TOO_MANY_FILES', caller.session.person.locale)
    throw new DomainError('conflict', words, [{ path: 'refusal/TOO_MANY_FILES', message: words }])
  }
  const answer = await requestUpload(
    files,
    uploader,
    {
      companyId: place.companyId,
      recordType: ref.type,
      recordId: ref.id,
      kind, // owr-s1-3: an AUDIO voice message, or as before
      originalName: body.originalName,
      contentType,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256,
      visibility: ['OFFICE', 'PARTNER'],
      partyId: place.partyId,
      measurementSheet: body.measurementSheet === true,
    },
    idempotencyKey,
  )
  // owr-s1-23: a voice message keeps its length (the same tenant system uploader that announced it; floor/voice-length.ts).
  if (kind === 'AUDIO') await keepVoiceLength(uploader, answer.file, body.durationSeconds, idempotencyKey)
  return { file: fileViewOf({ ...answer.file, category: body.measurementSheet === true ? 'MEASUREMENTS' : null }), upload: answer.upload }
}

/** POST /portal/threads/<type>/<id>/files/<fileId>/complete: the bytes arrived (with the scanner: held for the scan). */
export async function completePartnerFile(files: FilesRuntime, request: FastifyRequest, ref: RecordRef, fileId: string, idempotencyKey?: string, options: PartnerFileOptions = {}) {
  const caller = partnerCallerOf(request)
  const place = await uploadPlace(request, caller, ref, options)
  const uploader = partnerUploader(request, caller.context.tenantId, place.companyId, place.partyId)
  // Only the party's own upload on this record (another's, or another record's, reads as not found).
  const file = await uploader.withClient((client) => client.storedFile.findFirst({ where: { id: fileId, recordType: ref.type, recordId: ref.id, partyId: place.partyId, createdById: null }, select: { id: true, companyId: true, category: true } }))
  if (!file) throw new NotFoundError('File not found.', 'Il file non si trova.')
  const view = await completeUpload(files, uploader, fileId, idempotencyKey)
  // Who of the party sent it, in the person's own scope (the files module's rows name the system).
  await command(request as CommandCaller, { name: UPLOAD_ACTION, idempotencyKey: idempotencyKey ? `${idempotencyKey}:by` : undefined, input: { recordType: ref.type, recordId: ref.id, fileId } }, async (tools) => {
    tools.audit({ action: UPLOAD_ACTION, recordType: 'StoredFile', recordId: fileId, companyId: file.companyId, after: { recordType: ref.type, recordId: ref.id, status: view.status, measurementSheet: isMeasurementSheet(file) } })
    return null
  })
  return { file: fileViewOf({ ...view, category: file.category }) }
}
// ---- end B-TH-085
