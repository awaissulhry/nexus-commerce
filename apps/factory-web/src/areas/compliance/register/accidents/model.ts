import { ACCIDENT_OUTCOMES, NOTIFIABLE_OUTCOMES, REPORT_VIEWS, SAFETY_LIMITS, SAFETY_SOURCES, type AccidentOutcome } from '@nexus/factory-domain/sales/safety-reports/rules'
import { ACCIDENT_LOG_FILTERS, SAFETY_REPORT_FILTERS } from '@nexus/factory-domain/views/filters/lists/compliance' // N33
import { addressBar, olderWindow, termOfAddress, valuesIn, withOlder } from '../../../../list-frame/filters/model'
import { issuePath, isApiError } from '../../../../lib/api/errors'
import { EMPTY_INTAKE, intakeFieldProblems, type FieldProblems, type IntakeDraft } from '../../../../lib/safety-reports/intake'
import type { ListQuery, LogQuery, Person, Report, ReportAction, ReportRow } from './api'

/**
 * Product-safety reports and the accident log in the office (B-W2b-357; design compliance.register page.h "Accident log (W2b)",
 * SAL-414, SAL-415, SAL-423), pure: who may do what, the addresses of the two lists, the tiles, the record's verbs held with
 * why (the API's `actions` for this reader), the drafts of its dialogs and their problems, and a refusal in our words. The
 * injury is never in a list, an export or an address: only the record's ProtectedValue holds it, after a recorded opening.
 */

export const NS = 'safety-reports'

export const SAFETY_PERMISSIONS = {
  view: 'sales.safety.view',
  manage: 'sales.safety.manage',
  injury: 'sales.safety.injury',
  log: 'sales.safety.log',
  serviceManage: 'sales.service.manage',
  serviceView: 'sales.service.view',
  registerView: 'compliance.register.view',
  registerManage: 'compliance.register.manage',
  parties: 'parties.view',
  styles: 'product.styles.view',
  // B-TH-267: the report's docked thread (platform/threads/records.ts ProductSafetyReport) is read with threads.read.
  threads: 'threads.read',
} as const
export type SafetyCan = Readonly<Record<keyof typeof SAFETY_PERMISSIONS, boolean>>

export function safetyCan(permissions: readonly string[]): SafetyCan {
  const held = new Set(permissions)
  return Object.fromEntries(Object.entries(SAFETY_PERMISSIONS).map(([name, permission]) => [name, held.has(permission)])) as unknown as SafetyCan
}

// ── addresses ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const LOG_PATH = '/compliance/register/accidents'
export const REPORTS_PATH = '/compliance/register/accidents/reports'
export const reportHref = (prefix: string, id: string, tab?: RecordTab, act?: RecordDo): string => {
  const terms = new URLSearchParams()
  if (tab && tab !== 'report') terms.set('tab', tab)
  if (act) terms.set('do', act)
  const query = terms.toString()
  return `${prefix}${REPORTS_PATH}/${encodeURIComponent(id)}${query ? `?${query}` : ''}`
}

export type ReportView = (typeof REPORT_VIEWS)[number]

export interface ReportsAddress {
  readonly view: ReportView
  readonly f: string
  readonly q: string
  readonly isNew: boolean
}

/** N33: New, Being assessed and Closed are the bar's own Status; "Not seen" (new, not opened by quality) stands beside it. */
export const REPORTS_BAR = addressBar<typeof SAFETY_REPORT_FILTERS, ReportsAddress>(SAFETY_REPORT_FILTERS, {
  views: { key: 'view', field: 'status', states: { new: 'NEW', assessing: 'ASSESSING', closed: 'CLOSED' }, all: 'all', base: 'open', excludes: { notSeen: ['ASSESSING', 'CLOSED'] } },
})

const isView = (value: string | null): value is ReportView => (REPORT_VIEWS as readonly string[]).includes(value ?? '')
const oneOf = (list: readonly string[], value: string | null | undefined): string | null => (value && list.includes(value) ? value : null)

/** An older link's `?source=` is read into the bar. */
export function reportsAddressOf(params: { get(name: string): string | null } | null): ReportsAddress {
  const view = params?.get('view') ?? null
  return { view: isView(view) ? view : 'open', f: withOlder(SAFETY_REPORT_FILTERS, termOfAddress(params), { source: oneOf(SAFETY_SOURCES, params?.get('source')) }), q: params?.get('q') ?? '', isNew: params?.get('new') === '1' }
}

