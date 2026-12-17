import type { CountKind, CountPopoverModel } from '../popups/model'
import { fileSeries, namedSeries, pricedLockedOf, type ThreadFile } from '../files/model' // tw- W2.1: the Files icon's count

/**
 * B-TH-209 — the thread's Head (threads plan T1; features T1-F01…F14, rule R-ACT): ONE row that fits the narrowest dock
 * (~438 px) and the wide one (~718 px). The pure part: who must answer next and for how long (from what the back end has
 * today: the last message shared with the record's party), the View choice, the dock width (remembered on this device per
 * person and record type), and the "⋯" with Activity's doors — Add task · Ask a partner to approve · Share with a partner ·
 * Followers / Follow / Mute · Remind me — always there, held with the reason when the person cannot use one, also at
 * count 0 (R-ACT). "Close thread…" only with threads.manage. No React, no API.
 *
 * B-TH-229 (TH-2, on B-TH-027 / B-TH-028): the API's ONE waiting rule (a request by its state, any other record by its last shared
 * message; working time on the company calendar; amber only while it waits on us past 1 working day for a request, 3 for any other
 * record), the owner (who answers it) with "Change owner", and "2 new" — the reader's own new messages.
 * B-TH-288 (TH-9, on B-TH-093 / B-TH-097): "Mark done" / "Open again" — a work state apart from Close (the customer can still write;
 * a new message opens it again) — and "Search in the thread" (office only, on the server's index: never a search over the messages
 * loaded on screen; each hit re-checked by the API against its thread).
 *
 * tw- W2.1 (THE THREAD REBUILD; 10-design §8; P0-B1, P0-B4, Z4, P8, P12): ONE row of two lines — the title (the record, or the
 * dock's pick as ONE menu: one label per thread) and ONE line under it (who answers next · how long · the owner; closed; done; the
 * View with Show all; offline) — and at the right only Files (its count) · Search · ⓘ (the keys) · ⋮, so every control stays inside
 * a 433 px dock. Everything else is a row of the ⋮ in one order (`menuRows`), the counts said as words, no hint lines; the "N new"
 * pill went (one unread count: the feed's band and its down button).
 *
 * Brand wall (W06, W08, W24, W34): the portal head is one plain line from real states, with no office count; "Share with a
 * partner" and "Ask a partner to approve" reach only this record's party (held when it has none); the doors open the
 * existing dialogs of record-panels, which check the party again.
 */

// ── who answers next ────────────────────────────────────────────────────────────────────────────────────────────────

/** A message as the waiting rule reads it (record-panels' ApiMessage has these fields). */
export interface AnswerInput {
  readonly direction: 'INTERNAL_NOTE' | 'OUTBOUND' | 'INBOUND'
  readonly author: { readonly kind: 'USER' | 'WORKER' | 'PARTY' | 'SYSTEM' }
  readonly at: string
}

/** Who must answer next and since when: `us` (the party wrote last) or `party` (a person of ours wrote to them last). */
export interface Answers {
  readonly on: 'us' | 'party'
  readonly since: string
  // ---- B-TH-229: the API's waiting (B-TH-028, the one rule); absent: the clock-time reading of the messages (whoAnswers)
  /** Working minutes since, on the record's company calendar (clock minutes when `calendar` is false). */
  readonly workingMinutes?: number
  readonly calendar?: boolean
  /** Over the rule's threshold while it waits on us: the pill is amber. */
  readonly amber?: boolean
  /** The rule's threshold in working days (1 for a request, 3 for any other record), said in the tooltip. */
  readonly thresholdDays?: number
  // ---- end B-TH-229
}

// ---- B-TH-229: the API's head (B-TH-028) as the pill reads it -------------------------------------------------------------------
/** The office thread answer's `head.waiting` (platform/threads contract). */
export interface ApiWaiting {
  readonly on: 'US' | 'CUSTOMER'
  readonly since: string
  readonly workingMinutes: number
  readonly calendar: boolean
  readonly amber: boolean
  readonly thresholdDays: number
}

