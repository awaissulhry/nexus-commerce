import type { DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { actionFaceOf, ORDER_LOG_ACTIONS, type FloorReaders, type OrderLogAction } from '@nexus/factory-domain/sales/order-log/faces'
import type { LogQuestion } from '@nexus/factory-domain/sales/order-log/questions'
import { formatTime } from '../i18n/format'
import { INTL_LOCALE, type Locale } from '../i18n/locales'
import { pageTimeZone } from '../i18n/clock'

/**
 * owb-b4 w4.4 (design § 8 "Who changed what: one history, three faces", § 5zk C, § 5zl "one icon for each kind of change"; owb-b23
 * "Shapes" OrderLogAnswer) — the ONE change log of an order, its pure side: a row as the server sends it (parsed by api.ts with this
 * web's own zod), who a row shows (drawn from its face ONLY: the server decided the face per door — a name only on PERSON), the
 * words of its action, and the room rule (a table on a PC, a list on a phone: the part's own room, never the window).
 *
 * The wall is on the SERVER: a portal answer carries no worker, no office note, no reason (null), only the customer's allow-list; a
 * floor answer says "You" / "Office" / the department. The part never gets a hidden value to hide: it draws what it got. Owner after
 * the base: S2 (PL-split § 3); S1 draws the portal's face, S5 the floor's. Pure: no React, no API.
 */

/** Who a row shows (owb-b23 "Shapes" `who.face`). */
export const LOG_FACES = ['PERSON', 'THE_FACTORY', 'YOU', 'OFFICE', 'DEPARTMENT', 'SYSTEM'] as const
export type LogFace = (typeof LOG_FACES)[number]

/** A value before or after a change (owb-b23 "Shapes" `LogValue`). */
export type LogValue =
  | { readonly kind: 'LIFE'; readonly life: OrderLife }
  | { readonly kind: 'DEPT'; readonly no: number }
  | { readonly kind: 'DATE'; readonly date: string }
  | { readonly kind: 'TEXT'; readonly text: string }
  | { readonly kind: 'COUNT'; readonly n: number }
  | { readonly kind: 'PICTURE'; readonly fileId: string | null }
  /** N22: which of the three private things the designers see. */
  | { readonly kind: 'PRIVATE'; readonly what: DesignerShareWhat }
  | { readonly kind: 'FLOOR'; readonly who: FloorReaders }

/** One row of the log as this web reads it. A face or subject kind it does not know stays a string (drawn neutrally). */
export interface LogRow {
  readonly id: string
  /** ISO time. */
  readonly at: string
  readonly who: { readonly face: string; readonly name: string | null; readonly departmentNo: number | null }
  /** The audit action (`orders.changePromise`) or the log's own key (`PROMISE_MOVED`): both read (actionKeyOf). */
  readonly action: string
  /** ONE lucide icon id (kebab case); an unknown one draws a plain dot. */
  readonly icon: string
  readonly subject: { readonly kind: string; readonly label: string | null }
  readonly from: LogValue | null
  readonly to: LogValue | null
  /** Office only; always null in a portal answer (the server's wall). */
  readonly reason: string | null
  /** What somebody went past with a press, in both languages (the office's only). */
  readonly said?: { readonly en: string; readonly it: string } | undefined
  /** What we asked the customer, on a row about a question (the office's only): what it is about, its words, and whether it still waits. */
  readonly question?: LogQuestion | undefined
  /** owr-s2-28 step 7 (look M-7): a row the host words itself — a customer's ask (its what and its answer), not an audit line. */
  readonly story?: LogStory
}

/**
 * owr-s2-28 step 7 (look M-7; P/rec.js changeStories: "an ask is ONE story: its own log lines are not shown a second time") — the host's
 * own row of the log: its words (what was asked) and its answer as a chip ("Waits for an answer", "The factory said yes" …). Its kind
 * is always "Asks".
 */
export interface LogStory {
  readonly what: string
  readonly answer: { readonly tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; readonly words: string } | null
}

/** owr-s2-5 (O5 b): a row of the read across orders (Today › Last changes): the log's row and the order it belongs to. */
export interface LatestChange extends LogRow {
  readonly order: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string; readonly number: string | null }
}

export interface LogPage {
  readonly rows: readonly LogRow[]
  readonly nextCursor: string | null
}

// ---- who ------------------------------------------------------------------------------------------------------------------------

/** Who a row shows: a name (PERSON only), a word, or a department's chip. */
export type WhoView = { readonly kind: 'name'; readonly name: string } | { readonly kind: 'word'; readonly key: string } | { readonly kind: 'department'; readonly no: number }

/**
 * Who a reader sees, from the face ONLY (design words): PERSON its name · THE_FACTORY "The factory" · YOU "You" · OFFICE "Office" ·
 * DEPARTMENT its chip ("A department" without a number) · SYSTEM "Nexus". A name rides on PERSON alone — any other face's name is
 * never drawn; a PERSON without a name, or a face this web does not know, says "Someone".
 */
