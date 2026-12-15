/**
 * ISR v2 IN-1 — Inbound addresses, as pure functions (P2 §3a). No React, no Next: the tests import it in Node.
 *
 *   SHIPMENT_WINDOW                    the area's ONE window: `?shipment=<id>&tab=` (I12–I19), shared WindowHost spec;
 *                                      the PO page's old `?shipmentId=` opens it too
 *   parseArrivalsParams(search)        Arrivals' state from its address (stage, late, trash, q, view, warehouse, supplier,
 *                                      eta, type, page, pageSize, new); the old InboundWorkspace keys still read
 *   serializeArrivalsParams(state)     back to a query string; defaults are left out, so a plain visit stays `/fulfillment/inbound`
 *   arrivalsStatuses(stage)            the API `status` list of a stage (GET /fulfillment/inbound?status=)
 *
 * Old keys (the 12-09 InboundWorkspace and the links into it), read and never written again:
 *   `?search=`         → `q`
 *   `?deleted=true`    → `trash=1`
 *   `?delayed=true`    → `late=1`
 *   `?status=<S>[,…]`  → the stage holding every status named (`IN_TRANSIT` → in-transit); a mix → all
 *                        (with `stage=all` in the same address, `status` is All stages' Status chip, I05 — not an old key)
 *
 * IN-2 adds `sort` (I01 "Sort: ETA, soonest") and All stages' Status chip (`stage=all&status=OPEN,RECONCILED`).
 * X07 adds `urgent=1` (the Urgent chip: shipments with an Out / Critical line SKU) and `sort=urgent` ("Urgent first, then ETA").
 */
