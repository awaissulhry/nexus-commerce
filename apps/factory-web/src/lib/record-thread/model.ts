import type { MessageOks } from './card/view/OkPills'
import { valueCanBeSaid } from '@nexus/factory-domain/threads/field-words'
import type { CardFileStatus, CardLink, CardMessage, Delivery } from './card/model'
import { senderKeyOf } from './card/model' // tw- W1.1: runs and one colour per sender
import type { ActorAudience, FeedEvent } from './feed/model'

/**
 * B-TH-212 — RecordThread v1, the rules between the API and the parts (threads plan T3–T7 in one column for Incoming's reading pane
 * and the request's full page; the docked thread comes with B-TH-300). An API message becomes a card BY ITS AUDIENCE (an internal
 * note → an Office note, or the floor's comment when a floor worker wrote it; outbound → ours; inbound → theirs), with its mail's
 * state and the task a bounce made; a timeline change becomes a quiet step or a grouped change; the message a link names is read
 * from `?message=<id>` (thread-G03); J / K walk messages only while the feed has the focus. A message being sent waits in an
 * outbox beside the server's list, so a live re-read never drops what the person typed or sent. Pure: shapes as the API answers
 * them (apps/factory-api platform/threads, email-out), no client code.
 */

/** A thread message as GET /threads/<type>/<id> answers it. */
export interface ThreadApiMessage {
  /** Somebody of the customer opened the chat since (the company, never who). */
  seen?: boolean | undefined
  oks?: MessageOks | undefined
  id: string
  direction: 'INTERNAL_NOTE' | 'OUTBOUND' | 'INBOUND'
  channel: 'APP' | 'EMAIL' | 'PORTAL'
  author: { kind: 'USER' | 'WORKER' | 'PARTY' | 'SYSTEM'; id?: string | null; name: string | null }
  authorHidden: boolean
  forFloor: boolean
  body: string
  mentions?: readonly string[]
  attachments: ReadonlyArray<{ id: string; originalName: string; contentType: string; sizeBytes: number; status: CardFileStatus; locked?: 'MEASUREMENTS' | 'PRICED' /* B-CP-014 */ | undefined; /* owr-s1-23: a voice note's kept length (office) */ seconds?: number | undefined; /* session 5 N23 (office) */ waitsForOffice?: true | undefined; waitsForFloor?: true | undefined; mayShow?: true | undefined; /* next round PR-11 */ mayHide?: 'brand' | 'floor' | undefined }>
  /** B-TH-231 (B-TH-029): the message's files the reader may not see (counted, never dropped). */
  hiddenAttachments?: number | undefined
  // ---- B-TH-236 (B-TH-049, B-TH-050): the typed amount (price grain only), what it answers or corrects, its newest correction.
  amount?: { value: number; currency: string } | null | undefined
  replyTo?: LinkedApiMessage | null | undefined
  corrects?: LinkedApiMessage | null | undefined
  correctedBy?: { id: string; at: string } | null | undefined
  // ---- end B-TH-236
  /** F-SA-265 (B-SA-061): office only — the part of its order the message is about ("Show on the page"). */
  about?: { kind: string; id: string } | null | undefined
  /** owr-s1-14 (look r10): a quiet line's event — here only who caused it, by id (office feed only; the card takes the rest, cardDepth). */
  event?: { readonly whoId?: string | null | undefined } | null | undefined
  at: string
}

/** B-TH-236 (B-TH-050): a message another one points at, as the API sums it up. */
export interface LinkedApiMessage {
  id: string
  /** Null: a floor worker the site's gate keeps back. */
  authorName: string | null
  excerpt: string
  at: string
  // ---- tw- W1.1 (tw-server § "Shapes", S10 (1)): the quote's details — every one optional, sent for THIS reader only.
  authorKind?: 'USER' | 'PARTY' | 'WORKER' | 'SYSTEM' | undefined
  /** Office reads only; null for a hidden worker. */
  authorId?: string | null | undefined
  /** Office reads only. */
  audience?: 'OFFICE' | 'PARTNER' | undefined
  erased?: boolean | undefined
  /** owr-s1-5 (5.4): the quoted message was deleted for everyone (S1-contract § 1 `linkedMessageView.deleted`). */
  deleted?: boolean | undefined
  /** Portal reads only: the reader's own post. */
  mine?: boolean | undefined
  fileCount?: number | undefined
  /** `kind`: the API's FILE_KINDS (record-panels parses it). */
  firstFile?: { id: string; kind: string; contentType: string } | null | undefined
  // ---- end tw- W1.1
}