/** The API's waiting as the Head's pill: the same rule as Incoming's tile and Today (factory-domain threads/waiting). */
export const answersOf = (waiting: ApiWaiting | null): Answers | null =>
  waiting ? { on: waiting.on === 'US' ? 'us' : 'party', since: waiting.since, workingMinutes: waiting.workingMinutes, calendar: waiting.calendar, amber: waiting.amber, thresholdDays: waiting.thresholdDays } : null

/** One working day, in working minutes (factory-domain sales/inquiries WORKING_DAY_MINUTES). */
export const WORKING_DAY = 480

/**
 * How long, short, by the rule's own clock: working time when the API counted it on the calendar ("4 h" = four working hours, a
 * day = 8 working hours), else clock time since the message (waitWords).
 */
export function waitingWords(answers: Answers, now: number): { readonly key: 'wait.minutes' | 'wait.hours' | 'wait.days'; readonly n: number } {
  if (answers.workingMinutes === undefined || !answers.calendar) return waitWords(answers.since, now)
  const minutes = Math.max(1, answers.workingMinutes)
  if (minutes < 60) return { key: 'wait.minutes', n: minutes }
  if (minutes < WORKING_DAY) return { key: 'wait.hours', n: Math.floor(minutes / 60) }
  return { key: 'wait.days', n: Math.floor(minutes / WORKING_DAY) }
}

/** The thread's owner (B-TH-028): who answers it — set on the thread, else the request's assignee or the order's supervisor, else its maker. */
export interface HeadOwner {
  readonly id: string
  readonly name: string
  readonly active: boolean
  readonly source: 'SET' | 'ASSIGNEE' | 'SUPERVISOR' | 'MAKER'
}

// ---- end B-TH-229

/**
 * The waiting rule as far as the back end holds it today: the last message SHARED with the party decides (an office note
 * never flips it). Inbound → on us; outbound written by a person → on the party; an automatic mail (the system) decides
 * nothing. No shared message, or no party → nobody waits (no pill). Clock time: the working-hours rule comes with B-TH-028.
 */
export function whoAnswers(messages: readonly AnswerInput[], hasParty: boolean): Answers | null {
  if (!hasParty) return null
  let last: AnswerInput | null = null
  for (const message of messages) {
    if (message.direction === 'INTERNAL_NOTE') continue
    if (message.direction === 'OUTBOUND' && message.author.kind !== 'USER') continue
    if (!last || Date.parse(message.at) >= Date.parse(last.at)) last = message
  }
  if (!last) return null
  return { on: last.direction === 'INBOUND' ? 'us' : 'party', since: last.at }
}

/** How long, short: "8 min", "4 h", "2 d" (a key of `record-thread-head` and its number). Under a minute counts as 1 min. */
export function waitWords(since: string, now: number): { readonly key: 'wait.minutes' | 'wait.hours' | 'wait.days'; readonly n: number } {
  const minutes = Math.max(1, Math.floor((now - Date.parse(since)) / 60_000))
  if (minutes < 60) return { key: 'wait.minutes', n: minutes }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { key: 'wait.hours', n: hours }
  return { key: 'wait.days', n: Math.floor(hours / 24) }
}

// ── the view, the width ─────────────────────────────────────────────────────────────────────────────────────────────

/** View ▾ All · With the customer · Office notes · Changes (Changes needs audit.read; money by grain). */
export type ThreadView = 'all' | 'shared' | 'notes' | 'changes'
export const THREAD_VIEWS: readonly ThreadView[] = ['all', 'shared', 'notes', 'changes']

