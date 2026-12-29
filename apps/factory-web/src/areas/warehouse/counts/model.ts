import type { Tone } from '@nexus/ui/primitives'
import { PERIOD_LOCK_ISSUES } from '@nexus/factory-domain/accounting/periods'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { keptOnFailure } from '../../../shell/live/bus'
import { isEveryCustomerRefusal } from '../../production/_shared/customer/model'
import type { CountLine, CountQuery, CountRecord, CountRow, CountStatus, CountTiles } from './api'
import type { CellSave } from './view-model'
// N33: the filter bar above the list.
import { COUNT_FILTERS } from '@nexus/factory-domain/views/filters/lists/warehouse'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model'
import { pageTimeZone } from '../../../lib/i18n/clock'
import { quantityInField, readQuantity, readTwoWays } from '../../../lib/typed-quantity'

/**
 * Warehouse › Counts (SCR-132) — the pure rules of the list, the count record and its dialogs: what this person may do
 * (permissions and the cost grain), the saved rows and the address, the next step of a count and why it is held (in our
 * words from the record's codes and figures, never the API's English), how a typed count is read, how a refused write is
 * said, and the CSV of the selection. The words live in `messages/<locale>/warehouse-counts.json`.
 */

// B-W2b-320: `warehouse-lots-counts` holds the W2b parts' words (schedules, freeze, frozen lines, blocked places).
export const COUNTS_NAMESPACES = ['warehouse-counts', 'stock', 'lists', 'warehouse-lots-counts'] as const

// ---- abilities -------------------------------------------------------------------------------------------------------------

export interface CountsCan {
  view: boolean
  manage: boolean
  approve: boolean
  signOff: boolean
  /** Applying the differences posts COUNT moves: inventory.adjust. */
  apply: boolean
  /** The cost grain: the differences' value, unit costs, the valued list. */
  cost: boolean
  /** Choosing what to count in New count / Found stock: B-W2b-15, the count's own item search (materials and finished garments: inventory.counts.view). */
  materials: boolean
  /** Choosing a lot or hide (Lots & traceability, Hides) and opening Movements. */
  stock: boolean
  locations: boolean
  /** The frozen valued list's files. */
  files: boolean
  /** B-W2b-15: the count's thread, files and history (threads.read); B-TH-264: docked beside every tab, none without it. */
  threads: boolean
}

export function countsCan(permissions: readonly string[]): CountsCan {
  const held = new Set(permissions)
  return {
    view: held.has('inventory.counts.view'),
    manage: held.has('inventory.counts.manage'),
    approve: held.has('inventory.counts.approve'),
    signOff: held.has('inventory.counts.signoff'),
    apply: held.has('inventory.adjust'),
    cost: held.has('money.cost'),
    materials: held.has('inventory.counts.view'),
    stock: held.has('inventory.stock.view'),
    locations: held.has('inventory.locations.view'),
    files: held.has('files.read'),
    threads: held.has('threads.read'),
  }
}

// ---- the list: saved rows, the address, the tiles ------------------------------------------------------------------------

export const LIST_VIEWS = ['open', 'drafts', 'counting', 'waiting', 'toApply', 'yearEnd', 'applied', 'signedOff', 'cancelled', 'all'] as const
export type ListView = (typeof LIST_VIEWS)[number]

export const isListView = (value: string | null | undefined): value is ListView => !!value && (LIST_VIEWS as readonly string[]).includes(value)
export const listViewOf = (value: string | null | undefined): ListView => (isListView(value) ? value : 'open')

/**
 * A saved row → the API's own filter: "Waiting for approval" = submitted and over the limit; "To apply" = approved, or
 * submitted under the limit (B-W2b-15: the API's `view`); `keep` stays for a row the API cannot say.
 */
export function viewQuery(view: ListView): { query: CountQuery; keep: (row: CountRow) => boolean } {
  const all = () => true
  switch (view) {
    case 'open':
      return { query: { open: true }, keep: all }
    case 'drafts':
      return { query: { status: 'DRAFT' }, keep: all }
    case 'counting':
      return { query: { status: 'COUNTING' }, keep: all }
    // B-W2b-15: the API filters these two as the tiles count them (no short page any more).
    case 'waiting':
      return { query: { view: 'waitingApproval' }, keep: all }
    case 'toApply':
      return { query: { view: 'toApply' }, keep: all }
    case 'yearEnd':
      return { query: { kind: 'YEAR_END', open: true }, keep: all }
    case 'applied':
      return { query: { status: 'APPLIED' }, keep: all }
    case 'signedOff':
      return { query: { status: 'SIGNED_OFF' }, keep: all }
    case 'cancelled':
      return { query: { status: 'CANCELLED' }, keep: all }
    default:
      return { query: {}, keep: all }
  }
}

