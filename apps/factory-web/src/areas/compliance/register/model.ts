import { csvLine } from '../../quality/_shared/hooks'
import type { LiveState, Notice, QualityCan, Read } from '../../quality/_shared/model'
import { REGISTER_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { addressBar, termOfAddress, withOlder } from '../../../list-frame/filters/model'
import { REGISTER_KINDS, REGISTER_RISKS, type Entry, type EntryDetail, type EntryQuery, type PartyOption, type RegisterCounts, type RegisterKind, type RegisterRisk, type ReversedRelease, type StyleOption, type Trace } from './api'
// B-W2b-357: the register header's ⋯ › Accident log.
import type { AccidentLogLink } from '../../../lib/safety-reports/words'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'

/**
 * The PPE register's rules without React or the API (SCR-113; design compliance.register; Reg. (EU) 2016/425 art. 8(4),
 * 8(8)): the saved views (tiles and Rows ▾ are ONE model: a tile is a view), the query each sends, the next duty of an entry and why an action is held, the CSV of the view, and where an entry's source
 * opens. Words are message keys of the `register` catalogue.
 */

// ---- views and filters ----------------------------------------------------------------------------------------------------

// B-W2b-271: `notices` (open, risk yes, the authority not told yet) and `recalls` (an entry with a recall in progress).
export const VIEWS = ['all', 'open', 'risk', 'assessing', 'uninformed', 'notices', 'recalls', 'closed'] as const
export type RegisterView = (typeof VIEWS)[number]

/** The tiles (each a saved view; pressing one again goes back to every entry). */
// B-W2b-271 (design rg-metrics W2b): "Authority notices due or sent" and "Recalls in progress", in the design's order.
export const TILES = ['open', 'risk', 'notices', 'recalls', 'assessing', 'uninformed', 'closed'] as const
export type TileId = (typeof TILES)[number]

/** The list reads 50 a page; "Show more" reads a larger page, up to the API's 500 (the list has no cursor). */
export const PAGE = 50
export const LIST_MAX = 500

/** What the list shows, all in the address: the view, the filter bar (N33, REGISTER_FILTERS) and the search. */
export interface RegisterAddress {
  readonly view: RegisterView
  readonly f: string
  readonly q: string
}

/** N33: Open and Closed are the bar's own Status. The others stand beside it (four hold only open entries); the three that choose a risk give way to a Risk picked in the bar. */
export const REGISTER_BAR = addressBar<typeof REGISTER_FILTERS, RegisterAddress>(REGISTER_FILTERS, {
  views: {
    key: 'view',
    field: 'status',
    states: { open: 'OPEN', closed: 'CLOSED' },
    all: 'all',
    base: 'all',
    excludes: { risk: ['CLOSED'], assessing: ['CLOSED'], uninformed: ['CLOSED'], notices: ['CLOSED'] },
    about: { risk: 'risk', assessing: 'risk', notices: 'risk' },
  },
})
const BESIDE: readonly RegisterView[] = ['risk', 'assessing', 'uninformed', 'notices', 'recalls']
const RISK_VIEWS: readonly RegisterView[] = ['risk', 'assessing', 'notices']

/**
 * The list an address names: `?view=` when it is one, else an older link's own words (`?status=OPEN&risk=YES` → risk, Today's
 * `?status=OPEN` → open), else every entry. `kind` and a `risk` the view does not choose itself are read into the bar.
 */
export function addressState(params: { get(name: string): string | null } | null): RegisterAddress {
  const asked = params?.get('view') ?? ''
  const status = params?.get('status')
  const risk = params?.get('risk')
  const view: RegisterView = (VIEWS as readonly string[]).includes(asked) ? (asked as RegisterView) : status === 'OPEN' ? (risk === 'YES' ? 'risk' : risk === 'ASSESSING' ? 'assessing' : 'open') : status === 'CLOSED' ? 'closed' : 'all'
  const known = (values: readonly string[], value: string | null | undefined) => (value && values.includes(value) ? value : null)
  const f = withOlder(REGISTER_FILTERS, termOfAddress(params), { kind: known(REGISTER_KINDS, params?.get('kind')), risk: RISK_VIEWS.includes(view) ? null : known(REGISTER_RISKS, risk) })
  return { view, f, q: params?.get('q') ?? '' }
}

/** The address of a list, for router.replace (the older words are not written again). */
export function addressText(address: RegisterAddress): string {
  const search = new URLSearchParams()
  if (address.view !== 'all') search.set('view', address.view)
  if (address.f) search.set('f', address.f)
  if (address.q.trim()) search.set('q', address.q.trim())
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** The API query of the list. */
export const viewQuery = (address: RegisterAddress, limit: number): EntryQuery => ({ view: BESIDE.includes(address.view) ? (address.view as EntryQuery['view']) : null, f: REGISTER_BAR.term(address) || null, q: address.q.trim() || null, limit })

/** What the tiles count under: the bar and the search (each tile picks its own status and risk, on the server). */
export const countsQuery = (address: RegisterAddress): Pick<EntryQuery, 'f' | 'q'> => ({ f: REGISTER_BAR.term(address) || null, q: address.q.trim() || null })

// ---- words of a row -------------------------------------------------------------------------------------------------------

/** The batches or serials an entry names: the first few and how many more ("B-1, B-2 and 3 more"). */
export function concernSummary(entry: Pick<Entry, 'batchNumbers' | 'serials'>, shown = 2): { kind: 'batch' | 'serial' | 'none'; shown: string[]; more: number } {
  if (entry.batchNumbers.length > 0) return { kind: 'batch', shown: entry.batchNumbers.slice(0, shown), more: Math.max(0, entry.batchNumbers.length - shown) }
  if (entry.serials.length > 0) return { kind: 'serial', shown: entry.serials.slice(0, shown), more: Math.max(0, entry.serials.length - shown) }
  return { kind: 'none', shown: [], more: 0 }
}

/** Where an entry came from, as a message key of `register` (`source.QualityReleaseReversal` …; `source.none` = by hand). */
export function sourceKey(entry: Pick<Entry, 'source'>): string {
  return entry.source ? `source.${entry.source.type}` : 'source.none'
}

export const RISK_TONE: Record<RegisterRisk, 'danger' | 'warning' | 'success'> = { YES: 'danger', ASSESSING: 'warning', NO: 'success' }
export const STATUS_TONE: Record<Entry['status'], 'info' | 'neutral'> = { OPEN: 'info', CLOSED: 'neutral' }

// ---- the CSV of the view ----------------------------------------------------------------------------------------------------

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** "This view (CSV)" / "Export N": one line per entry, in the person's language, dates as the API's days. */
export function registerCsv(rows: readonly Entry[], t: Translate): string {
  const head = ['reference', 'reportedAt', 'kind', 'style', 'styleName', 'batchNumbers', 'serials', 'reporter', 'risk', 'source', 'status', 'distributorsInformedAt', 'authorityNotifiedAt', 'authorityReference', 'closedAt'].map((column) =>
    t(`csv.${column}`),
  )
  const day = (instant: string | null) => (instant ? instant.slice(0, 10) : '')
  const lines = rows.map((row) =>
    csvLine([
      row.reference,
      day(row.reportedAt),
      t(`kind.${row.kind}`),
      row.style.code,
      row.style.name,
      row.batchNumbers.join(' '),
      row.serials.join(' '),
      row.party ? `${row.party.code} ${row.party.name}` : '',
      t(`risk.${row.risk}`),
      t(sourceKey(row)),
      t(`status.${row.status}`),
      day(row.distributorsInformedAt),
      day(row.authorityNotifiedAt),
      row.authorityReference ?? '',
      day(row.closedAt),
    ]),
  )
  return [csvLine(head), ...lines].join('\r\n')
}

// ---- the record's duties and actions ----------------------------------------------------------------------------------------

export const ACTIONS = ['edit', 'risk', 'action', 'distributors', 'authority', 'close'] as const
export type EntryAction = (typeof ACTIONS)[number]

/** The band's primary while the entry is OPEN: the next duty, in the law's order, then Close. Null once CLOSED. */
export function nextAction(entry: Pick<EntryDetail, 'status' | 'risk' | 'actionTaken' | 'actionCompletedAt' | 'duties'>): EntryAction | null {
  if (entry.status !== 'OPEN') return null
  if (entry.risk === 'ASSESSING') return 'risk'
  if (!entry.actionTaken?.trim() || entry.actionCompletedAt === null) return 'action'
  const duty = (code: string) => entry.duties.find((item) => item.code === code)
  const distributors = duty('DISTRIBUTORS')
  if (distributors?.required && !distributors.done) return 'distributors'
  const authority = duty('AUTHORITY')
  if (authority?.required && !authority.done) return 'authority'
  return 'close'
}

/**
 * Why an action is held (a message key of `register`), or null when it may run: the right first, then a closed entry
 * (it never changes: a correction is a note), then the action's own state.
 */
export function actionHeld(action: EntryAction, entry: Pick<EntryDetail, 'status' | 'actionTaken' | 'actionCompletedAt' | 'distributorsInformedAt' | 'authorityNotifiedAt'>, can: Pick<QualityCan, 'registerManage'>): string | null {
  if (!can.registerManage) return 'held.manage'
  if (entry.status !== 'OPEN') return 'held.closed'
  if (action === 'action' && entry.actionCompletedAt !== null) return 'held.actionDone'
  if (action === 'distributors' && entry.distributorsInformedAt !== null) return 'held.informed'
  if (action === 'authority' && entry.authorityNotifiedAt !== null) return 'held.notified'
  return null
}

/** The duties of an entry as check lines: done, open (required and not done), not needed. */
export function dutyState(duty: EntryDetail['duties'][number]): 'OK' | 'OPEN' | 'NOT_NEEDED' {
  if (duty.done) return 'OK'
  return duty.required ? 'OPEN' : 'NOT_NEEDED'
}

/** Where the entry's source opens: the reversed release (found in the reversed releases list), the lot of a lab result, or nothing. */
export type SourceLink =
  | { readonly kind: 'release'; readonly releaseId: string; readonly label: string }
  | { readonly kind: 'lot'; readonly lotId: string }
  // B-W2a-65: an entry a customer complaint opened (a safety one at its triage) opens that complaint.
  | { readonly kind: 'complaint'; readonly complaintId: string }
  | { readonly kind: 'none' }

export function sourceLink(entry: Pick<Entry, 'source' | 'lotIds'>, releases: readonly ReversedRelease[] | null): SourceLink {
  if (!entry.source) return { kind: 'none' }
  if (entry.source.type === 'QualityReleaseReversal' && releases) {
    const release = releases.find((item) => item.reversals.some((reversal) => reversal.id === entry.source!.id))
    if (release) return { kind: 'release', releaseId: release.id, label: release.releaseNumber ?? release.number }
  }
  if (entry.source.type === 'QualityRelease' && releases) {
    const release = releases.find((item) => item.id === entry.source!.id)
    if (release) return { kind: 'release', releaseId: release.id, label: release.releaseNumber ?? release.number }
  }
  if (entry.source.type === 'LabResult' && entry.lotIds[0]) return { kind: 'lot', lotId: entry.lotIds[0] }
  if (entry.source.type === 'Complaint') return { kind: 'complaint', complaintId: entry.source.id }
  return { kind: 'none' }
}

/** The evidence trail of the entry's first batch, else its first serial (a new tab), or null when it names neither. */
export function evidenceSubject(entry: Pick<Entry, 'batchNumbers' | 'serials'>): { batch?: string; serial?: string } | null {
  if (entry.batchNumbers[0]) return { batch: entry.batchNumbers[0] }
  if (entry.serials[0]) return { serial: entry.serials[0] }
  return null
}

/**
 * A day picked in a dialog as the instant the API takes: today → now (the API's own clock; a later hour would be "in the
 * future"), another day → 10:00 UTC of that day (around midday in Rome, inside the business day the rule compares).
 */
export function dayInstant(day: string, today: string, now: Date = new Date()): string | undefined {
  if (!day) return undefined
  if (day === today) return now.toISOString()
  return `${day}T10:00:00.000Z`
}

/** Today's business day in Rome (the register's days). */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

// ---- New entry --------------------------------------------------------------------------------------------------------------

export interface NewEntryDraft {
  readonly companyId: string
  readonly kind: RegisterKind
  readonly styleId: string
  readonly batchNumbers: readonly string[]
  readonly serials: readonly string[]
  readonly partyId: string
  /** A business day, '' = now. */
  readonly reportedOn: string
  readonly description: string
  readonly risk: RegisterRisk
  readonly actionTaken: string
}

export const blankDraft = (companyId: string): NewEntryDraft => ({
  companyId,
  kind: 'COMPLAINT',
  styleId: '',
  batchNumbers: [],
  serials: [],
  partyId: '',
  reportedOn: '',
  description: '',
  risk: 'ASSESSING',
  actionTaken: '',
})

/** What stops a draft from being added, as message keys of `register` (every problem at once). */
export function draftProblems(draft: NewEntryDraft): string[] {
  const problems: string[] = []
  if (!draft.companyId) problems.push('new.problem.company')
  if (!draft.styleId) problems.push('new.problem.style')
  if (!draft.description.trim()) problems.push('new.problem.description')
  if (draft.kind === 'RECALL' && draft.batchNumbers.length === 0 && draft.serials.length === 0) problems.push('new.problem.recallNeedsGarments')
  // B-W2b-271: a withdrawal names its garments like a recall (the API asks it: 400 body/batchNumbers).
  if (draft.kind === 'WITHDRAWAL' && draft.batchNumbers.length === 0 && draft.serials.length === 0) problems.push('compliance-register-depth:new.withdrawalNeedsGarments')
  if (draft.batchNumbers.length > 50) problems.push('new.problem.tooManyBatches')
  if (draft.serials.length > 500) problems.push('new.problem.tooManySerials')
  return problems
}

/** Whether the draft names enough to ask where the garments are (a style and at least one batch or serial). */
export const canTrace = (draft: NewEntryDraft): boolean => !!draft.companyId && !!draft.styleId && (draft.batchNumbers.length > 0 || draft.serials.length > 0)

/** Codes typed in a field, split on commas, spaces and new lines, without repeats. */
export function splitCodes(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((code) => code.trim()).filter(Boolean))]
}