/** The views offered: a kind the thread does not hold is not offered, Changes only with audit.read. All is always there. */
export function viewsOffered(input: { readonly hasShared: boolean; readonly hasNotes: boolean; readonly canAudit: boolean }): ThreadView[] {
  return THREAD_VIEWS.filter((view) => view === 'all' || (view === 'shared' && input.hasShared) || (view === 'notes' && input.hasNotes) || (view === 'changes' && input.canAudit))
}

/**
 * owr-s1-28 (the lead, 12-02; prototype chat.js:123 `chatConversation`: the chat's head is back · the chat info · Search in this chat ·
 * Open the order · Close the chat — no Show, no "Changes"): the views a thread offers inside the ONE chat panel. No "Changes": the panel's
 * feed draws no record steps (owr-s1-14), so that choice would always be empty. The record page keeps the steps (its Changes tab).
 */
export function panelViews(views: readonly ThreadView[]): ThreadView[] {
  return views.filter((view) => view !== 'changes')
}

// ---- B-TH-255 (B-TH-079, T1-F05): the View as the API reads it — the timeline's `audience` (ALL / PARTNER "With the customer" / OFFICE
// "Office notes") with its kinds ("Changes" = the record's steps only: kinds=change). Asked only while a view is on: the answer's
// `hiddenNew` is how many messages new to the reader the view hides ("1 new message hidden by this view · Show all"). All asks nothing.
export type FeedAudience = 'ALL' | 'PARTNER' | 'OFFICE'
export function viewQuery(view: ThreadView): { readonly audience: FeedAudience; readonly kinds: 'message' | 'change' } | null {
  if (view === 'shared') return { audience: 'PARTNER', kinds: 'message' }
  if (view === 'notes') return { audience: 'OFFICE', kinds: 'message' }
  if (view === 'changes') return { audience: 'ALL', kinds: 'change' }
  return null
}
// ---- end B-TH-255

/** The dock's widths (T1-F07): one third / 40 % / 50 % / full; hide is ⌘J. */
export type DockWidth = 'third' | 'forty' | 'half' | 'full'
export const DOCK_WIDTHS: readonly DockWidth[] = ['third', 'forty', 'half', 'full']
export const DEFAULT_DOCK_WIDTH: DockWidth = 'forty'

/** Where the width is remembered on this device: per person and record type (a private window has none: 40 %). */
export const widthKey = (recordType: string, personId: string | null) => `factory.thread.width.${personId ?? 'anyone'}.${recordType}`

export const isDockWidth = (value: unknown): value is DockWidth => typeof value === 'string' && (DOCK_WIDTHS as readonly string[]).includes(value)

/** pt-w1 W1.4 (lane pt-, A11): one Width row of a "⋮": a width the door offers, or Hide, or Default. */
export interface WidthRow<W extends string> {
  readonly kind: 'width'
  readonly width: W | 'hide' | 'reset'
  readonly checked: boolean
}

/**
 * pt-w1 W1.4 (lane pt-, A11): the Width rows of a "⋮" in both doors — every width the door offers (the office four, the portal three),
 * the current one ticked, then Hide and Default. A head draws them only when its host hands it a width chooser.
 */
export function widthRows<W extends string>(widths: readonly W[], current: W | null): WidthRow<W>[] {
  const rows: WidthRow<W>[] = []
  for (const width of widths) rows.push({ kind: 'width', width, checked: width === current })
  rows.push({ kind: 'width', width: 'hide', checked: false }, { kind: 'width', width: 'reset', checked: false })
  return rows
}

// ---- F-SA-263 (sales page plan N6, P11; 10-order-page §6.3): a page that names its tab keeps "hidden" per person + record type; a
// private window keeps nothing. F-OP-301 (walk #5): the chosen width is ONE per person + record type on every tab (`widthKey`): the dock
// never changes its width when the page tab changes.
export const hiddenKey = (recordType: string, personId: string | null) => `factory.thread.hidden.${personId ?? 'anyone'}.${recordType}`
// ---- end F-SA-263

// ── the doors (rule R-ACT) ──────────────────────────────────────────────────────────────────────────────────────────

