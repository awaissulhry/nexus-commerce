import { APPROVAL_FILTERS } from '@nexus/factory-domain/views/filters/lists/home' // N33
import { readTerm, rowTest, type RowValues } from '@nexus/factory-domain/views/filters/spec'
import { termOfAddress, withoutField, withOlder } from '../../../list-frame/filters/model'
import type { ApprovalRow } from '../../sales/quotes/api'
import type { TodayItem } from '../today/model'
import type { TaskRow } from './api'
// F-PR-08: a customer's requests, a source of their own (one row per request, one per batch).
import { leadOf, namesGroup, REQUEST_INBOX_KIND, type RequestGroup } from './requests/model'
// F-SA-245: a work-order change waiting (B-SA-044's Today row) opens its decide window here.
import { changeIdOfRow } from './work-order-changes/model'
import { formatBareMoney, formatMoney } from '../../../lib/i18n/format'
// FR-6 (R2 #11): what an opened id is, said by its door (`&as=`).
import { OPEN_KIND_PARAM, openKindOf, type OpenKind } from '../../../lib/approvals/open-kind'
import { pageDayOf } from '../../../lib/i18n/clock'

/**
 * Home › Approvals in depth (B-W2b-307; PLT-085; design home.approvals): ONE inbox for every request that needs a yes, in
 * ONE filter model. Three sources, each read with the person's own rights:
 *
 *   task        the approval engine's requests (B-W2b-282, `GET /approvals/tasks`): decided here — the review, the
 *               signature its rule asks, Approve N over requests of one kind
 *   quote       W1's quote approvals (`GET /sales/quote-approvals`): decided here, as in W1
 *   attention   every other kind of approval Today knows (`GET /home/today?category=APPROVAL`): change orders, SMV changes,
 *               inspection plan versions, NCR decisions, portal requests, suppliers' changes … — decided on their own page
 *               (the row opens it)
 *   request     F-PR-08: a customer's requests (`GET /production/brand-requests?status=WAITING`, B-PR-26): answered in the review
 *               window here (`?open=<request id>`; a customer's batch is one row, `?open=<batch id>`); Today's rows of that kind
 *               give way to them once read
 *
 * The tiles: Waiting for me · Overdue (past its time) · Asked by me · Decided in the last 7 days. The filters: the bar (N33) and
 * words, kept in the address (`?view=&f=&q=&changed=1&open=`; an older `?kind=` is read into the bar). Pure, so the tests hold it.
 */

export const INBOX_VIEWS = ['waiting', 'overdue', 'mine', 'decided'] as const
export type InboxView = (typeof INBOX_VIEWS)[number]

export const inboxViewOf = (asked: string | null | undefined): InboxView => ((INBOX_VIEWS as readonly string[]).includes(asked ?? '') ? (asked as InboxView) : 'waiting')

/** The attention kinds read from another source here (the quotes' own route, the engine's own list). */
export const OWN_SOURCES: ReadonlySet<string> = new Set(['QUOTE_APPROVAL', 'APPROVAL_TASK'])

// F-PR-08: `request` — a customer's request (or a batch of them), answered in the review window here.
export type InboxSource = 'task' | 'quote' | 'attention' | 'request'

export interface InboxRow {
  /** Unique in the list: `task:<id>`, `quote:<id>`, or Today's row key. */
  readonly key: string
  readonly source: InboxSource
  /** The engine's kind (PURCHASE_ORDER …), QUOTE_APPROVAL, or the attention kind (CHANGE_ORDER …). */
  readonly kind: string
  /** Since when it waits (or was asked). */
  readonly since: string
  /** Its time to decide: an instant (a request's rule) or a day (Today's due), or null. */
  readonly due: string | null
  readonly overdue: boolean
  readonly companyId: string | null
  /** Where its record opens (with the company prefix): a request's subject, a quote, Today's row's own page. */
  readonly href?: string | null
  readonly task?: TaskRow
  readonly quote?: ApprovalRow
  readonly item?: TodayItem
  /** F-PR-08: a customer's request, or the waiting requests of one batch (one customer, one kind). */
  readonly request?: RequestGroup
}

export const taskRow = (task: TaskRow): InboxRow => ({ key: `task:${task.id}`, source: 'task', kind: task.kind, since: task.requestedAt, due: task.dueAt, overdue: task.status === 'PENDING' && task.overdue, companyId: task.companyId, task })