// ---- the view models --------------------------------------------------------------------------------------------------------

export interface RegisterListModel {
  readonly prefix: string
  readonly can: QualityCan
  readonly rows: Read<readonly Entry[]>
  readonly address: RegisterAddress
  readonly limit: number
  /** N33: counted by the database under the bar and the search (undefined: not read yet; null: could not be counted). */
  readonly tiles: RegisterCounts | null | undefined
  /** B-W2b-271: the API's tiles behind "Authority notices due or sent" and "Recalls in progress" (null: could not be read). */
  readonly depthTiles?: { readonly notices: { drafts: number; sentThisYear: number } | null; readonly recalls: { unitsStillOut: number } | null } | null
  readonly asOf: string | null
  readonly live: LiveState
  readonly updates: number
  readonly selected: readonly string[]
  readonly notice?: Notice | null
  readonly loadingMore?: boolean
  /** The last read filled its page (more may exist), even when a view shows fewer of its rows. */
  readonly pageFull?: boolean
  /** Design cases: the row with the focus. */
  readonly focusRow?: number
  readonly dialog?: ListDialog | null
  readonly newEntry?: NewEntryModel
  /** B-W2b-357 (design page.h "Accident log (W2b)"): the ⋯ item to the accident log; absent: not drawn. */
  readonly accidentLog?: AccidentLogLink
}