/** Activity's tools, in the order every record shows them. */
export type HeadDoor = 'task' | 'approve' | 'share' | 'followers' | 'follow' | 'mute' | 'remind'
export const R_ACT_ORDER: readonly HeadDoor[] = ['task', 'approve', 'share', 'followers', 'follow', 'mute', 'remind']

/** Why a door is held, in words to come: a key of `record-thread-head` and its values (`right` = the right's words). */
export interface Held {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** What the person may do here (the container reads their rights over the record; the API checks each call again). */
export interface HeadAbilities {
  /** Add a task on the record. */
  readonly task: boolean
  /** partners.approvals.ask */
  readonly approve: boolean
  /** Invite a partner to the record. */
  readonly share: boolean
  /** Follow, mute and add a colleague (threads.read; adding needs threads.post: the Followers dialog says so). */
  readonly follow: boolean
  /** Set a reminder. */
  readonly remind: boolean
  /** threads.manage: Close thread… and Reopen. */
  readonly manage: boolean
  /** audit.read: View › Changes. */
  readonly audit: boolean
}

/** The right each door needs, in the words the container gives (`rightWords`); a door without words says "another role". */
export type RightWords = Partial<Record<'task' | 'approve' | 'share' | 'follow' | 'remind', string>>

/**
 * Why each door is held, or null when it opens. The five tools never hide (R-ACT): no right → held with the right it
 * needs; no party on the record → Ask and Share held "This record has no customer or supplier"; a record that is never
 * shared (`shareable: false`: a work order, a quality hold, a nonconformance — the API's NOT_SHAREABLE, B-PR-08a) → Ask and
 * Share held "This record stays inside the factory"; offline → held "You are offline". A closed thread keeps them open (a task or a share does not write in the thread).
 */
export function doorHolds(input: { readonly can: HeadAbilities; readonly hasParty: boolean; readonly offline: boolean; readonly rights?: RightWords; readonly shareable?: boolean }): Readonly<Record<HeadDoor, Held | null>> {
  const right = (door: keyof RightWords): Held => (input.rights?.[door] ? { key: 'held.noRight', params: { right: input.rights[door]! } } : { key: 'held.noRole' })
  const hold = (door: keyof RightWords, needsParty = false): Held | null => {
    if (input.offline) return { key: 'held.offline' }
    // B-PR-08a: a work order, a quality hold or a nonconformance is never shared (the API's NOT_SHAREABLE): said, not hidden.
    if (needsParty && input.shareable === false) return { key: 'held.notShareable' }
    if (!input.can[door]) return right(door)
    if (needsParty && !input.hasParty) return { key: 'held.noParty' }
    return null
  }
  const follow = hold('follow')
  return { task: hold('task'), approve: hold('approve', true), share: hold('share', true), followers: follow, follow, mute: follow, remind: hold('remind') }
}

// ── the Head's view model ───────────────────────────────────────────────────────────────────────────────────────────

/** The record's party, as the Head words it: "Waiting on customer", "With the supplier". */
export interface HeadParty {
  readonly name: string
  readonly role: 'customer' | 'supplier' | 'partner'
}

export interface HeadModel {
  /** The record as its page names it ("SO-2026-0142"): the region's name and the phone head's title. */
  readonly record: string
  /**
   * tw- fx2 (walk G-21): the title a dock's pick shows for this thread — absent: `record` ("SO-2026-0142", "SEED-WO-B001"); null: the pick's
   * own label (a customer's general thread: "Seed Racing (general)", never its code).
   */
  readonly pickTitle?: string | null
  readonly party: HeadParty | null
  /** Who answers next (whoAnswers), or null: no pill. */
  readonly answers: Answers | null
  /** Closed: by whom and when ("Closed by Alex Demo, 12 Nov"). */
  readonly closed: { readonly by: string | null; readonly at: string } | null
  /** Offline since: "Offline · as of 10:42"; the doors are held. */
  readonly offline: { readonly asOf: string } | null
  readonly view: ThreadView
  readonly views: readonly ThreadView[]
  /** The record's counts (each a chip when not zero, opening its popover); absent: the person may not see that count. */
  readonly counts: Partial<Record<CountKind, CountPopoverModel>>
  readonly holds: Readonly<Record<HeadDoor, Held | null>>
  /** Me and the record: Follow / Unfollow, Mute / Unmute. */
  readonly follow: { readonly following: boolean; readonly muted: boolean } | null
  /** My reminder on the record ("Reminder set for 18 Nov"), or null. B-TH-289: a follow-up says "if no answer". */
  readonly reminder: { readonly at: string; readonly followUp?: boolean } | null
  /** threads.manage (Owner, Administrator): Close thread… / Reopen. */
  readonly canManage: boolean
  /** The dock's width now, or null where there is no dock (below 1280 px, a full page): no width menu. */
  readonly width: DockWidth | null
  /** The phone head: the record and the pill; the View and the rest in the "⋯". */
  readonly compact?: boolean
  readonly now: number
  readonly timeZone?: string
  // ---- B-TH-229
  /** Who answers the thread; null: nobody known; undefined: not read (no owner drawn). */
  readonly owner?: HeadOwner | null
  /** "Change owner" (threads.post): held with why, or null; undefined: not offered. */
  readonly ownerHeld?: Held | null
  // ---- end B-TH-229
  // ---- tw- W2.1: the Files icon — how many documents the reader may open (`headFiles`); absent: no Files icon (files.read).
  readonly files?: { readonly count: number } | null
  // ---- B-TH-251 (PROJ.linked-F05): "In project: FW27 airbag line" — the projects linking this record that the reader may open (open
  // ones first, each with its page); absent or empty: no chip. A project the reader may not open never comes here (the API's read).
  readonly projects?: readonly HeadProject[]
  // ---- end B-TH-251
  // ---- TH-5 follow-up (B-TH-249, PROJ.record-F04): the record reopens its thread with itself (a CLOSED project: "Reopen" on the
  // project's band reopens both in one command; the thread's own Reopen is refused by the API) — no Reopen in the head then.
  readonly reopenWithRecord?: boolean
  // ---- end TH-5 follow-up
  // ---- B-TH-288 (B-TH-093; T1-F13): Done — when and by whom (null: open work); undefined: not offered (no office read). Held with why.
  readonly done?: { readonly at: string; readonly by: string | null } | null
  readonly doneHeld?: Held | null
  /** B-TH-288 (B-TH-097; T1-F08): "Search in the thread" is offered (office, threads.read); its field and hits when open. */
  readonly search?: ThreadSearchModel | null
  // ---- end B-TH-288
  /** Session 5 N23: a chat with the floor, in the panel — "Close the chat" (`close`) or "Open again" (`open`) is a button of the head, not a ⋮ row. Absent: any other thread. */
  readonly chatDoor?: 'close' | 'open'
}

// ---- B-TH-288 (B-TH-097; T1-F08): search in the thread ------------------------------------------------------------------------------
/** One hit: the message (its id opens it), one line of its words, whose side it came from. Never another record's message. */
export interface SearchHit {
  readonly id: string
  readonly excerpt: string | null
  /** The message's direction code (INBOUND = theirs, OUTBOUND = ours to them, INTERNAL_NOTE = an office note), or null. */
  readonly direction: string | null
  // ---- tw- W2.4 (tw-s part 5; R10): when it was written and by whom (a floor writer the gate keeps back: no name). Absent: as before.
  readonly at?: string | null
  readonly sender?: { readonly name: string | null; readonly kind: string } | null
}

/**
 * tw- W2.4 (R10): who wrote a hit, in words — the name, or "A person on the floor" for a floor writer the gate keeps back (never a
 * name, never a guess), or the system's own name; null: the server did not say.
 */
export function hitWho(hit: Pick<SearchHit, 'sender'>): { readonly text: string } | { readonly key: string } | null {
  const sender = hit.sender
  if (!sender) return null
  if (sender.name) return { text: sender.name }
  return sender.kind === 'SYSTEM' ? { key: 'author.SYSTEM' } : { key: 'author.floorPerson' }
}

export interface ThreadSearchModel {
  readonly open: boolean
  readonly query: string
  /** idle: nothing typed yet; short: under two letters; searching; ready; failed (Try again). */
  readonly state: 'idle' | 'short' | 'searching' | 'ready' | 'failed'
  readonly hits: readonly SearchHit[]
  /** How many messages match in all (the list shows the first 20). */
  readonly total: number
  /** The query's words as the server read them (they are marked in each hit). */
  readonly words: readonly string[]
}

/** The words of a hit's side: their message, ours to them, an office note. */
export const hitSideKey = (direction: string | null): string => (direction === 'INBOUND' ? 'search.side.theirs' : direction === 'OUTBOUND' ? 'search.side.ours' : direction === 'INTERNAL_NOTE' ? 'search.side.note' : 'search.side.other')

/** The query is long enough to ask the server (factory-domain SEARCH_LIMITS.minQuery: two letters). */
export const searchReady = (query: string): boolean => query.trim().length >= 2

/**
 * tw- fx2 (walk G-4 / G-5): the ⋮ draws only the rows the reader may use — a row held for a missing right (or any other reason) is
 * not drawn, and with it its hint sentence (10-design § 8, S12). `menuRows` still says why a row is held (the doors keep it).
 */
export function drawnRows(rows: readonly MenuRow[]): MenuRow[] {
  return rows.filter((row) => !('held' in row) || row.held === null || row.held === undefined)
}

/**
 * tw- fx2 (walk G-22): a hit's snippet around the first searched word it holds (a long message's word may sit past the line the list
 * shows), "…" where it was cut; a long text without the words is its start.
 */
export function snippetAround(text: string, words: readonly string[], room = 90): string {
  const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const haystack = plain(text)
  const at = words
    .map((word) => plain(word.trim()))
    .filter((word) => word.length >= 2)
    .map((word) => haystack.indexOf(word))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0]
  if (text.length <= room) return text
  const start = at === undefined || at < room / 3 ? 0 : at - Math.floor(room / 3)
  const end = Math.min(text.length, start + room)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** A hit's line cut in parts, the query's words marked (case and accents aside), for the list. */
export function markWords(text: string, words: readonly string[]): { readonly text: string; readonly hit: boolean }[] {
  const wanted = words.map((word) => word.trim()).filter((word) => word.length >= 2)
  if (wanted.length === 0 || text === '') return [{ text, hit: false }]
  // One character in, one out (accents dropped per character), so the marks keep the text's own positions.
  const fold = (value: string) => value.split('').map((char) => char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().slice(0, 1) || char).join('')
  const chars = text.split('')
  const folded = fold(text)
  const marks = new Array<boolean>(chars.length).fill(false)
  for (const word of wanted.map(fold)) {
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + 1)) for (let i = at; i < at + word.length && i < chars.length; i += 1) marks[i] = true
  }
  const parts: { text: string; hit: boolean }[] = []
  chars.forEach((char, i) => {
    const last = parts[parts.length - 1]
    if (last && last.hit === marks[i]) parts[parts.length - 1] = { text: last.text + char, hit: last.hit }
    else parts.push({ text: char, hit: marks[i]! })
  })
  return parts
}
// ---- end B-TH-288