/** The tiles (design cn-metrics, each a saved row): counting, waiting for approval, to apply, the year-end inventory. */
export const TILES: ReadonlyArray<{ id: 'counting' | 'waiting' | 'toApply' | 'yearEnd'; view: ListView; count: (tiles: CountTiles) => number }> = [
  { id: 'counting', view: 'counting', count: (tiles) => tiles.counting },
  { id: 'waiting', view: 'waiting', count: (tiles) => tiles.waitingApproval },
  { id: 'toApply', view: 'toApply', count: (tiles) => tiles.toApply },
  { id: 'yearEnd', view: 'yearEnd', count: (tiles) => tiles.yearEnd },
]

export interface CountsAddress {
  view: ListView
  q: string
  siteId: string | null
  isNew: boolean
  /** N33: the filter bar's term (`?f=`). */
  f: string
}

export function addressOf(params: { get(name: string): string | null } | null): CountsAddress {
  return {
    view: listViewOf(params?.get('view')),
    q: params?.get('q') ?? '',
    siteId: params?.get('site') || null,
    isNew: params?.get('new') === '1',
    f: termOfAddress(params),
  }
}

/** N33: the bar beside the older terms: ONE site stays `?site=` (New count starts with it), ONE state its saved row. */
export const COUNT_BAR = addressBar<typeof COUNT_FILTERS, CountsAddress>(COUNT_FILTERS, {
  single: { site: 'siteId' },
  views: { key: 'view', field: 'status', states: { drafts: 'DRAFT', counting: 'COUNTING', applied: 'APPLIED', signedOff: 'SIGNED_OFF', cancelled: 'CANCELLED' }, all: 'all', base: 'open', excludes: { waiting: ['DRAFT', 'COUNTING', 'APPROVED', 'APPLIED', 'SIGNED_OFF', 'CANCELLED'], toApply: ['DRAFT', 'COUNTING', 'APPLIED', 'SIGNED_OFF', 'CANCELLED'], yearEnd: ['SIGNED_OFF', 'CANCELLED'] } },
})
/** The saved rows that are not one state: the Rows menu's (the states are the bar's). */
export const ROW_VIEWS: readonly ListView[] = ['open', 'waiting', 'toApply', 'yearEnd', 'all']

export function addressText(address: CountsAddress): string {
  const query = new URLSearchParams()
  if (address.view !== 'open') query.set('view', address.view)
  if (address.q.trim()) query.set('q', address.q.trim())
  if (address.siteId) query.set('site', address.siteId)
  if (address.f) query.set('f', address.f)
  if (address.isNew) query.set('new', '1')
  const text = query.toString()
  return text ? `?${text}` : ''
}

export const STATUS_TONE: Readonly<Record<CountStatus, Tone>> = {
  DRAFT: 'neutral',
  COUNTING: 'info',
  SUBMITTED: 'warning',
  APPROVED: 'info',
  APPLIED: 'success',
  SIGNED_OFF: 'success',
  CANCELLED: 'neutral',
}

/** What a count counts, as message keys with values: the whole site, or the location (and under it), material, lot, kind. */
export function scopeParts(scope: CountRow['scope']): Array<{ key: string; params?: Record<string, string> }> {
  const parts: Array<{ key: string; params?: Record<string, string> }> = []
  if (scope.location) parts.push({ key: 'scope.location', params: { code: scope.location.code, name: scope.location.name } })
  if (scope.item) parts.push({ key: 'scope.item', params: { code: scope.item.code, name: scope.item.name } })
  if (scope.lot) parts.push({ key: 'scope.lot', params: { code: scope.lot.code } })
  if (scope.itemKind) parts.push({ key: `itemKind.${scope.itemKind}` })
  return parts.length > 0 ? parts : [{ key: 'scope.site' }]
}

export const COUNT_CSV_COLUMNS = ['number', 'kind', 'status', 'site', 'scope', 'inventoryDate', 'team', 'counted', 'lines', 'differing', 'value', 'currency', 'started', 'submitted', 'applied', 'signedOff'] as const