/** A mail of the thread (GET …/emails). */
export interface ThreadApiEmail {
  messageId: string | null
  to: readonly string[]
  subject: string
  status: Delivery
  // ---- B-TH-236 (B-TH-048): the mail's id, its copies, until when its sender may take it back, and who sent it.
  id?: string | undefined
  cc?: readonly string[] | undefined
  undoUntil?: string | null | undefined
  sentById?: string | null | undefined
  // ---- end B-TH-236
}

/** A mail's delivery (GET /email/delivery-status): the task its bounce made. */
export interface ThreadApiDelivery {
  messageId: string | null
  task: { id: string; status: 'OPEN' | 'DONE' | 'CANCELLED' } | null
}

/** A change of the record's history (GET …/timeline, kind change). */
export interface ThreadApiChange {
  kind: 'change'
  id: string
  at: string
  action: string
  actor: { audience: ActorAudience; id: string | null }
  actorHidden: boolean
  status: { from: string | null; to: string | null } | null
  fields: readonly string[]
  before?: unknown
  after?: unknown
}

export interface CardSources {
  /** The mails of the thread by their message. */
  emails: ReadonlyMap<string, ThreadApiEmail>
  deliveries?: ReadonlyMap<string, ThreadApiDelivery>
  /** Who a mention id or an actor id is (the record's people and the reader). */
  names: ReadonlyMap<string, string>
  /** Where a task opens (the company's Home › My tasks). */
  taskHref?: (taskId: string) => string
  // ---- B-TH-236: the reader (their own messages may be corrected; their own mail taken back) and the mails this screen just sent
  // (the POST's answer: its mail and until when it may be taken back, before the next read of the mail list says so).
  me?: string | undefined
  undo?: ReadonlyMap<string, { emailId: string; until: string }> | undefined
  // ---- end B-TH-236
}

/** An API message as a card, by its audience. */
export function cardOf(message: ThreadApiMessage, sources: CardSources): CardMessage {
  const kind = message.direction === 'INTERNAL_NOTE' ? (message.author.kind === 'WORKER' ? 'floor' : 'note') : message.direction === 'OUTBOUND' ? 'ours' : 'theirs'
  const email = sources.emails.get(message.id) ?? null
  const delivery = sources.deliveries?.get(message.id) ?? null
  return {
    id: message.id,
    kind,
    channel: message.channel,
    author: message.authorHidden ? null : message.author.name,
    authorKind: message.author.kind,
    authorHidden: message.authorHidden,
    at: message.at,
    body: message.body,
    forFloor: message.forFloor,
    mentions: (message.mentions ?? []).map((id) => sources.names.get(id) ?? null),
    // owr-s1-7b: the message names the reader (a note, or a message the customer reads): their name, for the highlight and the bar.
    ...(sources.me && (message.mentions ?? []).includes(sources.me) && sources.names.get(sources.me) ? { atMe: sources.names.get(sources.me) } : {}),
    // B-TH-231: a sheet locked for the reader (B-TH-083) and the files the API left out are counted, never shown by name.
    files: message.attachments.filter((file) => !file.locked).map((file) => ({ id: file.id, name: file.originalName, sizeBytes: file.sizeBytes, contentType: file.contentType, status: file.status, ...(file.waitsForOffice ? { waits: 'brand' as const } : file.waitsForFloor ? { waits: 'floor' as const } : {}), ...(file.mayShow ? { mayShow: true as const } : {}) /* session 5 N23 */, ...(file.mayHide ? { mayHide: file.mayHide } : {}) /* next round PR-11 */, ...(file.seconds !== undefined ? { seconds: file.seconds } : {}) })),
    ...(message.hiddenAttachments ? { hiddenFiles: message.hiddenAttachments } : {}),
    ...(message.attachments.some((file) => file.locked === 'MEASUREMENTS') ? { lockedSheets: message.attachments.filter((file) => file.locked === 'MEASUREMENTS').length } : {}),
    // B-CP-014: a file that shows prices, locked for a reader who does not see prices: counted in its own words, never named.
    ...(message.attachments.some((file) => file.locked === 'PRICED') ? { lockedPriced: message.attachments.filter((file) => file.locked === 'PRICED').length } : {}),
    email: email ? { to: email.to, subject: email.subject, status: email.status, ...mailExtras(message, email, sources) } : null,
    bounceTask: email?.status === 'BOUNCED' && delivery?.task && delivery.task.status === 'OPEN' && sources.taskHref ? { href: sources.taskHref(delivery.task.id) } : null,
    ...linksOf(message, sources),
    ...(message.about ? { about: { kind: message.about.kind, id: message.about.id } } : {}), // F-SA-265
    ...senderOf(message), // tw- W1.1
    ...(message.seen ? { seen: true } : {}),
    ...(message.oks ? { oks: message.oks } : {}),
  }
}