// ---- B-TH-251: one project the record is in (the chip's first one, the others in its tooltip).
export interface HeadProject {
  readonly id: string
  readonly number: string
  readonly label: string
  readonly href: string
}

/** The chip's words: the first project's name, and how many more (the tooltip names them all); null: no chip. */
export function inProjectWords(projects: readonly HeadProject[] | undefined): { readonly first: HeadProject; readonly more: number; readonly all: string } | null {
  if (!projects || projects.length === 0) return null
  return { first: projects[0]!, more: projects.length - 1, all: projects.map((project) => `${project.number} ${project.label}`).join(' · ') }
}
// ---- end B-TH-251

// ── tw- W2.1: the one line under the title, the Files count ─────────────────────────────────────────────────────────

/**
 * The ONE line under the title (office only, 10-design §8): closed ("Closed by Alex Demo, 12 Nov"), else done ("Done · Bea Esempio,
 * 23 Nov"), else a View that is not All ("Showing Office notes · Show all"), else offline, else who answers next and how long (amber
 * past the rule's days) and the owner. Null: nothing to say.
 */
export type HeadLine =
  | { readonly kind: 'closed'; readonly by: string | null; readonly at: string }
  | { readonly kind: 'done'; readonly by: string | null; readonly at: string }
  | { readonly kind: 'view'; readonly view: ThreadView }
  | { readonly kind: 'offline'; readonly asOf: string }
  | { readonly kind: 'waiting'; readonly answers: Answers | null; readonly owner: HeadOwner | null | undefined }