import { toParams, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'

export const SHIPMENT_WINDOW_TABS = ['lines', 'receipts', 'problems', 'costs', 'files', 'history'] as const
export type ShipmentWindowTab = (typeof SHIPMENT_WINDOW_TABS)[number]

/** The Inbound window (I12–I19): `?shipment=<id>&tab=<tab>`; the PO page's old `?shipmentId=` holds the same id. */
export const SHIPMENT_WINDOW: WindowSpec = {
  key: 'shipment', tabKey: 'tab',
  legacy: [{ key: 'shipmentId', resolve: 'rename' }],
}

/** A window tab from the address; anything else → the first tab. */
export function parseShipmentTab(value: string | null | undefined): ShipmentWindowTab {
  const v = (value ?? '').trim().toLowerCase()
  return (SHIPMENT_WINDOW_TABS as readonly string[]).includes(v) ? (v as ShipmentWindowTab) : 'lines'
}

/** Arrivals' tabs = the strip's nodes before the branch (I01–I05). */
export const ARRIVALS_STAGES = ['expected', 'in-transit', 'receiving', 'done', 'all'] as const
export type ArrivalsStage = (typeof ARRIVALS_STAGES)[number]
export const DEFAULT_ARRIVALS_STAGE: ArrivalsStage = 'expected'

/** The shipment statuses (API `InboundStatus`) each stage lists. `all` = no status filter. */
const STAGE_STATUSES: Record<Exclude<ArrivalsStage, 'all'>, readonly string[]> = {
  expected: ['DRAFT', 'SUBMITTED'],
  'in-transit': ['IN_TRANSIT'],
  receiving: ['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'],
  done: ['RECEIVED', 'RECONCILED', 'CLOSED', 'CANCELLED'],
}

/** The API `status` list of a stage; empty for `all`. */
export function arrivalsStatuses(stage: ArrivalsStage): readonly string[] {
  return stage === 'all' ? [] : STAGE_STATUSES[stage]
}

/** The stage that holds every old status named (a comma list); a mix or an unknown status → all. */
export function stageOfStatuses(value: string): ArrivalsStage {
  const statuses = value.split(',').map(s => s.trim().toUpperCase()).filter(s => s && s !== 'ALL')
  if (statuses.length === 0) return 'all'
  const stages = new Set(statuses.map(s => (Object.keys(STAGE_STATUSES) as Exclude<ArrivalsStage, 'all'>[]).find(st => STAGE_STATUSES[st].includes(s)) ?? 'all'))
  return stages.size === 1 ? [...stages][0] : 'all'
}

/** IB-3 (N11) ETA parts (= the API's `eta` list). */
export const ETA_PARTS = ['late', 'today', 'week', 'later', 'none'] as const
export type EtaPart = (typeof ETA_PARTS)[number]

export const INBOUND_TYPES = ['SUPPLIER', 'MANUFACTURING', 'TRANSFER', 'FBA'] as const
export type InboundTypeFilter = (typeof INBOUND_TYPES)[number]

/** The shared grid footer's choices (DESIGN-BRIEF Addendum 1). */
export const ARRIVALS_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_ARRIVALS_PAGE_SIZE = 50

/** I05: All stages' Status chip — the 10 live statuses and the "Open" group (the 7 not yet done, as the old page had it). */
export const INBOUND_STATUSES = [
  'DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'RECONCILED', 'CLOSED', 'CANCELLED',
] as const
export type InboundStatusName = (typeof INBOUND_STATUSES)[number]
export const OPEN_GROUP = 'OPEN'
export const OPEN_STATUSES: readonly InboundStatusName[] = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED', 'RECEIVED']
export type StatusPick = InboundStatusName | typeof OPEN_GROUP
const STATUS_PICKS: readonly StatusPick[] = [OPEN_GROUP, ...INBOUND_STATUSES]

/** I01 "Sort": the API's sortBy / sortDir. ETA soonest first is the default (shipments with no ETA last). */
export const ARRIVALS_SORTS = ['eta', 'urgent', 'newest', 'updated'] as const
export type ArrivalsSort = (typeof ARRIVALS_SORTS)[number]
export const DEFAULT_ARRIVALS_SORT: ArrivalsSort = 'eta'
const SORT_API: Record<ArrivalsSort, { sortBy: string; sortDir: 'asc' | 'desc' }> = {
  eta: { sortBy: 'expectedAt', sortDir: 'asc' },
  // X07: Out count, then Critical count, then ETA soonest, then newest (the server ranks every page; supply off → ignored).
  urgent: { sortBy: 'urgent', sortDir: 'asc' },
  newest: { sortBy: 'createdAt', sortDir: 'desc' },
  updated: { sortBy: 'updatedAt', sortDir: 'desc' },
}

export interface ArrivalsParams {
  stage: ArrivalsStage
  /** All stages only (I05): the Status chip's picks; [] = every status. */
  statuses: StatusPick[]
  sort: ArrivalsSort
  /** The strip's Late node (I07): on-the-way shipments with ETA before today (API eta=late). */
  late: boolean
  /** X07: only shipments with an Out / Critical line SKU (API urgent=1). */
  urgent: boolean
  /** The bin (I06). */
  trash: boolean
  q: string
  /** A saved view's id; '' = none chosen (the default view applies). */
  view: string
  warehouse: string[]
  /** Supplier ids; `own` = own manufacturing. */
  supplier: string[]
  eta: EtaPart[]
  type: InboundTypeFilter[]
  page: number
  pageSize: number
  /** The New inbound dialog is open (I11). */
  newInbound: boolean
}

export const DEFAULT_ARRIVALS_PARAMS: ArrivalsParams = {
  stage: DEFAULT_ARRIVALS_STAGE, statuses: [], sort: DEFAULT_ARRIVALS_SORT, late: false, urgent: false, trash: false, q: '', view: '', warehouse: [], supplier: [], eta: [], type: [],
  page: 1, pageSize: DEFAULT_ARRIVALS_PAGE_SIZE, newInbound: false,
}

/** A comma list, trimmed, de-duplicated, in first-seen order. */
function list(value: string | null): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map(v => v.trim()).filter(Boolean))]
}