export function whoViewOf(who: LogRow['who']): WhoView {
  switch (who.face) {
    case 'PERSON':
      return who.name?.trim() ? { kind: 'name', name: who.name.trim() } : { kind: 'word', key: 'who.someone' }
    case 'DEPARTMENT':
      return who.departmentNo != null ? { kind: 'department', no: who.departmentNo } : { kind: 'word', key: 'who.DEPARTMENT' }
    case 'THE_FACTORY':
    case 'YOU':
    case 'OFFICE':
    case 'SYSTEM':
      return { kind: 'word', key: `who.${who.face}` }
    default:
      return { kind: 'word', key: 'who.someone' }
  }
}

// ---- what -----------------------------------------------------------------------------------------------------------------------

const LOG_KEYS: ReadonlySet<string> = new Set<string>(ORDER_LOG_ACTIONS)

/** The log's key of an action: the key itself, or the audit action's (the domain's ONE map; not named there: OTHER). */
export const actionKeyOf = (action: string): OrderLogAction => (LOG_KEYS.has(action) ? (action as OrderLogAction) : actionFaceOf(action).key)

/** The action's words: `change-log:action.<KEY>`. */
export const actionWordKeyOf = (action: string): string => `action.${actionKeyOf(action)}`

/**
 * owr-s2-29 (look round 3, S2-21 Today › Last changes; prototype office.js:51 `l.what` + ui.js `fromTo`, core.js `log({ what })`): WHAT
 * changed, as the design names it — a noun, the from → to beside it ("Status · Draft → Sent", "Basket · Packing → Ready to ship",
 * "Promised date", "Who sees it on the floor"), never the action's past tense ("Sent", "Floor restriction changed"): `change-log:what.<KEY>`.
 */
export const whatWordKeyOf = (action: string): string => `what.${actionKeyOf(action)}`

/**
 * owr-b-35 (35.b5; S2 look round 7 M-48, shared-asks 2026-12-01 08:55; prototype js/rec.js:575 storiesTable `<b>${esc(s.what)}</b>`: the
 * nouns "Status", "Design", "Promised date"): WHAT changed, in the log's own rows — the design's noun (`what.<KEY>`) when the row says its
 * before → after; a row the server sends with neither keeps its action's words ("At our warehouse", "Files downloaded", "Changed on the
 * floor"): a noun alone would say nothing. An action the domain does not name (OTHER) between two states is the order's status
 * (`kind.status`, "Status"), as the design's rows name it.
 */
export function whatKeyOfRow(row: Pick<LogRow, 'action' | 'from' | 'to'>): string {
  if (!row.from && !row.to) return actionWordKeyOf(row.action)
  const key = actionKeyOf(row.action)
  return key === 'OTHER' && (row.from?.kind === 'LIFE' || row.to?.kind === 'LIFE') ? 'kind.status' : `what.${key}`
}

/** owr-b-35 (35.b5; prototype rec.js:575, the design's rows name no order number): the part a row is about — never the order itself. */
export const partLabelOf = (subject: LogRow['subject']): string | null => (subject.kind === 'ORDER' ? null : subject.label)

/** The subject's words before its label (`subject.<KIND>`: "Line", "Shipment", "Basket" …), or none for the order itself. */
export function subjectKeyOf(subject: LogRow['subject']): string | null {
  return ['LINE', 'SHIPMENT', 'FILE', 'BASKET', 'REQUEST'].includes(subject.kind) ? `subject.${subject.kind}` : null
}

/** A calendar day (`YYYY-MM-DD`, written at noon UTC so no zone moves it) or an instant, as the day to write. */
export const dayValueOf = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value)

// ---- the room ---------------------------------------------------------------------------------------------------------------------

/** From this room (CSS px of the part's own box) the log is a table; under it a list (change-log.css says the same, in @container). */
export const CHANGE_LOG_WIDE_PX = 720

/** The form the part takes in a room of `width` px: a table (owr-b-35: when · what · before → after · why · who) or a list (a phone, a narrow page). */
export const changeLogFormOf = (width: number): 'table' | 'list' => (width >= CHANGE_LOG_WIDE_PX ? 'table' : 'list')

// ---- the reads' states ------------------------------------------------------------------------------------------------------------

/** The log's state: its rows, the first read, the next page ("Load more"). */
export interface ChangeLogState {
  readonly rows: readonly LogRow[]
  readonly status: 'reading' | 'ready' | 'failed'
  /** `none`: every row is here; `idle`: a next page exists; `reading` / `failed`: the next page's read. */
  readonly more: 'none' | 'idle' | 'reading' | 'failed'
  readonly cursor: string | null
}

export const CHANGE_LOG_START: ChangeLogState = Object.freeze({ rows: [], status: 'reading', more: 'none', cursor: null })