export function headLine(model: Pick<HeadModel, 'closed' | 'view' | 'offline' | 'answers' | 'owner'> & Partial<Pick<HeadModel, 'done'>>): HeadLine | null {
  if (model.closed) return { kind: 'closed', by: model.closed.by, at: model.closed.at }
  if (model.done) return { kind: 'done', by: model.done.by, at: model.done.at }
  if (model.view !== 'all') return { kind: 'view', view: model.view }
  if (model.offline) return { kind: 'offline', asOf: model.offline.asOf }
  if (!model.answers && model.owner === undefined) return null
  return { kind: 'waiting', answers: model.answers, owner: model.owner }
}

/**
 * The Files icon's count: the record's documents in force the reader may open — a priced document locked for them is never counted
 * nor named (F-CP-144; the Files window says it in one counted line). Null files (not read yet): no number.
 */
export function headFiles(files: readonly ThreadFile[] | null): { readonly count: number; readonly locked: number } | null {
  if (files === null) return null
  const series = fileSeries(files)
  return { count: namedSeries(series).length, locked: pricedLockedOf(series) }
}

/** The keys the ⓘ lists — the ONE place for key hints (PR-14, S12): the key's glyph or its words' key, and what it does. */
export const HEAD_KEYS: ReadonlyArray<{ readonly glyph: string | { readonly key: string }; readonly key: string }> = [
  { glyph: 'J / K', key: 'keys.jk' },
  { glyph: 'R', key: 'keys.r' },
  { glyph: 'N', key: 'keys.n' },
  { glyph: { key: 'keys.enterKey' }, key: 'keys.quote' },
  { glyph: '/', key: 'keys.slash' },
  { glyph: { key: 'keys.enterKey' }, key: 'keys.enter' },
  { glyph: { key: 'keys.shiftEnterKey' }, key: 'keys.shiftEnter' },
  { glyph: 'Esc', key: 'keys.esc' },
]