export const quoteRow = (quote: ApprovalRow): InboxRow => ({ key: `quote:${quote.id}`, source: 'quote', kind: 'QUOTE_APPROVAL', since: quote.askedAt, due: null, overdue: false, companyId: quote.companyId, quote })

export const attentionRow = (item: TodayItem): InboxRow => ({
  key: item.key,
  source: 'attention',
  kind: item.kind,
  since: item.since,
  due: item.due?.date ?? null,
  overdue: item.due !== null && item.due.days < 0,
  companyId: item.companyId,
  item,
})

// ---- F-PR-08 (production plan §5 "Home › Approvals: the one place brand requests are answered"): the customer request source ----
/**
 * A customer's request as an inbox row: since its oldest request was asked; no due time (the customer waits from the ask); the kind
 * of every customer request is Today's ORDER_CHANGE_REQUEST, so the Overview tile's `?kind=ORDER_CHANGE_REQUEST` filters to them.
 */
export const requestRow = (group: RequestGroup): InboxRow => {
  const lead = leadOf(group)
  return { key: `request:${group.openId}`, source: 'request', kind: REQUEST_INBOX_KIND, since: lead.askedAt, due: null, overdue: false, companyId: lead.companyId, request: group }
}

/** What a listed row the address names opens as (a request of a batch's group opens alone), or null when no row names it. */
// F-SA-245: `change` — a work-order change's row (Today's WORK_ORDER_CHANGE, its change id in the row's key).
export function listedTarget(rows: readonly InboxRow[], openId: string): 'quote' | 'task' | 'request' | 'batch' | 'change' | null {
  for (const row of rows) {
    if (row.quote?.id === openId) return 'quote'
    if (row.task?.id === openId) return 'task'
    const named = row.request ? namesGroup(row.request, openId) : null
    if (named) return named
    if (changeIdOfRow(row) === openId) return 'change'
  }
  return null
}
// ---- end F-PR-08

/** The id the address opens (`?open=`): a request's or a quote approval's id; Today's rows open their own page. */
// F-PR-08: a customer's request its id, a batch's group the batch's id.
// F-SA-245: a work-order change's Today row its change's id (decided in its window here; the Record column still opens the work order).
export const openIdOf = (row: InboxRow): string | null => row.task?.id ?? row.quote?.id ?? row.request?.openId ?? changeIdOfRow(row) ?? null

/**
 * The rows of a view, oldest first for the queue (waiting, overdue), newest first for my requests and the decided.
 * F-PR-08: `requests` — the customer requests read (null: not read; Today's customer request rows then stay, opening their order);
 * once read, Today's rows of that kind are theirs (never listed twice). They wait for me: listed in the waiting view only.
 */
export function rowsOf(view: InboxView, sources: { readonly tasks: readonly TaskRow[]; readonly quotes: readonly ApprovalRow[]; readonly items: readonly TodayItem[]; readonly requests?: readonly RequestGroup[] | null }): InboxRow[] {
  const read = sources.requests ?? null
  const items = view === 'waiting' || view === 'overdue' ? sources.items.filter((item) => !OWN_SOURCES.has(item.kind) && (read === null || item.kind !== REQUEST_INBOX_KIND)).map(attentionRow) : []
  const requests = view === 'waiting' && read ? read.map(requestRow) : []
  const rows = [...sources.tasks.map(taskRow), ...sources.quotes.map(quoteRow), ...items, ...requests].filter((row) => view !== 'overdue' || row.overdue)
  const oldest = view === 'waiting' || view === 'overdue'
  return rows.sort((a, b) => (oldest ? a.since.localeCompare(b.since) : b.since.localeCompare(a.since)) || (a.key < b.key ? -1 : 1))
}

export interface InboxFilter {
  /** N33: the filter bar. */
  readonly f: string
  /** Words in the request, its record or who asked. */
  readonly q: string
  /** Only the requests that changed since they were asked (the notice's link). */
  readonly changed: boolean
}