// ---- the record --------------------------------------------------------------------------------------------------------------

/**
 * B-TH-264 (the rule of picture 38; 08-tabs O-WH-CNT): tabs 4 → 3 — Lines, Differences, Approval. Activity went: the count's thread
 * is docked beside every tab (notes only: a count has no party), its tools in the thread's "⋯" (R-ACT).
 */
export const RECORD_TABS = ['lines', 'differences', 'approval'] as const
export type RecordTab = (typeof RECORD_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity lands on Lines and the record frame opens the thread. */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = { activity: 'lines' }
export const recordTabOf = (value: string | null | undefined): RecordTab => {
  const asked = value ?? ''
  return (RECORD_TABS as readonly string[]).includes(asked) ? (asked as RecordTab) : (MERGED_TABS[asked] ?? 'lines')
}
/** The tab whose body is a wide grid (the counted lines): the docked thread takes one third under 1600 px (PL1, R-18). */
export const isWideTab = (tab: RecordTab): boolean => tab === 'lines' || tab === 'differences'

/** Where a count opens when its address names no tab: what differs, once it waits for a yes or to be written. */
export const firstTabOf = (status: CountRecord['status'] | undefined): RecordTab => (status === 'SUBMITTED' || status === 'APPROVED' ? 'differences' : 'lines')

/** The one who may say yes may write it too: one press does both. */
export const yesWrites = (record: Pick<CountRecord, 'status' | 'approvalRequired' | 'actions'>, can: Pick<CountsCan, 'apply'>): boolean =>
  record.status === 'SUBMITTED' && record.approvalRequired === true && record.actions.approve.allowed && can.apply

/** The band's one primary step for this count now (or none). */
export type NextStep = 'start' | 'submit' | 'approve' | 'apply' | 'signOff' | null
export function nextStep(count: Pick<CountRecord, 'status' | 'kind' | 'approvalRequired'>): NextStep {
  switch (count.status) {
    case 'DRAFT':
      return 'start'
    case 'COUNTING':
      return 'submit'
    case 'SUBMITTED':
      return count.approvalRequired ? 'approve' : 'apply'
    case 'APPROVED':
      return 'apply'
    case 'APPLIED':
      return count.kind === 'YEAR_END' ? 'signOff' : null
    default:
      return null
  }
}

/** Words with their values (a key of `warehouse-counts`, or `stock:<key>`). */
export interface Phrase {
  key: string
  params?: Readonly<Record<string, string | number>>
}

/**
 * Why a step is held, in our words from the record's codes and figures (the API's `actions.<x>.reason` is English and
 * only decides THAT it is held). Null: the step may run.
 */
export function heldPhrase(record: CountRecord, step: Exclude<NextStep, null> | 'edit' | 'cancel' | 'sendBack' | 'record', can: CountsCan, inventoryDate?: string | null): Phrase | null {
  const action = record.actions[step]
  if (action.allowed) return null
  switch (step) {
    case 'start':
      if (record.status !== 'DRAFT') return { key: 'held.notDraft' }
      if (!can.manage) return { key: 'held.noManage' }
      return record.kind === 'YEAR_END' && inventoryDate ? { key: 'held.tooEarly', params: { date: inventoryDate } } : { key: 'held.notNow' }
    case 'submit': {
      if (record.status !== 'COUNTING') return { key: 'held.notCounting' }
      if (!can.manage) return { key: 'held.noManage' }
      const { uncounted, recountsDue, unreasoned } = record.summary
      if (uncounted > 0) return { key: 'held.uncounted', params: { count: uncounted } }
      if (recountsDue > 0) return { key: 'held.recountsDue', params: { count: recountsDue } }
      if (unreasoned > 0) return { key: 'held.unreasoned', params: { count: unreasoned } }
      return { key: 'held.notNow' }
    }
    case 'approve':
      if (record.approval.held === 'NOT_SUBMITTED') return { key: 'held.notSubmitted' }
      if (record.approval.held === 'NO_RIGHT') return { key: 'held.waitingApprover' }
      if (record.approval.held === 'OWN_VARIANCE') return { key: 'held.ownVariance' }
      return { key: 'held.notNow' }
    case 'apply':
      if (record.status === 'SUBMITTED' && record.approvalRequired) return { key: can.approve ? 'held.approveFirst' : 'held.waitingApprover' }
      if (record.status !== 'APPROVED' && record.status !== 'SUBMITTED') return { key: 'held.notApproved' }
      if (!can.apply) return { key: 'held.noAdjust' }
      return { key: 'held.notNow' }
    case 'signOff':
      if (record.kind !== 'YEAR_END') return { key: 'held.notYearEnd' }
      if (record.status === 'SIGNED_OFF') return { key: 'held.signedOff' }
      if (record.status !== 'APPLIED') return { key: 'held.notApplied' }
      if (!can.signOff) return { key: 'held.noSignOff' }
      if (!can.cost) return { key: 'held.noCostSignOff' }
      return { key: 'held.notNow' }
    case 'sendBack':
      if (record.status !== 'SUBMITTED') return { key: 'held.notSubmitted' }
      return { key: 'held.noApprove' }
    case 'record':
      if (record.status !== 'COUNTING') return { key: record.status === 'DRAFT' ? 'held.startFirst' : 'held.linesClosed' }
      return { key: 'held.noManage' }
    case 'edit':
      if (record.status !== 'DRAFT' && record.status !== 'COUNTING') return { key: 'held.notEditable' }
      return { key: 'held.noManage' }
    case 'cancel':
      if (!['DRAFT', 'COUNTING', 'SUBMITTED', 'APPROVED'].includes(record.status)) return { key: record.status === 'CANCELLED' ? 'held.cancelled' : 'held.posted' }
      return { key: 'held.noManage' }
    default:
      return { key: 'held.notNow' }
  }
}

/** What the approval panel says about who decides (design: held "Waiting for approval by Warehouse manager"). */
export function approvalState(record: CountRecord): 'notNeeded' | 'notYet' | 'waiting' | 'approved' | 'withApply' | 'sentBack' {
  if (record.approvedAt) return record.approvalRequired === false ? 'withApply' : 'approved'
  if (record.status === 'SUBMITTED') return record.approvalRequired ? 'waiting' : 'notNeeded'
  if (record.rejectedAt && record.status === 'COUNTING') return 'sentBack'
  return 'notYet'
}

/** The reasons as a line offers them: "Not found" first where something is missing, last where there is more than on paper. */
export function reasonsFor<Reason extends { readonly code: string }>(reasons: readonly Reason[], differences: readonly (string | null)[]): Reason[] {
  const missing = differences.length > 0 && differences.every((difference) => difference !== null && Number(difference) < 0)
  const notFound = reasons.filter((reason) => reason.code === 'NOT_FOUND')
  const others = reasons.filter((reason) => reason.code !== 'NOT_FOUND')
  return missing ? [...notFound, ...others] : [...others, ...notFound]
}

// ---- the lines -------------------------------------------------------------------------------------------------------------

/** Which number a line's cell types: the recount once one is asked for, else the count. */
export const typedField = (line: Pick<CountLine, 'recount'>): 'recount' | 'counted' => (line.recount ? 'recount' : 'counted')

/** The value the cell shows (what was typed, as the API wrote it). */
export const typedValue = (line: Pick<CountLine, 'recount' | 'counted'>): string | null => (line.recount ? line.recount.quantity : line.counted)

/** A quantity as the count field shows it, in the way the field reads it back. */
export const typedText = (value: string | null, locale: 'it' | 'en'): string => quantityInField(value, locale)

/**
 * A typed count, read in either language's way ("12,5" or "12.5"; a mark that could be for thousands is refused, not guessed): the
 * decimal the API takes, '' for "take back", or the problem's key. At most 4 decimals, never below 0; a hide no more than
 * the area it measured.
 */
export function readCount(text: string, hideArea: string | null = null): { value: string | null; problem: string | null } {
  if (text.trim() === '') return { value: null, problem: null }
  if (readTwoWays(text)) return { value: null, problem: 'line.problem.twoWays' }
  if (/^\s*\d+[.,]\d{5,}\s*$/.test(text)) return { value: null, problem: 'line.problem.decimals' }
  const value = readQuantity(text)
  if (value === null) return { value: null, problem: 'line.problem.number' }
  if (hideArea !== null && Number(value) > Number(hideArea)) return { value: null, problem: 'line.problem.hideArea' }
  return { value, problem: null }
}

/** The same quantity? ("12.5000" and "12.5"). */
export const sameQuantity = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (a === null || a === undefined || a === '' || b === null || b === undefined || b === '') return (a ?? '') === (b ?? '')
  return Number(a) === Number(b)
}