export function reportsQuery(address: Omit<ReportsAddress, 'isNew'>): string {
  const terms = new URLSearchParams()
  if (address.view !== 'open') terms.set('view', address.view)
  if (address.f) terms.set('f', address.f)
  if (address.q.trim()) terms.set('q', address.q.trim())
  const query = terms.toString()
  return query ? `?${query}` : ''
}

/** The API's terms of a list address: a status of the bar looks in every row. */
export function reportsApiQuery(address: ReportsAddress): Pick<ListQuery, 'view' | 'f' | 'q'> {
  const f = REPORTS_BAR.term(address)
  return { view: address.view !== 'notSeen' && valuesIn(SAFETY_REPORT_FILTERS, f, 'status').length > 0 ? 'all' : address.view, f: f || null, q: address.q }
}

/** The accident log's address: its saved row and its filter bar (N33). */
export const LOG_VIEWS = ['all', 'toTell', 'told', 'notTold'] as const
export type LogView = (typeof LOG_VIEWS)[number]
export interface LogAddress {
  readonly view: LogView
  readonly f: string
}

/** Told and Not told are the bar's own "Authority told"; "To tell the authority" (a death or serious harm, not told) stands beside it. */
export const LOG_BAR = addressBar<typeof ACCIDENT_LOG_FILTERS, LogAddress>(ACCIDENT_LOG_FILTERS, {
  views: { key: 'view', field: 'told', states: { told: 'yes', notTold: 'no' }, all: 'all', base: 'all', excludes: { toTell: ['yes'] } },
})

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** An older link's `?told=`, `?outcome=`, `?from=&to=` are read into the bar. */
export function logAddressOf(params: { get(name: string): string | null } | null): LogAddress {
  const day = (name: string) => (DAY.test(params?.get(name) ?? '') ? params!.get(name) : null)
  const told = params?.get('told')
  const view = params?.get('view') ?? ''
  return {
    view: (LOG_VIEWS as readonly string[]).includes(view) ? (view as LogView) : told === 'yes' ? 'told' : told === 'no' ? 'notTold' : 'all',
    f: withOlder(ACCIDENT_LOG_FILTERS, termOfAddress(params), { outcome: oneOf(ACCIDENT_OUTCOMES, params?.get('outcome')), date: olderWindow(day('from'), day('to')) }),
  }
}

export function logQuery(address: LogAddress): string {
  const terms = new URLSearchParams()
  if (address.view !== 'all') terms.set('view', address.view)
  if (address.f) terms.set('f', address.f)
  const query = terms.toString()
  return query ? `?${query}` : ''
}

/** The log reads 200 accidents a page; "Show more" reads a larger page (the API decides "to tell" and the order over all of them). */
export const LOG_PAGE = 200
export const LOG_MAX = SAFETY_LIMITS.logRead
export const logApiQuery = (address: LogAddress, limit: number): LogQuery => ({ view: address.view === 'toTell' ? 'toTell' : null, f: LOG_BAR.term(address) || null, limit })

// ── what a row and a record say ──────────────────────────────────────────────────────────────────────────────────────────

/** The garment in one line: our serial (else the typed one), the batch (ours, else typed), the style's code. */
export function garmentOf(row: Pick<ReportRow, 'garmentSerial' | 'serial' | 'garmentBatch' | 'batchNumber' | 'style' | 'size'>): { serial: string | null; batch: string | null; style: string | null; ours: boolean } {
  return { serial: row.garmentSerial ?? row.serial, batch: row.garmentBatch ?? row.batchNumber, style: row.style?.code ?? null, ours: row.garmentSerial !== null || row.garmentBatch !== null }
}

export const isNotifiable = (outcome: AccidentOutcome): boolean => (NOTIFIABLE_OUTCOMES as readonly string[]).includes(outcome)

/** A person's name from the answer's people; null when unknown. */
export const nameOf = (people: readonly Person[] | null | undefined, id: string | null): string | null => (id ? (people?.find((person) => person.id === id)?.name ?? null) : null)

/**
 * The record's tabs. B-TH-267 (threads plan TH-6; 08-tabs O-CMP-SAFE; the rule of picture 38): 3 → 2 — Photos merges into "Report &
 * photos" (each opening still recorded through the report's own route: R-4, never the thread's Files view or a generic viewer).
 */