/** The values of `allowed` named in a comma list, in the list's order (case ignored); the rest dropped. */
function pick<T extends string>(value: string | null, allowed: readonly T[]): T[] {
  const out: T[] = []
  for (const raw of list(value)) {
    const hit = allowed.find(a => a.toLowerCase() === raw.toLowerCase())
    if (hit && !out.includes(hit)) out.push(hit)
  }
  return out
}

function positive(value: string | null, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

const yes = (value: string | null) => value === '1' || value === 'true'

export function parseArrivalsParams(search: SearchInput): ArrivalsParams {
  const p = toParams(search)
  const rawStage = (p.get('stage') ?? '').trim().toLowerCase()
  const stage: ArrivalsStage = (ARRIVALS_STAGES as readonly string[]).includes(rawStage)
    ? (rawStage as ArrivalsStage)
    : p.get('status') ? stageOfStatuses(p.get('status')!) : DEFAULT_ARRIVALS_STAGE
  const pageSize = positive(p.get('pageSize'), DEFAULT_ARRIVALS_PAGE_SIZE)
  const rawSort = (p.get('sort') ?? '').trim().toLowerCase()
  return {
    stage,
    statuses: rawStage === 'all' ? pick(p.get('status'), STATUS_PICKS) : [],
    sort: (ARRIVALS_SORTS as readonly string[]).includes(rawSort) ? (rawSort as ArrivalsSort) : DEFAULT_ARRIVALS_SORT,
    late: yes(p.get('late')) || p.get('delayed') === 'true',
    urgent: yes(p.get('urgent')),
    trash: yes(p.get('trash')) || p.get('deleted') === 'true',
    q: (p.get('q') ?? p.get('search') ?? '').trim(),
    view: (p.get('view') ?? '').trim(),
    warehouse: list(p.get('warehouse')),
    supplier: list(p.get('supplier')),
    eta: pick(p.get('eta'), ETA_PARTS),
    type: pick(p.get('type'), INBOUND_TYPES),
    page: positive(p.get('page'), 1),
    pageSize: (ARRIVALS_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_ARRIVALS_PAGE_SIZE,
    newInbound: yes(p.get('new')),
  }
}

/** Keys this file owns (old ones included): written fresh by `serializeArrivalsParams`, every other key kept. */
const OWN_KEYS = [
  'stage', 'sort', 'late', 'urgent', 'trash', 'q', 'view', 'warehouse', 'supplier', 'eta', 'type', 'page', 'pageSize', 'new',
  'search', 'deleted', 'delayed', 'status', 'sortBy', 'sortDir',
] as const

/**
 * The query for `state`, on top of `keep` (the window's keys and any other key stay). Defaults are left out; old keys
 * are never written. Returns the query without '?', '' when empty.
 */
export function serializeArrivalsParams(state: ArrivalsParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (state.stage !== DEFAULT_ARRIVALS_STAGE) p.set('stage', state.stage)
  if (state.stage === 'all' && state.statuses.length) p.set('status', state.statuses.join(','))
  if (state.sort !== DEFAULT_ARRIVALS_SORT) p.set('sort', state.sort)
  if (state.late) p.set('late', '1')
  if (state.urgent) p.set('urgent', '1')
  if (state.trash) p.set('trash', '1')
  if (state.q) p.set('q', state.q)
  if (state.view) p.set('view', state.view)
  if (state.warehouse.length) p.set('warehouse', state.warehouse.join(','))
  if (state.supplier.length) p.set('supplier', state.supplier.join(','))
  if (state.eta.length) p.set('eta', state.eta.join(','))
  if (state.type.length) p.set('type', state.type.join(','))
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_ARRIVALS_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  if (state.newInbound) p.set('new', '1')
  return p.toString()
}

/** The address carries an old key: the page replaces it once with the new spelling (`router.replace`). */
export function hasLegacyArrivalsKeys(search: SearchInput): boolean {
  const p = toParams(search)
  // `status` beside `stage=all` is the Status chip (I05), not the old key.
  const statusIsOld = p.has('status') && (p.get('stage') ?? '').trim().toLowerCase() !== 'all'
  return statusIsOld || ['search', 'deleted', 'delayed'].some(key => p.has(key))
}

/** The Late node's stages (the strip counts on-the-way shipments only: API inbound-strip `late`). */
export const LATE_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT'] as const

/**
 * The query of GET /api/fulfillment/inbound for Arrivals' state (no '?'). Late = eta=late on the on-the-way stages, so
 * the list holds exactly the strip's Late number; with an on-the-way stage too, only that stage (Receiving / Done: Late wins).
 */
export function arrivalsApiQuery(state: ArrivalsParams): string {
  const p = new URLSearchParams()
  let statuses: readonly string[] = state.stage === 'all' && state.statuses.length
    ? [...new Set(state.statuses.flatMap(s => (s === OPEN_GROUP ? OPEN_STATUSES : [s])))]
    : arrivalsStatuses(state.stage)
  const eta = new Set<string>(state.eta)
  // Trash (I06) holds every binned shipment, whatever its stage: the stage and Late do not narrow it.
  if (state.trash) statuses = []
  if (state.late && !state.trash) {
    const onTheWay = statuses.filter(s => (LATE_STATUSES as readonly string[]).includes(s))
    statuses = onTheWay.length ? onTheWay : LATE_STATUSES
    eta.clear()
    eta.add('late')
  }
  if (statuses.length) p.set('status', statuses.join(','))
  if (eta.size) p.set('eta', [...eta].join(','))
  if (state.trash) p.set('deleted', 'true')
  if (state.q) p.set('search', state.q)
  if (state.warehouse.length) p.set('warehouseId', state.warehouse.join(','))
  if (state.supplier.length) p.set('supplierId', state.supplier.join(','))
  if (state.type.length === 1) p.set('type', state.type[0])
  if (state.urgent) p.set('urgent', '1')
  p.set('sortBy', SORT_API[state.sort].sortBy)
  p.set('sortDir', SORT_API[state.sort].sortDir)
  // Board I04: Done = ended in the last 30 days (= the strip's Done · 30 d; API IN-1b doneDays). Older ones: All stages.
  if (state.stage === 'done' && !state.trash) p.set('doneDays', '30')
  p.set('page', String(state.page))
  p.set('pageSize', String(state.pageSize))
  return p.toString()
}

// ── Receive (IN-7, boards I20–I23, I43): `/fulfillment/inbound/receive?shipment=<id>&line=<id>` ──

export const RECEIVE_PATH = '/fulfillment/inbound/receive'

/** The Receive desk's address: one shipment open (I21) and its open line; neither = the desk start (I20). */
export interface ReceiveParams {
  shipment: string | null
  line: string | null
}

const idOf = (value: string | null) => {
  const v = (value ?? '').trim()
  return v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null
}

/** A line without its shipment means nothing: it is dropped. Ids with other characters are not ids. */
export function parseReceiveParams(search: SearchInput): ReceiveParams {
  const p = toParams(search)
  const shipment = idOf(p.get('shipment'))
  return { shipment, line: shipment ? idOf(p.get('line')) : null }
}

/** The workspace-free address of the desk, a shipment on it, or one of its lines. */
export function receiveHref(params: Partial<ReceiveParams> = {}): string {
  const p = new URLSearchParams()
  const shipment = idOf(params.shipment ?? null)
  if (shipment) {
    p.set('shipment', shipment)
    const line = idOf(params.line ?? null)
    if (line) p.set('line', line)
  }
  const qs = p.toString()
  return qs ? `${RECEIVE_PATH}?${qs}` : RECEIVE_PATH
}