export type ListDialog = { kind: 'new' } | { kind: 'shortcuts' }

/** What the New entry dialog shows. */
export interface NewEntryModel {
  readonly draft: NewEntryDraft
  readonly companies: readonly { id: string; code: string; name: string }[]
  readonly styles: Read<readonly StyleOption[]> | null
  readonly parties: Read<readonly PartyOption[]> | null
  readonly trace: Read<Trace> | null
  readonly busy: boolean
  readonly problem: string | null
  /** Show the draft's problems (after Add was pressed). */
  readonly showProblems: boolean
  /** Today's business day (a report is never dated in the future). */
  readonly today?: string
}

export interface EntryRecordModel {
  readonly prefix: string
  readonly can: QualityCan
  readonly tab: RecordTab
  readonly entry: EntryDetail
  /** The reversed releases (to link a reversal's release); null when not read (no permission, or not needed). */
  readonly releases: readonly ReversedRelease[] | null
  readonly notice?: Notice | null
  readonly dialog?: EntryAction | null
  readonly busy?: boolean
  /** A refusal inside the open dialog: a message key, and the API's problem lines under it. */
  readonly dialogProblem?: { key: string; lines: readonly string[] } | null
  /** Someone else changed the entry while a dialog was open. */
  readonly changedAt?: string | null
  /** B-TH-267: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  readonly personId?: string | null
  readonly today: string
}

// B-W2b-271: Authority notices (notices sent, requests received), after Affected units (design rec:Register entry tabs).
// ---- B-TH-267 (threads plan TH-6; 08-tabs O-CMP-REG; the rule of picture 38): tabs 5 → 4. Activity goes (R-ACT: its tools are in the
// docked thread's "⋯"); Event, Affected units, Authority notices and Actions stay.
export const RECORD_TABS = ['event', 'affected', 'authority', 'actions'] as const
export type RecordTab = (typeof RECORD_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Event with the thread opened (RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = Object.freeze({ activity: 'event' })
export const tabOf = (value: string | null | undefined): RecordTab => {
  const asked = value ?? ''
  if ((RECORD_TABS as readonly string[]).includes(asked)) return asked as RecordTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'event'
}
// ---- end B-TH-267