export const RECORD_TABS = ['report', 'accident'] as const
export type RecordTab = (typeof RECORD_TABS)[number]
export const isRecordTab = (value: string | null): value is RecordTab => (RECORD_TABS as readonly string[]).includes(value ?? '')
/** Every old `?tab=` keeps working (R-8): Photos → Report & photos (an old Activity address opens the thread: RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = Object.freeze({ photos: 'report' })
export const tabOf = (value: string | null | undefined): RecordTab => {
  const asked = value ?? ''
  if (isRecordTab(asked)) return asked
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'report'
}

/** A dialog a row verb opens on the record (`?do=`). */
export const RECORD_DOS = ['revise', 'told'] as const
export type RecordDo = (typeof RECORD_DOS)[number]
export const isRecordDo = (value: string | null): value is RecordDo => (RECORD_DOS as readonly string[]).includes(value ?? '')

/** Who may do a verb the person's role does not allow: the product-safety role (the log, the injury), else who manages reports. */
const WHO_MAY: Readonly<Partial<Record<ReportAction['action'], string>>> = { logAccident: 'held.NO_LOG', openInjury: 'held.NO_INJURY_ROLE', recordInjury: 'held.NO_INJURY_ROLE', eraseInjury: 'held.NO_INJURY_ROLE' }

/** Why a verb of the record waits (a key of the catalogue), or null: the API's `actions` for this reader, saying who may. */
export function actionHeld(report: Pick<Report, 'actions'> | null, action: ReportAction['action'], offline = false): string | null {
  if (offline) return 'held.offline'
  const found = report?.actions.find((entry) => entry.action === action)
  if (!found || (!found.allowed && (found.held ?? 'NO_PERMISSION') === 'NO_PERMISSION')) return WHO_MAY[action] ?? 'held.NO_MANAGE_ROLE'
  return found.allowed ? null : `held.${found.held}`
}

/** The band's one primary: Mark seen (new, not seen), Start assessing (new), Close (being assessed); none when closed. */
export function primaryOf(report: Pick<Report, 'status' | 'seen'>): 'seen' | 'assess' | 'close' | null {
  if (report.status === 'CLOSED') return null
  if (report.status === 'ASSESSING') return 'close'
  return report.seen ? 'assess' : 'seen'
}

// ── drafts ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface NewReportDraft extends IntakeDraft {
  readonly source: 'OFFICE' | 'MAIL'
  /** A mail: when it came (an instant; '' = now). */
  readonly receivedAt: string
  readonly partyId: string
  readonly styleId: string
}

export const EMPTY_NEW: NewReportDraft = Object.freeze({ ...EMPTY_INTAKE, source: 'MAIL', receivedAt: '', partyId: '', styleId: '' })

export function newReportProblems(draft: NewReportDraft, today: string, now: Date = new Date()): FieldProblems & { receivedAt?: string } {
  const problems: FieldProblems & { receivedAt?: string } = intakeFieldProblems(draft, 'office', today)
  if (draft.source === 'MAIL' && draft.receivedAt !== '' && Date.parse(draft.receivedAt) > now.getTime()) problems.receivedAt = 'problem.receivedFuture'
  return problems
}

export interface ReviseDraft {
  readonly occurredOn: string
  readonly place: string
  readonly outcome: AccidentOutcome | ''
  /** The authority was told: the day (`YYYY-MM-DD`); '' not told in this revision. */
  readonly toldOn: string
  readonly reference: string
  readonly note: string
}

/** A revision's draft: from the newest revision (left out = copied by the API), or empty for the first. */
export function reviseDraftOf(report: Pick<Report, 'accidentLog' | 'occurredOn'>, told = false, today = ''): ReviseDraft {
  const newest = report.accidentLog.newest
  return { occurredOn: newest?.occurredOn ?? report.occurredOn ?? '', place: newest?.place ?? '', outcome: newest?.outcome ?? '', toldOn: told ? today : '', reference: '', note: '' }
}

export type ReviseField = 'occurredOn' | 'place' | 'outcome' | 'toldOn' | 'reference' | 'note'