/** tw- W1.1 (10-design §3): the sender's key (runs, one colour per person); a writer the gate keeps back and the system have none. */
function senderOf(message: Pick<ThreadApiMessage, 'author' | 'authorHidden'>): Pick<CardMessage, 'senderKey'> {
  const senderKey = senderKeyOf(message.author, message.authorHidden)
  return senderKey ? { senderKey } : {}
}

/**
 * tw- W1.1 (S10 (1)): a linked message as the quote draws it — only what the server sent for THIS reader on the reply's own link
 * (R1: never a look-up among the loaded messages). "You" when the reader wrote it (the office: a user with the reader's id; the
 * portal: the server's `mine`); the writer's key for their colour (none for a writer the gate keeps back).
 */
export function cardLinkOf(linked: LinkedApiMessage, me: string | undefined): CardLink {
  const kind = linked.authorKind
  const senderKey = kind ? senderKeyOf({ kind, id: linked.authorId ?? null, name: linked.authorName }, linked.authorName === null && kind === 'WORKER') : undefined
  const mine = linked.mine === true || (me !== undefined && kind === 'USER' && linked.authorId === me)
  return {
    id: linked.id,
    author: linked.authorName,
    excerpt: linked.excerpt,
    at: linked.at,
    ...(kind ? { authorKind: kind } : {}),
    ...(senderKey ? { senderKey } : {}),
    ...(linked.audience ? { audience: linked.audience } : {}),
    ...(linked.erased ? { erased: true } : {}),
    ...(linked.deleted ? { deleted: true } : {}), // owr-s1-5
    ...(mine ? { mine: true } : {}),
    ...(linked.fileCount !== undefined ? { fileCount: linked.fileCount } : {}),
    ...(linked.firstFile !== undefined ? { firstFile: linked.firstFile ? { id: linked.firstFile.id, kind: linked.firstFile.kind, contentType: linked.firstFile.contentType } : null } : {}),
  }
}

// ---- B-TH-236 (B-TH-048, B-TH-049, B-TH-050) -----------------------------------------------------------------------------------

/** The mail's id and copies, and its Undo while it waits — only for the person who sent it (the API refuses anyone else: NOT_YOURS). */
function mailExtras(message: ThreadApiMessage, email: ThreadApiEmail, sources: CardSources): { id?: string; cc?: readonly string[]; undoUntil?: string } {
  const just = sources.undo?.get(message.id)
  const mine = sources.me !== undefined && (email.sentById ? email.sentById === sources.me : message.author.id === sources.me)
  const until = email.status === 'QUEUED' && mine ? (email.undoUntil ?? just?.until ?? null) : null
  const id = email.id ?? just?.emailId
  return { ...(id ? { id } : {}), ...(email.cc && email.cc.length > 0 ? { cc: email.cc } : {}), ...(until ? { undoUntil: until } : {}) }
}