/** The line's state in our words: not counted yet, recount due, agrees, differs. */
export function lineState(line: Pick<CountLine, 'status' | 'difference'>): 'uncounted' | 'recountDue' | 'agrees' | 'differs' {
  if (line.status === 'UNCOUNTED') return 'uncounted'
  if (line.status === 'RECOUNT_DUE') return 'recountDue'
  return line.difference !== null && Number(line.difference) !== 0 ? 'differs' : 'agrees'
}

export const LINE_STATE_TONE: Readonly<Record<ReturnType<typeof lineState>, Tone>> = { uncounted: 'neutral', recountDue: 'warning', agrees: 'success', differs: 'danger' }

/**
 * A Differences row may be selected (to ask its recount, to give a reason) while the count is COUNTING and the person
 * may count; a line not counted yet is not recounted. Null: it may.
 */
export function differenceSelectable(line: Pick<CountLine, 'status'>, record: Pick<CountRecord, 'status'>, can: Pick<CountsCan, 'manage'>): string | null {
  if (record.status !== 'COUNTING') return 'diff.select.closed'
  if (!can.manage) return 'held.noManage'
  if (line.status === 'UNCOUNTED') return 'diff.select.uncounted'
  return null
}

/** The year-end inventory dates the New count offers: 31 Dec of last year and of this year (the nearer one first). */
export function yearEndChoices(now: Date): { years: number[]; preset: number } {
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: pageTimeZone(), year: 'numeric' }).format(now))
  const month = Number(new Intl.DateTimeFormat('en', { timeZone: pageTimeZone(), month: 'numeric' }).format(now))
  return { years: [year - 1, year], preset: month >= 7 ? year : year - 1 }
}