/** The draft's problems (factory-domain's revisionProblems said by field): revision 1 its day, place and outcome; later ones why. */
export function reviseProblems(draft: ReviseDraft, input: { first: boolean; receivedOn: string; today: string }): Partial<Record<ReviseField, string>> {
  const problems: Partial<Record<ReviseField, string>> = {}
  if (!draft.occurredOn) problems.occurredOn = 'problem.revise.occurredOn'
  else if (draft.occurredOn > input.today || draft.occurredOn > input.receivedOn) problems.occurredOn = 'problem.revise.occurredOnLate'
  if (draft.place.trim() === '') problems.place = 'problem.revise.place'
  else if (/[\r\n]/.test(draft.place) || draft.place.trim().length > 300) problems.place = 'problem.placeLine'
  if (!draft.outcome) problems.outcome = 'problem.revise.outcome'
  if (!input.first && draft.note.trim() === '') problems.note = 'problem.revise.note'
  if (draft.toldOn) {
    if (draft.toldOn > input.today) problems.toldOn = 'problem.revise.toldFuture'
    else if (draft.occurredOn && draft.toldOn < draft.occurredOn) problems.toldOn = 'problem.revise.toldBefore'
  } else if (draft.reference.trim() !== '') problems.reference = 'problem.revise.referenceAlone'
  return problems
}

/** The revision's body: only what changed against the newest revision (the API copies the rest), the authority's day at noon. */
export function reviseBodyOf(draft: ReviseDraft, newest: Report['accidentLog']['newest']): { occurredOn?: string; place?: string; outcome?: AccidentOutcome; authorityToldAt?: string; authorityReference?: string | null; note?: string | null } {
  const body: ReturnType<typeof reviseBodyOf> = {}
  if (!newest || draft.occurredOn !== newest.occurredOn) body.occurredOn = draft.occurredOn
  if (!newest || draft.place.trim() !== newest.place) body.place = draft.place.trim()
  if (draft.outcome && (!newest || draft.outcome !== newest.outcome)) body.outcome = draft.outcome
  if (draft.toldOn) {
    body.authorityToldAt = toldInstant(draft.toldOn)
    body.authorityReference = draft.reference.trim() || null
  }
  if (draft.note.trim()) body.note = draft.note.trim()
  return body
}

/** The day the authority was told, as an instant the API accepts: today = now (never in the future), an earlier day at noon UTC. */
export function toldInstant(day: string, now: Date = new Date()): string {
  const noon = new Date(`${day}T12:00:00Z`)
  return noon.getTime() > now.getTime() ? now.toISOString() : noon.toISOString()
}

export interface InjuryDraft {
  readonly injured: boolean | null
  readonly consent: boolean
  readonly words: string
}

export const injuryHeld = (draft: InjuryDraft): string | null => (draft.injured === null ? 'problem.injured' : draft.injured && draft.words.trim() !== '' && !draft.consent ? 'problem.consent' : null)

export const reasonHeld = (reason: string): string | null => (reason.trim() === '' ? 'problem.reason' : reason.trim().length > 500 ? 'problem.reasonLong' : null)
export const closeHeld = (note: string): string | null => (note.trim() === '' ? 'problem.closeNote' : note.trim().length > 2000 ? 'problem.closeNoteLong' : null)

// ── refusals ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A refusal in our words: a held code (`held/<CODE>`), a stale version, the person's right, a field, or a failure. */
export function refusalOf(error: unknown): string {
  if (!isApiError(error)) return 'refused.failed'
  const held = error.issues.map(issuePath).find((path) => path.startsWith('held/'))
  if (held) return `held.${held.slice(5)}`
  if (error.kind === 'conflict') return 'refused.stale'
  if (error.kind === 'forbidden') return 'refused.forbiddenOffice'
  if (error.kind === 'not_found') return 'refused.notFound'
  if (error.kind === 'invalid') return 'refused.invalid'
  if (error.kind === 'unavailable') return 'refused.network'
  return 'refused.failed'
}

/** A read's failure in our words. */
export function readProblemOf(error: unknown): string {
  if (!isApiError(error)) return 'read.failed'
  if (error.kind === 'forbidden') return 'read.forbidden'
  if (error.kind === 'not_found') return 'read.notFound'
  if (error.kind === 'unavailable') return 'read.network'
  return 'read.failed'
}

/** The reports' CSV (the selection): never the reporter, what happened or anything of an injury. */
export function reportsCsv(rows: readonly ReportRow[], words: { header: readonly string[]; source: (code: string) => string; status: (code: string) => string; outcome: (code: string) => string }): string {
  const cell = (value: string | null | undefined) => {
    const text = value ?? ''
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = rows.map((row) => {
    const garment = garmentOf(row)
    return [row.number, row.receivedAt, words.source(row.source), row.party?.legalName ?? '', garment.serial ?? '', garment.batch ?? '', garment.style ?? '', row.accident ? words.outcome(row.accident.outcome) : '', row.case?.number ?? '', words.status(row.status)].map(cell).join(',')
  })
  return [words.header.map(cell).join(','), ...lines].join('\n')
}