/** The amount, the links to other messages, and whether the reader wrote it (a card offers Correct on one's own message only). */
function linksOf(message: ThreadApiMessage, sources: CardSources): Pick<CardMessage, 'amount' | 'replyTo' | 'corrects' | 'correctedBy' | 'mine'> {
  const link = (linked: LinkedApiMessage | null | undefined) => (linked ? cardLinkOf(linked, sources.me) : null) // tw- W1.1: the quote's details
  // owr-s1-14 (look r10; prototype chat.js:49 `sysLine`: "You added a line"): a quiet line the reader caused is theirs too (its `whoId`).
  const mine = sources.me !== undefined && ((message.author.kind === 'USER' && message.author.id === sources.me) || (typeof message.event?.whoId === 'string' && message.event.whoId === sources.me))
  return {
    ...(message.amount ? { amount: { value: message.amount.value, currency: message.amount.currency } } : {}),
    ...(message.replyTo ? { replyTo: link(message.replyTo) } : {}),
    ...(message.corrects ? { corrects: link(message.corrects) } : {}),
    ...(message.correctedBy ? { correctedBy: { id: message.correctedBy.id, at: message.correctedBy.at } } : {}),
    ...(mine ? { mine: true } : {}),
  }
}
// ---- end B-TH-236

/** What the app counts for itself: no change that a person made. */
const COUNTERS: ReadonlySet<string> = new Set(['version', 'updatedAt'])

/** A history change as a quiet line of the feed; a message or a file entry is not (the card and the files line show them). */
export function eventOf(entry: ThreadApiChange, names: ReadonlyMap<string, string>): FeedEvent {
  const verb = entry.action.slice(entry.action.lastIndexOf('.') + 1)
  const before = (entry.before ?? null) as Record<string, unknown> | null
  const after = (entry.after ?? null) as Record<string, unknown> | null
  const values =
    before && after && typeof before === 'object' && typeof after === 'object'
      ? (entry.fields.length > 0 ? entry.fields : [...new Set([...Object.keys(before), ...Object.keys(after)])])
          .filter((field) => field !== 'status' && !COUNTERS.has(field) && (field in before || field in after))
          .map((field) => ({ field, before: valueText(before[field]), after: valueText(after[field]), ...(valueCanBeSaid(before[field], field) && valueCanBeSaid(after[field], field) ? {} : { data: true }) }))
      : []
  return {
    id: entry.id,
    at: entry.at,
    who: entry.actor.id ? (names.get(entry.actor.id) ?? null) : null,
    whoHidden: entry.actorHidden,
    actorAudience: entry.actor.audience,
    verb,
    action: entry.action, // F-OP-214: the whole action — another module's step reads in its own words
    status: entry.status,
    values,
    fields: entry.fields.filter((field) => !COUNTERS.has(field)),
  }
}

/** A value in one short line (the API's before / after are JSON). */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = JSON.stringify(value)
  return text.length > 120 ? `${text.slice(0, 117)}…` : text
}

/** Thread steps the feed leaves out: a note posted, a mail sent (the card is the message), a file (the files line). */
export function feedShowsChange(entry: Pick<ThreadApiChange, 'action'>): boolean {
  return !/^(threads|email|files)\./.test(entry.action) && !/\.(postNote|send|requestUpload|completeUpload)$/.test(entry.action)
}

/** Who closed the thread and when, from the history (the newest status change to CLOSED), when it says. */
export function closedBy(entries: readonly ThreadApiChange[], names: ReadonlyMap<string, string>): { by: string | null; at: string | null } {
  const closed = [...entries].filter((entry) => entry.status?.to === 'CLOSED').sort((a, b) => (a.at < b.at ? 1 : -1))[0]
  if (!closed) return { by: null, at: null }
  return { by: closed.actor.id ? (names.get(closed.actor.id) ?? null) : null, at: closed.at }
}

/** The message a link names (`?message=<id>`; the bell's message anchor has the same form). */
export function anchorOf(search: string | { get(name: string): string | null } | null | undefined): string | null {
  if (!search) return null
  const params = typeof search === 'string' ? new URLSearchParams(search.startsWith('?') ? search : `?${search}`) : search
  const id = params.get('message')?.trim() ?? ''
  return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null
}