// ── the "⋮" (tw- W2.1: ONE order, 10-design §8; R-ACT) ────────────────────────────────────────────────────────────────

/** One row of the "⋮", in order. Words are keys of `record-thread-head`; a held row says why (R-ACT), no other line under a row. */
export type MenuRow =
  | { readonly kind: 'view'; readonly view: ThreadView; readonly checked: boolean }
  | { readonly kind: 'done'; readonly done: boolean; readonly held: Held | null }
  | { readonly kind: 'door'; readonly door: HeadDoor; readonly held: Held | null; readonly label: { readonly key: string; readonly params?: Readonly<Record<string, string | number>> }; readonly count?: { readonly key: string; readonly params: Readonly<Record<string, string | number>> } }
  // B-TH-229: "Change owner…" (threads.post).
  | { readonly kind: 'owner'; readonly held: Held | null }
  | { readonly kind: 'width'; readonly width: DockWidth | 'hide' | 'reset'; readonly checked: boolean }
  | { readonly kind: 'close' | 'reopen' }

/**
 * The "⋮" rows, in ONE order (10-design §8): Show (the views) · Mark done · Follow · Mute · Remind me · Change owner… · Ask a partner to
 * approve… · Share with a partner… · Followers (5) · Add task · Width · Close thread… (threads.manage). "In project: …" stays a link
 * in the head's line (B-TH-251). owr-s1-14 (the Owner, BASE's print research § 5 A6): no "Print or save as PDF" — the design draws none.
 * The five R-ACT tools are ALWAYS there, held with why (also at count 0); the counts are said on their rows ("Add task · 3 open").
 */
