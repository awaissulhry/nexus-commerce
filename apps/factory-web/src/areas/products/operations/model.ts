import { minutesOf, OPERATION_CODE, sameMinutes, WORK_CENTRE_KINDS } from '@nexus/factory-domain/product/routing/operations'
import { OPERATION_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { addressBar, termOfAddress, valuesIn } from '../../../list-frame/filters/model'
import { csvOf, type LibraryCan } from '../library/model'
import type { OperationQuery, OperationRow, OperationView, WhereUsed } from './api'

/**
 * Operation library rules (SCR-049), pure: the saved views and tiles (each a filter the API applies), the New
 * operation draft (code, name per language, department, machine, skill, standard minutes, instructions) checked with
 * the domain's own minute rule, the held reasons (the code is frozen once a routing copied it), the rows of Where used
 * a person may update to the library value (draft revisions only), and the CSV.
 */

export { WORK_CENTRE_KINDS }
export type WorkCentreKind = (typeof WORK_CENTRE_KINDS)[number]

// B-W2b-235: 'smv' = the SMV changes waiting for approval (the W2b tile; its rows are the waiting proposals, not operations).
export const OPERATION_VIEWS = ['open', 'unused', 'differs', 'archived', 'all', 'smv'] as const
export type OperationListView = (typeof OPERATION_VIEWS)[number]
export const OPERATION_TILES = ['unused', 'differs'] as const satisfies readonly OperationListView[]
export type OperationTile = (typeof OPERATION_TILES)[number]

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07): the list and its tiles are read only for product.routing.view — GET /product/operations asks it
 * (factory-api product/operations/manifest.ts). Anyone else (sales) sees the list's own "forbidden" state at once and nothing is asked
 * (before: the list and the 2 tile counts went out and came back 403, console errors behind the same words). Null: read.
 */
export const operationsHeld = (can: Pick<LibraryCan, 'operations'>): string | null => (can.operations ? null : 'problem.read.forbidden')

export const viewOf = (value: string | null | undefined): OperationListView => ((OPERATION_VIEWS as readonly string[]).includes(value ?? '') ? (value as OperationListView) : 'open')

export function viewQuery(view: OperationListView): OperationQuery {
  switch (view) {
    case 'unused':
      return { usage: 'UNUSED' }
    case 'differs':
      return { usage: 'DIFFERS' }
    case 'archived':
      return { status: 'ARCHIVED' }
    case 'all':
      return { status: 'ALL' }
    default:
      return {}
  }
}

export interface OperationFilters {
  view: OperationListView
  q: string
  /** A department (work centre kind) of an older link, or ''. */
  kind: '' | WorkCentreKind
  /** N33: the filter bar's own term (`?f=`), and the one of the SMV changes waiting (`?f2=`), a list of its own. */
  f: string
  f2: string
}

export const NO_FILTERS: OperationFilters = { view: 'open', q: '', kind: '', f: '', f2: '' }

/** The filters in the address (`?view=unused&q=…&f=…`), so a filtered list can be shared. */
export function filtersOf(params: Pick<URLSearchParams, 'get'> | null): OperationFilters {
  const kind = params?.get('kind') ?? ''
  return { view: viewOf(params?.get('view')), q: params?.get('q') ?? '', kind: (WORK_CENTRE_KINDS as readonly string[]).includes(kind) ? (kind as WorkCentreKind) : '', f: termOfAddress(params), f2: termOfAddress(params, 'f2') }
}

export function searchOf(filters: OperationFilters): string {
  const search = new URLSearchParams()
  if (filters.view !== 'open') search.set('view', filters.view)
  if (filters.kind) search.set('kind', filters.kind)
  if (filters.q.trim()) search.set('q', filters.q.trim())
  if (filters.f) search.set('f', filters.f)
  if (filters.f2) search.set('f2', filters.f2)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** N33: the bar beside the older terms. "In no routing" speaks about the bar's Used; the archived ones are its Status. */
export const OPERATION_BAR = addressBar<typeof OPERATION_FILTERS, OperationFilters>(OPERATION_FILTERS, {
  views: { key: 'view', field: 'status', states: { archived: 'ARCHIVED' }, all: 'all', base: 'open', about: { unused: 'used' } },
  older: { department: (filters) => filters.kind || null },
  cleared: { kind: '' },
})

/** The views of the Rows menu: the bar's Status says the archived ones. */
export const MENU_VIEWS = OPERATION_VIEWS.filter((view) => view !== 'archived')

/** The list's query: the view, the search and the bar's term; a state asked looks in every operation, not only in the active ones. */
export function listQuery(filters: OperationFilters, cursor: string | null): OperationQuery {
  const f = OPERATION_BAR.term(filters)
  return { ...viewQuery(filters.view), ...(valuesIn(OPERATION_FILTERS, f, 'status').length > 0 ? { status: 'ALL' } : {}), q: filters.q, f: f || undefined, cursor }
}

/** What a tile counts: its view under the search and the bar, so its number is its press. */
export const tileQuery = (filters: OperationFilters, tile: OperationTile): OperationQuery => ({ ...viewQuery(tile), q: filters.q, f: OPERATION_BAR.counts(filters, tile) })

// ---- minutes in words ---------------------------------------------------------------------------------------------------

/** Typed minutes ("4,25" or "4.25") as the API wants them, or why not: '' → 'empty', bad → 'invalid'. */
export function minutesInput(text: string): { ok: true; minutes: string } | { ok: false; reason: 'empty' | 'invalid' } {
  const value = text.trim().replace(/\s/g, '').replace(',', '.')
  if (value === '') return { ok: false, reason: 'empty' }
  const outcome = minutesOf(value)
  return outcome.ok ? { ok: true, minutes: outcome.minutes } : { ok: false, reason: 'invalid' }
}

/** "+0,4 min" / "−0,2 min" for a difference (step − library). */
export function differenceText(difference: string, locale: 'it' | 'en'): string {
  const value = Number(difference)
  if (!Number.isFinite(value) || value === 0) return '0'
  const text = new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 3, signDisplay: 'always' }).format(value)
  return text.replace('-', '−')
}