/**
 * What J / K walk (T4-F09): the messages while the feed has the focus; the records (the band's Previous / Next) when the focus is
 * elsewhere on the page; nothing while the person types in a field.
 */
export function walkScope(focus: { inFeed: boolean; inField: boolean }): 'messages' | 'records' | null {
  if (focus.inField) return null
  return focus.inFeed ? 'messages' : 'records'
}

/** A message the person sent that the server has not confirmed yet, or that did not go (its text kept). */
export interface OutboxItem {
  key: string
  card: CardMessage
  state: 'sending' | 'failed'
  /** Why it did not go: a key of record-thread-card (`reason.network`). */
  reason?: string
  /** The server's id once it answered: the item leaves when the list has it. */
  messageId?: string
}

/**
 * The cards the feed draws: the server's, then what is on its way or did not go. An item whose message the server now lists is
 * dropped; a re-read keeps the rest (and the draft is held apart: a live read never drops what the person typed).
 */
export function withOutbox(server: readonly CardMessage[], outbox: readonly OutboxItem[]): CardMessage[] {
  const ids = new Set(server.map((card) => card.id))
  const pending = outbox.filter((item) => !(item.messageId && ids.has(item.messageId)))
  return [...server, ...pending.map((item) => ({ ...item.card, id: item.key, outbox: item.state === 'sending' ? ({ state: 'sending' } as const) : ({ state: 'failed', reason: item.reason ?? 'reason.failed' } as const) }))]
}

/** The outbox after a re-read: items the server now lists are gone. */
export function settleOutbox(outbox: readonly OutboxItem[], serverIds: ReadonlySet<string>): OutboxItem[] {
  return outbox.filter((item) => !(item.messageId && serverIds.has(item.messageId)))
}

// ── B-TH-300: the docked thread ─────────────────────────────────────────────────────────────────────────────────────

/** The Head's View (T1-F04), as the feed applies it. */
export type FeedView = 'all' | 'shared' | 'notes' | 'changes'

/**
 * What the feed shows under the Head's View: All; With the customer (the messages shared with the party — theirs and ours —, no
 * Office note and no record step); Office notes (notes and the floor's, no step); Changes (the record's steps only, no message: the
 * Head offers it with audit.read). What is on its way or did not go stays under every view that holds its kind.
 */
export function feedForView<F extends { readonly messages: readonly CardMessage[]; readonly events: readonly FeedEvent[] }>(feed: F, view: FeedView): F {
  if (view === 'all') return feed
  if (view === 'changes') return { ...feed, messages: [] }
  return { ...feed, messages: feed.messages.filter((card) => viewKeeps(view, card)), events: [] }
}

/** tw- W1.4: whether the View draws a message (the one rule `feedForView` filters by). */
export function viewKeeps(view: FeedView, card: Pick<CardMessage, 'kind'>): boolean {
  if (view === 'all') return true
  if (view === 'changes') return false
  return view === 'shared' ? card.kind === 'theirs' || card.kind === 'ours' : card.kind === 'note' || card.kind === 'floor'
}

/**
 * tw- W1.4 (Z10, 13-backend §1.3): a door to a message (a quote, "Correction of", "Corrected", a pin, a search hit, an ask, the file
 * viewer) puts the View back to All first when the View hides it — or when it is not loaded yet (it may be hidden once read).
 */
export function viewHides(view: FeedView, card: Pick<CardMessage, 'kind'> | undefined): boolean {
  return view !== 'all' && (!card || !viewKeeps(view, card))
}

/** What the Head's View offers for this thread (a kind the thread does not hold is not offered). */
export function feedKinds(messages: readonly Pick<CardMessage, 'kind'>[]): { readonly hasShared: boolean; readonly hasNotes: boolean } {
  return { hasShared: messages.some((card) => card.kind === 'theirs' || card.kind === 'ours'), hasNotes: messages.some((card) => card.kind === 'note' || card.kind === 'floor') }
}