export function menuRows(model: Pick<HeadModel, 'holds' | 'follow' | 'reminder' | 'counts' | 'canManage' | 'closed' | 'views' | 'view' | 'ownerHeld' | 'reopenWithRecord' | 'width'> & Partial<Pick<HeadModel, 'done' | 'doneHeld'>>): MenuRow[] {
  const following = model.follow?.following ?? false
  const muted = model.follow?.muted ?? false
  const count = (kind: CountKind, key: string) => {
    const n = model.counts[kind]?.count ?? 0
    return n > 0 ? { count: { key, params: { count: n } } } : {}
  }
  const followers = model.counts.followers?.count
  const rows: MenuRow[] = []
  if (model.views.length > 1) for (const view of model.views) rows.push({ kind: 'view', view, checked: view === model.view })
  // B-TH-288: Done apart from Close — not offered on a closed thread (closed is more than done).
  if (model.done !== undefined && !model.closed) rows.push({ kind: 'done', done: model.done !== null, held: model.doneHeld ?? null })
  rows.push({ kind: 'door', door: 'follow', held: model.holds.follow, label: { key: following ? 'act.unfollow' : 'act.follow' } })
  // Muting keeps a follow without its news: one must follow first.
  rows.push({ kind: 'door', door: 'mute', held: model.holds.mute ?? (following ? null : { key: 'held.followFirst' }), label: { key: muted ? 'act.unmute' : 'act.mute' } })
  // My reminder on the record, said on its row ("Remind me · Reminder set for 18 Nov"; B-TH-289: "… if no answer").
  rows.push({ kind: 'door', door: 'remind', held: model.holds.remind, label: { key: 'act.remind' }, ...(model.reminder ? { count: { key: model.reminder.followUp ? 'act.followUpSet' : 'act.reminderSet', params: { at: model.reminder.at } } } : {}) })
  if (model.ownerHeld !== undefined) rows.push({ kind: 'owner', held: model.ownerHeld })
  rows.push({ kind: 'door', door: 'approve', held: model.holds.approve, label: { key: 'act.approve' }, ...count('approvals', 'act.openApprovals') })
  rows.push({ kind: 'door', door: 'share', held: model.holds.share, label: { key: 'act.share' }, ...count('partners', 'act.invited') })
  rows.push({ kind: 'door', door: 'followers', held: model.holds.followers, label: followers ? { key: 'act.followersN', params: { count: followers } } : { key: 'act.followers' } })
  rows.push({ kind: 'door', door: 'task', held: model.holds.task, label: { key: 'act.task' }, ...count('tasks', 'act.openTasks') })
  if (model.width !== null) rows.push(...widthRows(DOCK_WIDTHS, model.width)) // pt-w1 W1.4: the rows both doors draw
  // TH-5 follow-up: a closed thread its record reopens (a closed project) offers no Reopen here; closing an open one stays.
  if (model.canManage && !(model.closed && model.reopenWithRecord)) rows.push({ kind: model.closed ? 'reopen' : 'close' })
  return rows
}
