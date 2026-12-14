/**
 * ISR v2 ST-6 — the Transfers page's address, as pure functions (P2 §3b). No React, no Next: the tests import it in Node.
 *
 *   TRANSFER_WINDOW                 the page's ONE window: `?transfer=TR-000128&tab=` (S06b)
 *   parseTransfersParams(search)    the page's state: view (list | suggested), new (S06a), q, stage, location, from, to,
 *                                   created, page, pageSize
 *   serializeTransfersParams(state) back to a query string; defaults are left out, every other key (the window's) stays
 *
 * Old keys, read and never written again: `?view=in-transit` (the Overview's In transit tile) → stage `in-transit`.
 */
import { toParams, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'

/** The transfer window (S06b): `?transfer=<number>&tab=lines|history`. */
export const TRANSFER_WINDOW: WindowSpec = { key: 'transfer', tabKey: 'tab' }
export const TRANSFER_WINDOW_TABS = ['lines', 'history'] as const
export type TransferWindowTab = (typeof TRANSFER_WINDOW_TABS)[number]

export function parseTransferTab(value: string | null | undefined): TransferWindowTab {
  const v = (value ?? '').trim().toLowerCase()
  return (TRANSFER_WINDOW_TABS as readonly string[]).includes(v) ? (v as TransferWindowTab) : 'lines'
}

/** The parts of the "Where transfers are" bar (S06), each a filter. Done = received, closed or cancelled in 30 days. */
export const TRANSFER_STAGES = ['draft', 'ready', 'in-transit', 'partly', 'done'] as const
export type TransferStage = (typeof TRANSFER_STAGES)[number]

/** The Created chip: made in the last 7 / 30 / 90 days. */
export const CREATED_CHOICES = ['7d', '30d', '90d'] as const
export type CreatedChoice = (typeof CREATED_CHOICES)[number]

export const TRANSFER_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_TRANSFER_PAGE_SIZE = 50

export type TransfersView = 'list' | 'suggested'

export interface TransfersParams {
  view: TransfersView
  /** `?new=1`: the New transfer dialog (S06a) is open. */
  creating: boolean
  q: string
  stage: TransferStage | null
  /** A warehouse code at either end. */
  location: string
  from: string
  to: string
  created: CreatedChoice | null
  page: number
  pageSize: number
}

export const DEFAULT_TRANSFERS_PARAMS: TransfersParams = {
  view: 'list', creating: false, q: '', stage: null, location: '', from: '', to: '', created: null, page: 1,
  pageSize: DEFAULT_TRANSFER_PAGE_SIZE,
}

const OWN_KEYS = ['view', 'new', 'q', 'stage', 'location', 'from', 'to', 'created', 'page', 'pageSize'] as const

function positive(value: string | null, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  const v = (value ?? '').trim().toLowerCase()
  return (allowed as readonly string[]).includes(v) ? (v as T) : null
}

const code = (value: string | null) => (value ?? '').trim().toUpperCase()

export function parseTransfersParams(search: SearchInput): TransfersParams {
  const p = toParams(search)
  const rawView = (p.get('view') ?? '').trim().toLowerCase()
  const pageSize = positive(p.get('pageSize'), DEFAULT_TRANSFER_PAGE_SIZE)
  return {
    view: rawView === 'suggested' ? 'suggested' : 'list',
    creating: p.get('new') === '1',
    q: (p.get('q') ?? '').trim(),
    stage: oneOf(p.get('stage'), TRANSFER_STAGES) ?? (rawView === 'in-transit' ? 'in-transit' : null),
    location: code(p.get('location')),
    from: code(p.get('from')),
    to: code(p.get('to')),
    created: oneOf(p.get('created'), CREATED_CHOICES),
    page: positive(p.get('page'), 1),
    pageSize: (TRANSFER_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_TRANSFER_PAGE_SIZE,
  }
}

/** The query for `state` on top of `keep` (the window's keys stay). Defaults left out. No '?'; '' when empty. */
export function serializeTransfersParams(state: TransfersParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (state.view === 'suggested') p.set('view', 'suggested')
  if (state.creating) p.set('new', '1')
  if (state.q) p.set('q', state.q)
  if (state.stage) p.set('stage', state.stage)
  if (state.location) p.set('location', state.location)
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.created) p.set('created', state.created)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_TRANSFER_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  return p.toString()
}

/** `?view=in-transit` (the Overview tile): replaced once with `?stage=in-transit`. */
export function hasLegacyTransfersKeys(search: SearchInput): boolean {
  return (toParams(search).get('view') ?? '').trim().toLowerCase() === 'in-transit'
}

/** How many filters narrow the list (Clear acts on them): search, stage, location, from, to, created. */
export function transfersFiltersOn(state: TransfersParams): number {
  return [state.q, state.stage, state.location, state.from, state.to, state.created].filter(Boolean).length
}

export function clearedTransfers(state: TransfersParams): TransfersParams {
  return { ...state, q: '', stage: null, location: '', from: '', to: '', created: null, page: 1 }
}

/** The address carries list state: a saved default view lands only on a bare address. */
export function hasTransfersState(search: SearchInput): boolean {
  const p = toParams(search)
  return ['q', 'stage', 'location', 'from', 'to', 'created'].some((key) => p.has(key))
}