// ---- N33: the filter bar ------------------------------------------------------------------------------------------------------
/** Who asked, as one choice of the bar: a person, every floor worker as one (their names are not shown here), a customer for its requests. */
export function askerOf(row: InboxRow): { readonly id: string; readonly name: string | null; readonly me: boolean; readonly worker: boolean } | null {
  if (row.task) return row.task.requester.kind === 'WORKER' ? { id: 'WORKER', name: null, me: false, worker: true } : { id: row.task.requester.id, name: row.task.requester.name, me: row.task.requester.me, worker: false }
  if (row.quote?.askedBy?.id) return { id: row.quote.askedBy.id, name: row.quote.askedBy.name, me: row.quote.askedBy.you, worker: false }
  if (row.request) return { id: leadOf(row.request).party.id, name: leadOf(row.request).party.name, me: false, worker: false }
  return null
}
export const stateOf = (row: InboxRow): string => row.task?.status ?? row.quote?.status ?? 'PENDING'

const INBOX_VALUES: RowValues<typeof APPROVAL_FILTERS, InboxRow> = {
  kind: (row) => row.kind,
  state: stateOf,
  askedBy: (row) => askerOf(row)?.id,
  since: (row) => dayOf(row.since),
  due: (row) => ({ day: row.due === null ? null : dayOf(row.due), open: stateOf(row) === 'PENDING' }),
  company: (row) => row.companyId,
}
const dayOf = (at: string): string => (at.length === 10 ? at : pageDayOf(at))

/** What a view says itself is not asked in its bar: the waiting ones are all waiting, the overdue ones past their time. */
export const VIEW_SAYS: Readonly<Record<InboxView, readonly string[]>> = Object.freeze({ waiting: ['state'], overdue: ['state', 'due'], mine: [], decided: [] })
/** The bar's term under another tile: what that tile says itself goes out. */
export const termUnder = (view: InboxView, f: string): string => VIEW_SAYS[view].reduce(withoutField, f)

/** The rows under the filter. `text` is the row's words as the screen says them (the sentence, the record, who asked). */
export function filterRows(rows: readonly InboxRow[], filter: InboxFilter, text: (row: InboxRow) => string, today: string = pageDayOf(new Date())): InboxRow[] {
  const needle = filter.q.trim().toLocaleLowerCase()
  const passes = filter.f ? rowTest<typeof APPROVAL_FILTERS, InboxRow>(APPROVAL_FILTERS, readTerm(APPROVAL_FILTERS, filter.f, () => true).asks, INBOX_VALUES, today) : () => true
  return rows.filter((row) => passes(row) && (!filter.changed || row.task?.recheck === 'CHANGED') && (needle === '' || text(row).toLocaleLowerCase().includes(needle)))
}

// ---- deciding --------------------------------------------------------------------------------------------------------------

/**
 * Why the person may not decide the row here now (a `held.` key of approvals-depth), or null. In order: decided on its own
 * page, not waiting, their own request (four eyes, the Owner included), changed since asked, gone, not theirs to decide,
 * offline, busy.
 */
export function heldOf(row: InboxRow, state: { readonly offline: boolean; readonly busy: boolean }): string | null {
  // F-SA-245: a work-order change is decided in its own window here (never ticked for Approve N).
  if (row.source === 'attention') return changeIdOfRow(row) ? 'inbox.held.changeAlone' : 'inbox.held.ownPage'
  // F-PR-08: a customer's request is answered in its window, each answer held there with its own reason (requests/model answerHeld).
  if (row.task) {
    const task = row.task
    if (task.status !== 'PENDING') return 'inbox.held.notWaiting'
    // Their own ask: the server lets the yes through only for a person who is alone in the company, and where that is switched on.
    if (task.requester.me && !task.approve.allowed) return 'inbox.held.own'
    // A changed or gone request is refused by the engine whoever decides it (its `approve` says so too): said first.
    if (task.recheck === 'CHANGED') return 'inbox.held.changed'
    if (task.recheck === 'GONE') return 'inbox.held.gone'
    if (!task.approve.allowed) return 'inbox.held.notYours'
  }
  if (row.quote) {
    const quote = row.quote
    if (quote.status !== 'PENDING') return 'inbox.held.notWaiting'
    if (quote.held === 'OWN_REQUEST') return 'inbox.held.own'
    if (quote.held === 'OWN_COST') return 'inbox.held.ownCost'
    if (!quote.mayDecide) return quote.held === 'NEEDS_MARGIN' ? 'inbox.held.needsMargin' : 'inbox.held.notYours'
  }
  if (state.offline) return 'inbox.held.offline'
  if (state.busy) return 'inbox.held.busy'
  return null
}