/** A page answered: its rows after the ones already here (a row already here is not drawn twice), and whether more exist. */
export function withPage(state: ChangeLogState, page: LogPage, first: boolean): ChangeLogState {
  const here = first ? [] : state.rows
  const seen = new Set(here.map((row) => row.id))
  return { rows: [...here, ...page.rows.filter((row) => !seen.has(row.id))], status: 'ready', more: page.nextCursor ? 'idle' : 'none', cursor: page.nextCursor }
}

// ---- owr-s2-5 → owr-s2-3: the prototype's short time of a change ------------------------------------------------------------------

/**
 * The prototype's short time of a change ("26/11 07:40", fmtT): day/month and the 24-hour time, in the site's zone — Today's "Last
 * changes" (the office) and the portal List's "Last news". Pure (lib/i18n's formatters).
 */
export function shortWhenOf(at: string, locale: Locale, timeZone: string = pageTimeZone()): string {
  const day = new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone, day: '2-digit', month: '2-digit' }).format(new Date(at))
  return `${day} ${formatTime(at, { locale, timeZone })}`
}

// ---- owr-s2-17 (look M-7 / M-119; prototype rec.js storiesTable `CHG_KINDS`: All · Asks · Lines · Dates · Design · Status) -----------
/** The kinds a "What changed" list filters by (the design's chips), "all" first. */
export const CHANGE_KINDS = ['all', 'asks', 'lines', 'dates', 'design', 'status'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

const KIND_OF_KEY: Readonly<Partial<Record<OrderLogAction, Exclude<ChangeKind, 'all'>>>> = {
  CHANGE_ACCEPTED: 'asks',
  // s2-lines-tabs: the new lines the customer asks for after Confirm.
  LINE_ASKED: 'asks',
  LINE_ASK_CHANGED: 'asks',
  LINE_ASK_WITHDRAWN: 'asks',
  LINE_ASK_CONFIRMED: 'asks',
  LINE_ASK_REFUSED: 'asks',
  // What we asked the customer, and what became of it.
  CUSTOMER_ASKED: 'asks',
  CUSTOMER_ANSWERED: 'asks',
  CUSTOMER_SAID_YES: 'asks',
  CUSTOMER_SAID_YES_CHANGES: 'asks',
  CUSTOMER_SAID_NO: 'asks',
  CUSTOMER_YES_WRITTEN: 'asks',
  CUSTOMER_NO_WRITTEN: 'asks',
  CUSTOMER_ANSWER_TAKEN_BACK: 'asks',
  CUSTOMER_ANSWER_COUNTS: 'asks',
  QUESTION_TAKEN_BACK: 'asks',
  DRAFT_CHANGED: 'lines',
  DRAFT_DELETED: 'lines',
  DRAFT_BROUGHT_BACK: 'lines',
  LINES_ADDED: 'lines',
  LINE_CHANGED: 'lines',
  LINE_TAKEN_OUT: 'lines',
  LINE_PUT_BACK: 'lines', // s2-sent-lines
  PEOPLE_CHANGED: 'lines',
  PRICES_TAKEN: 'lines',
  PIECES_CHANGED: 'lines',
  LINES_CLOSED: 'lines',
  LINES_REOPENED: 'lines',
  CHARGE_ADDED: 'lines',
  PROMISE_MOVED: 'dates',
  FILE_ADDED: 'design',
  ARTWORK_SHARED: 'design',
  PICTURE_SET: 'design',
  DESIGN_ON_FLOOR: 'design',
}

/** The kind of a row's action (the design's `kindOf`): its lines, its dates, its design and files, an ask answered, else its status. */
export function changeKindOf(action: string): Exclude<ChangeKind, 'all'> {
  const key = actionKeyOf(action)
  return KIND_OF_KEY[key] ?? (key.startsWith('FILE_') ? 'design' : 'status')
}
// ---- end owr-s2-17

// ---- owr-s2-28 step 7 (look M-7; P/rec.js changeStories `[...asks, ...logs].sort((a, b) => b.t - a.t)`) ----------------------------
/** A row's kind for the chips: a story is an ask; an audit line by its action (changeKindOf). */
export const rowKindOf = (row: Pick<LogRow, 'action' | 'story'>): Exclude<ChangeKind, 'all'> => (row.story ? 'asks' : changeKindOf(row.action))

/**
 * The log with the host's stories (the customer's asks): newest first; with stories given, the audit's "Change accepted" lines go — the
 * ask's own story says its answer (ONE story per ask). No stories: the rows as read.
 */
export function withStories(rows: readonly LogRow[], stories: readonly LogRow[]): readonly LogRow[] {
  if (stories.length === 0) return rows
  const time = (row: LogRow) => Date.parse(row.at) || 0
  return [...stories, ...rows.filter((row) => actionKeyOf(row.action) !== 'CHANGE_ACCEPTED')].sort((a, b) => time(b) - time(a))
}
// ---- end owr-s2-28 step 7