/** A year-end inventory starts on its date or after it (Europe/Rome). */
export function startsLater(inventoryDate: string, now: Date): boolean {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: pageTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  return today < inventoryDate
}

// ---- refused writes ------------------------------------------------------------------------------------------------------

const KNOWN_PROBLEMS = new Set([
  'TOO_EARLY',
  'TOO_MANY_LINES',
  'HELD_BY_OTHER_COUNT',
  'UNCOUNTED',
  'RECOUNT_DUE',
  'NO_REASON',
  'OWN_VARIANCE',
  'ALREADY_COUNTED',
  'SNAPSHOT_LINE',
  'NOT_APPROVED',
  'NOT_EDITABLE',
  'NOT_COUNTING',
  'NOT_SUBMITTED',
  'NOT_DRAFT',
  'NOT_CANCELLABLE',
  'TAKEN_BACK',
  'SIGNED_OFF',
  'NOT_APPLIED',
  'NOT_YEAR_END',
  'NOT_STARTED',
  'CANCELLED',
])

/** The numbers of other counts an English refusal names ("… counted by CNT-2026-0003"), shown as they are. */
const countNumbers = (message: string): string => (message.match(/\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+\b/g) ?? []).filter((text, index, all) => all.indexOf(text) === index).join(', ')

/**
 * A refused count write in our words: the count's own refusal codes (issues `problem/<CODE>`), a field the API named
 * (`body/phrase`, `body/inventoryDate`, `body/lines/<i>/counted`), else by kind (`stock:problem.*`).
 */
/**
 * gh-s4 (glitch hunt SK-4): the API's period-lock refusals (accounting/period-guard): a SOFT lock names `period/SOFT_LOCKED` and
 * goes in with a reason (periodLockOverride); a HARD lock ("closed for good") never does.
 */
export const softLockedOf = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => issuePath(issue) === PERIOD_LOCK_ISSUES.soft)
const hardLockedOf = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => issue.message === 'Dated inside a month closed for good.')