/**
 * Whether the row may be ticked for Approve N, and why not (a key): one the person may decide here now, with no signature
 * meaning (design: "Releases are signed one by one").
 */
export function selectHeld(row: InboxRow, state: { readonly offline: boolean; readonly busy: boolean }): string | null {
  const held = heldOf(row, { offline: false, busy: false })
  if (held) return held
  if (row.task && row.task.signatureMeaning !== null) return 'inbox.held.signedOneByOne'
  if (row.task && row.task.requireStepUp) return 'inbox.held.codeOneByOne'
  // F-PR-08: never ticked for Approve N: a customer's request is answered in its window (a batch there: Accept all, each re-checked).
  if (row.request) return 'inbox.held.answerAlone'
  // F-CQ-204 (Q1-B14): Approve N keeps engine tasks only — a ticked quote was dropped in silence. A quote is decided in its own window.
  if (row.quote) return 'inbox.held.quoteAlone'
  return state.offline ? 'inbox.held.offline' : null
}

/** Approve N is held unless every ticked row is of one kind (design: "bulk Approve N only for the same kind"). */
export function bulkHeld(rows: readonly InboxRow[]): string | null {
  if (rows.length === 0) return 'inbox.held.pickSome'
  return new Set(rows.map((row) => row.kind)).size === 1 ? null : 'inbox.held.oneKind'
}

/** After a decision: the next request that opens a review here, else the one before, else none. */
export function nextReview(rows: readonly InboxRow[], decided: string): string | null {
  const ids = rows.map(openIdOf).filter((id): id is string => id !== null)
  const index = ids.indexOf(decided)
  if (index < 0) return ids[0] ?? null
  return ids[index + 1] ?? ids[index - 1] ?? null
}

// ---- the tiles -------------------------------------------------------------------------------------------------------------

export interface InboxCounts {
  readonly waiting: number | null
  readonly overdue: number | null
  readonly mine: number | null
  readonly decided: number | null
}

/**
 * Each tile's number from its sources (null: a source not read yet, shown as "—", never 0): the engine's tiles, the quotes'
 * counts, and Today's approvals of the other kinds (counted on the rows read with `category=APPROVAL`, at most 200).
 */
export function countsOf(sources: {
  readonly tasks: Readonly<Record<'WAITING_FOR_ME' | 'OVERDUE' | 'ASKED_BY_ME' | 'DECIDED_7_DAYS', number>> | null
  readonly quotes: { readonly waiting: number; readonly mine: number; readonly decided: number } | null
  readonly today: { readonly items: readonly Pick<TodayItem, 'kind' | 'due'>[] } | null
  /** F-PR-08: the customer requests waiting for me, as rows (a batch one); null: not read yet. */
  readonly requests?: { readonly rows: number } | null
  /** Which sources this person reads at all (a source they may not read counts 0). */
  readonly reads: { readonly tasks: boolean; readonly quotes: boolean; readonly today: boolean; readonly requests?: boolean }
}): InboxCounts {
  const part = <T,>(reads: boolean, value: T | null, pick: (value: T) => number): number | null => (!reads ? 0 : value === null ? null : pick(value))
  const sum = (...parts: (number | null)[]) => (parts.some((value) => value === null) ? null : parts.reduce<number>((total, value) => total + (value ?? 0), 0))
  // F-PR-08: once the customer requests are read (their own source), Today's rows of that kind are not counted again.
  const requestsRead = (sources.reads.requests ?? false) && sources.requests !== null && sources.requests !== undefined
  const other = (kind: string) => !OWN_SOURCES.has(kind) && (!requestsRead || kind !== REQUEST_INBOX_KIND)
  // Today's approvals of the other kinds, as read (`category=APPROVAL`; its tiles' byKind counts every category).
  const others = (items: readonly Pick<TodayItem, 'kind'>[]) => items.filter((item) => other(item.kind)).length
  return {
    waiting: sum(
      part(sources.reads.tasks, sources.tasks, (tiles) => tiles.WAITING_FOR_ME),
      part(sources.reads.quotes, sources.quotes, (counts) => counts.waiting),
      part(sources.reads.today, sources.today, (today) => others(today.items)),
      part(sources.reads.requests ?? false, sources.requests ?? null, (requests) => requests.rows),
    ),
    overdue: sum(
      part(sources.reads.tasks, sources.tasks, (tiles) => tiles.OVERDUE),
      part(sources.reads.today, sources.today, (today) => today.items.filter((item) => other(item.kind) && item.due !== null && item.due.days < 0).length),
    ),
    mine: sum(part(sources.reads.tasks, sources.tasks, (tiles) => tiles.ASKED_BY_ME), part(sources.reads.quotes, sources.quotes, (counts) => counts.mine)),
    decided: sum(part(sources.reads.tasks, sources.tasks, (tiles) => tiles.DECIDED_7_DAYS), part(sources.reads.quotes, sources.quotes, (counts) => counts.decided)),
  }
}