// ---- the New operation draft --------------------------------------------------------------------------------------------

export interface OperationDraft {
  companyId: string | null
  code: string
  name: string
  nameIt: string
  nameEn: string
  workCentreKind: WorkCentreKind
  machineType: string
  skill: string
  minutes: string
  instructions: string
}

export const emptyDraft = (companyId: string | null): OperationDraft => ({ companyId, code: '', name: '', nameIt: '', nameEn: '', workCentreKind: 'SEWING', machineType: '', skill: '', minutes: '', instructions: '' })

/** Create is held with the first thing to fix (a message key). */
export function createHeld(draft: OperationDraft, busy: boolean): string | null {
  if (!OPERATION_CODE.test(draft.code.trim().toUpperCase())) return 'newOperation.held.code'
  if (draft.name.trim() === '') return 'newOperation.held.name'
  const minutes = minutesInput(draft.minutes)
  if (!minutes.ok) return minutes.reason === 'empty' ? 'newOperation.held.minutes' : 'newOperation.held.minutesInvalid'
  if (busy) return 'held.busy'
  return null
}

const textOrNull = (value: string): string | null => (value.trim() === '' ? null : value.trim())

export function namesOf(it: string, en: string): { it?: string; en?: string } | null {
  const names = { ...(it.trim() ? { it: it.trim() } : {}), ...(en.trim() ? { en: en.trim() } : {}) }
  return Object.keys(names).length ? names : null
}

export function bodyOf(draft: OperationDraft) {
  const minutes = minutesInput(draft.minutes)
  return {
    companyId: draft.companyId,
    code: draft.code.trim().toUpperCase(),
    name: draft.name.trim(),
    nameI18n: namesOf(draft.nameIt, draft.nameEn),
    workCentreKind: draft.workCentreKind,
    machineType: textOrNull(draft.machineType),
    skill: textOrNull(draft.skill),
    standardMinutes: minutes.ok ? minutes.minutes : '',
    instructions: textOrNull(draft.instructions),
  }
}

// ---- held reasons -------------------------------------------------------------------------------------------------------

/** The code changes only while no routing copied it (the API refuses it otherwise). */
export const codeFrozen = (operation: Pick<OperationRow, 'usedIn'>): boolean => operation.usedIn > 0

export function archiveHeld(rows: readonly OperationRow[], can: Pick<LibraryCan, 'operationsManage'>): string | null {
  if (!can.operationsManage) return 'held.noManage'
  if (rows.some((row) => row.status === 'ARCHIVED')) return 'list.bulk.archiveHeld'
  return null
}

export function reactivateHeld(rows: readonly OperationRow[], can: Pick<LibraryCan, 'operationsManage'>): string | null {
  if (!can.operationsManage) return 'held.noManage'
  if (rows.some((row) => row.status !== 'ARCHIVED')) return 'list.bulk.reactivateHeld'
  return null
}

/**
 * Why a Where used row cannot be updated to the library value, or null: only a DRAFT revision's step changes (a released
 * routing is frozen: a new revision takes the library's minutes), and only when it differs.
 */
export function updateHeld(row: WhereUsed, operation: Pick<OperationView, 'standardMinutes' | 'status'>): string | null {
  if (row.revision.status !== 'DRAFT') return row.revision.status === 'RELEASED' ? 'operation.used.held.released' : 'operation.used.held.obsolete'
  if (sameMinutes(row.standardMinutes, operation.standardMinutes)) return 'operation.used.held.same'
  return null
}

export const STATUS_TONE = { ACTIVE: 'success', ARCHIVED: 'neutral' } as const

// B-W2b-235: Machine & settings (design operation.machine) after Minutes.
export const OPERATION_TABS = ['definition', 'minutes', 'machine', 'whereused'] as const
export type OperationTab = (typeof OPERATION_TABS)[number]
export const tabOf = (value: string | null | undefined): OperationTab => ((OPERATION_TABS as readonly string[]).includes(value ?? '') ? (value as OperationTab) : 'definition')

export function operationsCsv(rows: readonly OperationRow[], words: { header: readonly string[]; kind: (kind: string) => string; status: (status: string) => string }): string {
  return csvOf(
    words.header,
    rows.map((row) => [row.code, row.name, words.kind(row.workCentreKind), row.machineType ?? '', row.skill ?? '', row.standardMinutes, row.usedIn, row.differing, words.status(row.status)]),
  )
}