export function countProblem(error: unknown): Phrase {
  if (!isApiError(error)) return { key: 'stock:problem.write' }
  for (const issue of error.issues) {
    const path = issuePath(issue)
    const code = path.startsWith('problem/') ? path.slice(8) : null
    if (code && KNOWN_PROBLEMS.has(code)) return { key: `problem.${code}`, params: { counts: countNumbers(issue.message ?? '') || '—' } }
    if (path === 'body/phrase') return { key: 'problem.phrase' }
    if (path === 'body/inventoryDate') return { key: 'problem.inventoryDate' }
    if (/^body\/lines\/\d+\/(counted|recount)$/.test(path) || path === 'body/counted') return { key: 'problem.quantity' }
    if (/^body\/lines\/\d+\/reasonCode$/.test(path) || path === 'body/reasonCode') return { key: 'problem.reason' }
    if (path === 'body/reason') return { key: 'problem.reasonText' }
  }
  // gh-s4 (glitch hunt SK-4): a month the books locked is said as such (never "someone changed it"); a soft lock asks why.
  if (softLockedOf(error)) return { key: 'stock:problem.softLocked' }
  if (hardLockedOf(error)) return { key: 'stock:problem.hardLocked' }
  switch (error.kind) {
    case 'conflict':
      // A newer version (the count's or a line's) is `conflict`; a state that does not allow it `invalid_state`.
      return error.code === 'invalid_state' ? { key: 'stock:problem.notNow' } : { key: 'stock:problem.changed' }
    case 'forbidden':
    case 'step_up':
      return { key: 'stock:problem.forbidden' }
    case 'not_found':
      return { key: 'stock:problem.gone' }
    case 'invalid':
      return { key: 'stock:problem.invalid' }
    case 'rate_limited':
      return { key: 'stock:problem.slowDown' }
    case 'unavailable':
      return { key: 'stock:problem.offline' }
    default:
      return { key: 'stock:problem.write' }
  }
}

/** A failed read in words (a key of `stock`): a failed read is never drawn as an empty list. */
export function readProblem(error: unknown): string {
  if (!isApiError(error)) return 'problem.read'
  // gh-s4 (SK-2): a person limited to some customers holds the right, yet counts mix every customer's stock (B-PR-10).
  if (isEveryCustomerRefusal(error)) return 'problem.everyCustomer'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'problem.forbidden'
  if (error.kind === 'unavailable') return 'problem.offline'
  if (error.kind === 'not_found') return 'problem.gone'
  return 'problem.read'
}

/** A number whose answer was lost and that the count shows now was saved: "no connection, try again" is not true any more. */
export function settledCells(cells: Readonly<Record<string, CellSave>>, lines: readonly CountLine[] | null): Readonly<Record<string, CellSave>> {
  const settled = (lines ?? []).filter((line) => {
    const cell = cells[line.id]
    return cell?.state === 'failed' && cell.sent !== undefined && sameQuantity(cell.sent, typedValue(line))
  })
  return settled.length === 0 ? cells : { ...cells, ...Object.fromEntries(settled.map((line) => [line.id, { state: 'saved' as const }])) }
}

/** A list that could not be read: one that stands there already stays as it is, for somebody may be typing in it, and the frame says that it is not new. */
export const readFailed = <Part extends { readonly items: unknown; readonly problem: string | null }>(problem: string) => {
  const kept = keptOnFailure<{ readonly items: unknown; readonly problem: string | null }>({ items: null, problem }, (part) => part.items !== null)
  return (part: Part): Part => {
    const next = kept(part)
    return next === part ? part : { ...part, problem }
  }
}

/** The lines as they were read, but never an older one over the answer of an own save that came meanwhile. */
export const newestLines = (held: readonly CountLine[] | null, read: CountLine[]): CountLine[] => {
  const newer = new Map((held ?? []).map((line) => [line.id, line]))
  return read.map((line) => ((newer.get(line.id)?.version ?? 0) > line.version ? newer.get(line.id)! : line))
}

/**
 * The version a line has after an own save that went with `sent`. The server reads its answer after the save, so it may tell of somebody else's change that came
 * right behind: that version is theirs, and the next own save must be refused by it, not go over it.
 */
export const ownVersion = (sent: number, saved: CountLine, said: string | null | undefined): number =>
  said !== undefined && !sameQuantity(typedValue(saved), said) ? sent : Math.min(saved.version, sent + 1)

/** A step whose answer was lost, taken when the count stood at `from`: it stands elsewhere now, so somebody took it. */
export const goneOn = (from: CountStatus | null, now: CountStatus | null): boolean => from !== null && now !== null && from !== now

/** Live: a count's own events and the stock moves its apply posts. */
export const COUNT_EVENTS = ['inventory.count_changed', 'inventory.count_recorded', 'inventory.count_applied', 'inventory.count_signed_off'] as const
export const isCountEvent = (type: string): boolean => (COUNT_EVENTS as readonly string[]).includes(type)