// ---- the address -----------------------------------------------------------------------------------------------------------

export interface InboxControls extends InboxFilter {
  readonly view: InboxView
  readonly open: string | null
  /** FR-6 (R2 #11): what the opened id is, when its door said it (`&as=`); kept only with that id. */
  readonly opens?: OpenKind | null
}

export function controlsOf(params: { get(name: string): string | null } | null | undefined): InboxControls {
  const open = params?.get('open') || null
  const opens = open ? openKindOf(params?.get(OPEN_KIND_PARAM)) : null
  return {
    view: inboxViewOf(params?.get('view')),
    f: withOlder(APPROVAL_FILTERS, termOfAddress(params), { kind: params?.get('kind') }),
    q: params?.get('q') ?? '',
    changed: params?.get('changed') === '1',
    open,
    ...(opens ? { opens } : {}),
  }
}

export function inboxAddress(controls: InboxControls): string {
  const query = new URLSearchParams()
  if (controls.view !== 'waiting') query.set('view', controls.view)
  if (controls.f) query.set('f', controls.f)
  if (controls.q.trim()) query.set('q', controls.q.trim())
  if (controls.changed) query.set('changed', '1')
  if (controls.open) query.set('open', controls.open)
  if (controls.open && controls.opens) query.set(OPEN_KIND_PARAM, controls.opens)
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** FR-6: the controls after a change — another id opened (or the review closed) drops what the old id was. */
export const nextControls = (current: InboxControls, next: Partial<InboxControls>): InboxControls => ({ ...current, ...(next.open !== undefined && next.open !== current.open ? { opens: null } : {}), ...next })

// ---- FR-6 (fix round 21 Dec, R2 #11): an opened id is asked once, as what it is ---------------------------------------------

/**
 * Whether the page asks the API what an opened id is now, and as what (null: it does not ask). Never while the inbox reads —
 * not loaded yet, or the address's view not read yet: a tile pressed draws the new view from the old view's rows for one render,
 * where the open id is not listed —, never for a listed row, an id asked already, or a window kept open (a customer request after
 * Accept). Then: the kind its door said (`as=`); else the kind it was listed as before it left the list (one read: a task decided
 * here, by someone else, or a view where it is not); a quote that left the list is not asked at all (it has no read by its id: its
 * next opens, or its window closes); else `kind: null`, the old order (an old or typed address).
 */
export function probePlan(state: {
  readonly openId: string | null
  /** The rows are there (`rows !== null`). */
  readonly loaded: boolean
  /** The view the address asks, and the view the rows were read for (null: none read yet). */
  readonly view: InboxView
  readonly readView: InboxView | null
  readonly listed: string | null
  /** The id was asked already (`probed?.id === openId`). */
  readonly asked: boolean
  readonly target: string | null
  /** What the door said (`as=`). */
  readonly hint: OpenKind | null
  /** What the id was listed as, the last time it was listed. */
  readonly remembered: OpenKind | null
}): { readonly kind: OpenKind | null } | null {
  if (!state.openId || !state.loaded || state.readView !== state.view || state.listed !== null || state.asked || state.target !== null) return null
  if (state.hint) return { kind: state.hint }
  if (state.remembered === 'quote') return null
  return { kind: state.remembered }
}

// ---- values in words --------------------------------------------------------------------------------------------------------

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** An enum's code ("DRAFT", "CREDIT_ONLY"): the API words it; never shown as it is. */
const CODE_TEXT = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/

/**
 * A fact's or a change's value as text when the API sent no words for it (an older answer): yes / no, a number or typed words as
 * they came, a list joined; nothing: "—". FR-6 (fix round 21 Dec, R4 D): never JSON, an id or a bare code — those read
 * `words.notShown` ("A detail not shown here" / "Un dato non mostrato qui"); the API's words (`toWords`, `words` …) come first.
 */
export function valueText(value: unknown, words: { readonly yes: string; readonly no: string; readonly notShown: string }): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? words.yes : words.no
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : words.notShown
  if (Array.isArray(value)) {
    const parts = value.map((entry) => valueText(entry, words))
    return parts.includes(words.notShown) ? words.notShown : parts.join(', ')
  }
  if (typeof value !== 'string') return words.notShown
  const text = value.trim()
  if (UUID_TEXT.test(text) || CODE_TEXT.test(text) || /^[[{]/.test(text)) return words.notShown
  return text
}

/** FR-6: a value as the reader reads it — the API's words in the reader's language, else valueText's safe text. */
export const shownValue = (said: { readonly en: string; readonly it: string } | null | undefined, value: unknown, locale: string, words: Parameters<typeof valueText>[1]): string =>
  said ? (locale === 'it' ? said.it : said.en) : valueText(value, words)

/** A request's money fact for the Amount column: the first fact with a grain the reader was given, with the currency fact. */
export function amountOf(task: Pick<TaskRow, 'facts'>): { readonly value: string; readonly currency: string | null } | null {
  const money = task.facts.find((fact) => fact.grain !== null && fact.value !== null && fact.value !== undefined)
  if (!money) return null
  const currency = task.facts.find((fact) => fact.field === 'currency')?.value
  return { value: String(money.value), currency: typeof currency === 'string' ? currency : null }
}

/** A decimal amount ("6000.5") with its currency in the person's language; without a currency the number alone. */
export function decimalMoney(value: string, currency: string | null, locale: 'it' | 'en'): string {
  const number = Number(value)
  if (!Number.isFinite(number)) return value
  return currency ? formatMoney(number, currency, locale) : formatBareMoney(number, locale, { maximumFractionDigits: 4 }) // N18: noted, so the eye hides it
}

// ---- refusals -------------------------------------------------------------------------------------------------------------

/** The approval engine's refusal code of an API error (`refusal/STALE` → STALE), or null. */
export function refusalOf(error: { readonly issues?: readonly { readonly path?: unknown }[] } | null | undefined): string | null {
  for (const issue of error?.issues ?? []) {
    const path = typeof issue.path === 'string' ? issue.path : Array.isArray(issue.path) ? issue.path.join('.') : ''
    if (path.startsWith('refusal/')) return path.slice('refusal/'.length)
  }
  return null
}

/** The refusals this page words itself (approvals-depth `refusal.<code>`); another code reads as a generic refusal. */
export const KNOWN_REFUSALS: ReadonlySet<string> = new Set(['STALE', 'SUBJECT_GONE', 'NOT_PENDING', 'OWN_REQUEST', 'NOT_APPROVER', 'NO_KIND', 'NOT_REQUESTER'])

/** A decision's failure as a notice key of approvals-depth, and whether the inbox reads again (a changed or gone request). */
export function decisionProblem(error: { readonly kind?: string; readonly issues?: readonly { readonly path?: unknown }[] } | null | undefined): { readonly key: string; readonly reload: boolean } {
  const refusal = refusalOf(error)
  if (refusal) return { key: KNOWN_REFUSALS.has(refusal) ? `refusal.${refusal}` : 'refusal.other', reload: true }
  switch (error?.kind) {
    case 'step_up':
      return { key: 'sign.codeAgain', reload: false }
    case 'conflict':
      return { key: 'refusal.moved', reload: true }
    case 'forbidden':
    case 'invalid':
    case 'unavailable':
    case 'rate_limited':
    case 'signed_out':
      return { key: `problem.${error.kind}`, reload: false }
    default:
      return { key: 'problem.internal', reload: false }
  }
}

/** The engine's tile a view reads. */
export const TILE_OF: Readonly<Record<InboxView, 'WAITING_FOR_ME' | 'OVERDUE' | 'ASKED_BY_ME' | 'DECIDED_7_DAYS'>> = Object.freeze({ waiting: 'WAITING_FOR_ME', overdue: 'OVERDUE', mine: 'ASKED_BY_ME', decided: 'DECIDED_7_DAYS' })
