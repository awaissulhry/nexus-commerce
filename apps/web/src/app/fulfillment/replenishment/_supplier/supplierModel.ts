/**
 * ISR v2 RE-4 — Replenishment › By supplier, the page's pure logic (boards R07, R07b, R07P, R10). No React, no Next: the
 * tests import it in Node.
 *
 *   bySupplierAddress / bySupplierQuery   the page's state in the address (?supplier= picks one, ?view=in-house, filters)
 *   supplierGroups                        the suggestions that need an order, one group per supplier, labelled by NAME
 *                                         (from the supplier record, else the row; never an id tail, RE-1 #22); made
 *                                         SKUs are not here (Made in house); SKUs with no supplier sit in one last group
 *   lines already on a draft              left out of the group's units and value, named "already on PO-2655" (B4), only
 *                                         when the drafts cover the need; a draft that holds too little is raised
 *   supplierStep                          the supplier's one button: Draft PO · Raise PO-… 1 → 22 · Add n lines · Open PO-…
 *   moqState / roundUpToMoq               MOQ met / below per SKU, the short units, the rounded quantities
 *   fillShort / topUps / topUpCap         container fill "78 % · 20 ft FCL"; the top-up, capped at 90 days of sales
 *   leadTimeWords                         "52 ± 9 d (stated 45)" · "71 % on time · 14 POs"; under 3 POs: too few to measure
 *   valueShare                            "Value to order €37,244 from 5 suppliers · 1 SKU has no supplier"
 *   toDraftGroups / supplierDraftIntent   the R10 draft through the Suggestions bulk model (one POST, one key per press)
 *
 * The level of a line is its supply status (`levelOf`), as on Suggestions, the strip and the desk; never the old urgency.
 * Money: € first, full euros (`euros`), a foreign unit cost in small text after it. A number no read gives is "—".
 */
import { SUPPLY_LEVELS, supplySeverity, type SupplyLevel } from '@nexus/shared/supply-status'
import { waitsForOrder } from '../_lib/dismissed'
import { lineStart, orders, stepQty, type DraftGroup, type DraftLine } from '../_suggestions/bulkModel'
import { euros, joinDraftOf, openDraftOf, raiseWords, rowValueCents, supplierDrafts, type ContainerFill, type OpenPoRef, type SuggestionRow } from '../_suggestions/suggestionsModel'
import { LEVEL_WORDS, ladderCounts, levelOf, type LevelCounts } from '../_suggestions/supplyModel'
import { levelsFromUrgency, type Urgency } from '../_lib/replParams'
import { toParams, type SearchInput } from '../../_area/window/windowParam'

export { euros }

// ── The reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One supplier of GET /api/fulfillment/suppliers (the fields the page reads). */
export interface SupplierInfo {
  id: string
  name: string
  country?: string | null
  defaultCurrency?: string | null
  email?: string | null
  phone?: string | null
  contactName?: string | null
  paymentTerms?: string | null
  leadTimeDays?: number | null
  /** Prisma Decimal: a string on the wire. */
  leadTimeStdDevDays?: number | string | null
  leadTimeSampleCount?: number | null
  autoTriggerEnabled?: boolean
  updatedAt?: string | null
}

/** GET /api/fulfillment/suppliers/:id/scorecard (the fields the page reads). */
export interface Scorecard {
  leadTime: { stated: number | null; observedAvgDays: number | null; sampleCount: number }
  onTime: { arrivedCount: number; onTimeCount: number; percent: number | null }
  spend: { poCount: number }
}

export function suppliersFrom(body: unknown): SupplierInfo[] | null {
  const b = body as { items?: unknown } | null
  if (!b || !Array.isArray(b.items)) return null
  return (b.items as SupplierInfo[]).filter(s => s && typeof s.id === 'string')
}

// ── The address ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const SHIPS = ['sea', 'air', 'road', 'none'] as const
export type Ship = (typeof SHIPS)[number]
export const SHIP_WORDS: Record<Ship, string> = { sea: 'Sea', air: 'Air', road: 'Road', none: 'No ship profile' }

export const PAGE_SIZES = [25, 50, 100, 200] as const

export interface BySupplierState {
  view: 'suppliers' | 'in-house'
  /** The supplier shown open (its lines under its row), or null. */
  supplier: string | null
  q: string
  /** A supplier shows when it has a line at one of these (`supply=`; an old `urgency=` link becomes its levels). */
  supply: SupplyLevel[]
  ship: Ship[]
  moq: 'met' | 'below' | null
  autoPo: 'on' | 'off' | null
  page: number
  pageSize: number
}

const list = (raw: string | null) => (raw ?? '').split(',').map(s => s.trim()).filter(Boolean)

export function bySupplierAddress(search: SearchInput): BySupplierState {
  const p = toParams(search)
  const asked = new Set(list(p.get('supply')).map(s => s.toUpperCase()))
  const supply = SUPPLY_LEVELS.filter(l => asked.has(l))
  const ship = new Set(list(p.get('ship')).map(s => s.toLowerCase()))
  const moq = p.get('moq')
  const auto = p.get('autoPo')
  const page = Number(p.get('page'))
  const size = Number(p.get('pageSize'))
  return {
    view: p.get('view') === 'in-house' ? 'in-house' : 'suppliers',
    supplier: p.get('supplier')?.trim() || null,
    q: p.get('q') ?? '',
    supply: supply.length ? supply : levelsFromUrgency(list(p.get('urgency'))),
    ship: SHIPS.filter(s => ship.has(s)),
    moq: moq === 'met' || moq === 'below' ? moq : null,
    autoPo: auto === 'on' || auto === 'off' ? auto : null,
    page: Number.isInteger(page) && page > 1 ? page : 1,
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

/** Back to a query (no '?'); defaults left out. */
export function bySupplierQuery(s: BySupplierState): string {
  const out = new URLSearchParams()
  if (s.view === 'in-house') out.set('view', 'in-house')
  if (s.supplier) out.set('supplier', s.supplier)
  if (s.q) out.set('q', s.q)
  if (s.supply.length) out.set('supply', s.supply.join(','))
  if (s.ship.length) out.set('ship', s.ship.join(','))
  if (s.moq) out.set('moq', s.moq)
  if (s.autoPo) out.set('autoPo', s.autoPo)
  if (s.page > 1) out.set('page', String(s.page))
  if (s.pageSize !== 50) out.set('pageSize', String(s.pageSize))
  return out.toString()
}

export function hasFilters(s: BySupplierState): boolean {
  return !!(s.q || s.supply.length || s.ship.length || s.moq || s.autoPo)
}

export function clearFilters(s: BySupplierState): BySupplierState {
  return { ...s, q: '', supply: [], ship: [], moq: null, autoPo: null, page: 1 }
}

/** "Supply status: Critical · Shipping: Air" — the filtered-empty state names what hides the suppliers (R07b). */
export function filterWords(s: BySupplierState): string {
  const parts: string[] = []
  if (s.q) parts.push(`Search: "${s.q}"`)
  if (s.supply.length) parts.push(`Supply status: ${s.supply.map(l => LEVEL_WORDS[l]).join(', ')}`)
  if (s.ship.length) parts.push(`Shipping: ${s.ship.map(x => SHIP_WORDS[x]).join(', ')}`)
  if (s.moq) parts.push(`MOQ: ${s.moq === 'met' ? 'met' : 'below'}`)
  if (s.autoPo) parts.push(`Auto-PO: ${s.autoPo}`)
  return parts.join(' · ')
}

// ── Groups ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SupplierLine extends Pick<DraftLine, 'row' | 'ask' | 'raise'> {
  /** The quantity that goes on the PO: what is still to order, or the person's own. */
  qty: number
  /** Why it does not go: "already on PO-2655" (the drafts cover its need). */
  leftOut: string | null
}

export interface MoqState {
  kind: 'met' | 'below' | 'none'
  /** The one MOQ every line shares ("60 a SKU"); null when they differ or none has one. */
  perSku: number | null
  /** Units short of the MOQ over the lines that go. */
  short: number
}

export interface SupplierGroup {
  /** The supplier id, or `none` (SKUs with no supplier). */
  key: string
  supplierId: string | null
  /** The supplier's NAME (never an id tail). */
  name: string
  info: SupplierInfo | null
  lines: SupplierLine[]
  /** The worst supply status of its lines, and how many lines are at each level. */
  worst: SupplyLevel
  levels: LevelCounts
  /** Units and value of the lines that go (not those already on a draft). */
  units: number
  valueCents: number
  /** Lines that go with no known cost (their value is not in `valueCents`). */
  noCost: number
  currency: string
  fxRate: number | null
  leadTimeDays: number | null
  moq: MoqState
  /** The earliest order-by of the lines that go. */
  orderByInDays: number | null
  orderByDate: string | null
  /** The supplier's open draft that new lines join, and how many of these lines a draft already covers. */
  openDraft: OpenPoRef | null
  onDraft: number
  fill: ContainerFill | null
  ship: Ship
}

export const NO_SUPPLIER = 'none'

/** The supplier's name: its record, else the row's; never an id ("Supplier 8f3a…" was RE-1 #22). */
export function supplierName(info: SupplierInfo | null | undefined, rows: readonly SuggestionRow[]): string {
  const own = info?.name?.trim()
  if (own) return own
  const fromRow = rows.find(r => r.supplierName?.trim())?.supplierName?.trim()
  return fromRow || 'Supplier without a name'
}

/** The shipping profile's mode in a word for the filter: SEA_* → sea, AIR → air, ROAD → road; no profile → none. */
export function shipOf(fill: Pick<ContainerFill, 'mode'> | null | undefined): Ship {
  const m = (fill?.mode ?? '').toUpperCase()
  if (m.startsWith('SEA')) return 'sea'
  if (m === 'AIR') return 'air'
  if (m === 'ROAD') return 'road'
  return 'none'
}

const sending = (lines: readonly SupplierLine[]) => lines.filter(orders)

export function moqState(lines: readonly SupplierLine[]): MoqState {
  const go = sending(lines)
  const moqs = go.map(l => l.row.moq ?? 0).filter(m => m > 0)
  if (!moqs.length) return { kind: 'none', perSku: null, short: 0 }
  const short = go.reduce((s, l) => s + Math.max(0, (l.row.moq ?? 0) - l.qty), 0)
  const perSku = moqs.every(m => m === moqs[0]) ? moqs[0] : null
  return { kind: short > 0 ? 'below' : 'met', perSku, short }
}

/** "MOQ met" / "Below MOQ" and its line: "60 a SKU · 20 short", "MOQ per SKU". */
export function moqWords(m: MoqState): { label: string | null; sub: string } {
  if (m.kind === 'none') return { label: null, sub: 'No MOQ' }
  const per = m.perSku != null ? `${m.perSku} a SKU` : 'MOQ per SKU'
  return m.kind === 'met' ? { label: 'MOQ met', sub: per } : { label: 'Below MOQ', sub: `${per} · ${m.short} short` }
}

/** Every line that goes, raised to its MOQ in whole case packs (lines at or over their MOQ keep their quantity). */
export function roundUpToMoq(g: Pick<SupplierGroup, 'lines'>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of sending(g.lines)) {
    const moq = l.row.moq ?? 0
    if (moq > 0 && l.qty < moq) out[l.row.productId] = stepQty(l.row, moq)
  }
  return out
}

/** Every number of a supplier that comes from its lines. */
function lineTotals(supplierId: string | null, lines: SupplierLine[]) {
  const { levels } = ladderCounts(lines.map(l => l.row))
  const go = supplierId ? sending(lines) : lines
  let units = 0, valueCents = 0, noCost = 0
  for (const l of go) {
    units += l.qty
    const v = rowValueCents(l.row, l.qty)
    if (v == null) noCost++
    else valueCents += v
  }
  const first = go.filter(l => l.row.orderByInDays != null).sort((a, b) => (a.row.orderByInDays ?? 0) - (b.row.orderByInDays ?? 0))[0]?.row
  return {
    lines, levels, worst: SUPPLY_LEVELS.find(l => levels[l] > 0) ?? 'OK', units, valueCents, noCost,
    moq: supplierId ? moqState(lines) : { kind: 'none', perSku: null, short: 0 } as MoqState,
    orderByInDays: first?.orderByInDays ?? null,
    orderByDate: first?.orderByDate ?? null,
    onDraft: lines.filter(l => l.leftOut && supplierId).length,
  }
}

export interface GroupInput {
  rows: readonly SuggestionRow[]
  suppliers?: readonly SupplierInfo[] | null
  fills?: readonly ContainerFill[] | null
  /** The person's own quantities, by product id. */
  qty?: Readonly<Record<string, number>>
}

/**
 * The page's groups: the bought SKUs that need an order, one group per supplier (its id: a PO goes to one supplier
 * record), named from the supplier record; made SKUs left out (Made in house) and dismissed ones; SKUs with no supplier in the last group.
 * Sorted by worst supply status, then the earliest order-by, then name; "No supplier set" last.
 */
export function supplierGroups({ rows, suppliers, fills, qty = {} }: GroupInput): SupplierGroup[] {
  const byId = new Map((suppliers ?? []).map(s => [s.id, s]))
  const buckets = new Map<string, SuggestionRow[]>()
  for (const r of rows) {
    if (!waitsForOrder(r) || r.isManufactured) continue
    const key = r.preferredSupplierId ?? NO_SUPPLIER
    const b = buckets.get(key)
    if (b) b.push(r)
    else buckets.set(key, [r])
  }
  const groups: SupplierGroup[] = []
  for (const [key, members] of buckets) {
    const supplierId = key === NO_SUPPLIER ? null : key
    const info = supplierId ? byId.get(supplierId) ?? null : null
    const fill = supplierId ? (fills ?? []).find(f => f.supplierId === supplierId) ?? null : null
    let openDraft: OpenPoRef | null = null
    const lines: SupplierLine[] = members
      .slice()
      .sort((a, b) => supplySeverity(levelOf(a)) - supplySeverity(levelOf(b)) || (a.daysOfStockLeft ?? 1e9) - (b.daysOfStockLeft ?? 1e9) || a.sku.localeCompare(b.sku))
      .map(r => {
        if (supplierId) openDraft ??= joinDraftOf(r, supplierId)
        const start = lineStart(r)
        const own = qty[r.productId]
        return {
          row: r, ...start,
          qty: Number.isFinite(own) && own >= 0 ? own : start.qty,
          leftOut: supplierId ? start.leftOut : 'No supplier',
        }
      })
    const first = members[0]
    groups.push({
      key, supplierId, info, fill, ...lineTotals(supplierId, lines),
      name: supplierId ? supplierName(info, members) : 'No supplier set',
      currency: (info?.defaultCurrency ?? first.unitCostCurrency ?? 'EUR').toUpperCase(),
      fxRate: first.fxRateUsed ?? null,
      leadTimeDays: info?.leadTimeDays ?? first.leadTimeDays ?? null,
      openDraft,
      ship: shipOf(fill),
    })
  }
  return groups.sort((a, b) => {
    if ((a.supplierId == null) !== (b.supplierId == null)) return a.supplierId == null ? 1 : -1
    return supplySeverity(a.worst) - supplySeverity(b.worst)
      || (a.orderByInDays ?? 1e9) - (b.orderByInDays ?? 1e9)
      || a.name.localeCompare(b.name)
  })
}

/** The lines that go on this supplier's PO now (not covered by a draft, quantity above 0; a raise above what is there). */
export const sendingLines = (g: Pick<SupplierGroup, 'lines' | 'supplierId'>): SupplierLine[] => (g.supplierId ? sending(g.lines) : [])

/** A line may be ticked: its supplier is known and no draft covers it already. */
export const lineTickable = (g: Pick<SupplierGroup, 'supplierId'>, l: SupplierLine): boolean => !!g.supplierId && !l.leftOut

/** The products a supplier's tick box stands for (a ticked supplier = these lines ticked). */
export const tickableIds = (g: Pick<SupplierGroup, 'supplierId' | 'lines'>): string[] => g.lines.filter(l => lineTickable(g, l)).map(l => l.row.productId)

/**
 * The suppliers with only the ticked lines, and every number worked out again from them: what Draft POs, Round up to MOQ
 * and Export ticked act on. A supplier with no ticked line is left out. The open draft stays named: new lines join it.
 */
export function tickedLines(groups: readonly SupplierGroup[], ticked: ReadonlySet<string>): SupplierGroup[] {
  return onlyLines(groups, (g, l) => lineTickable(g, l) && ticked.has(l.row.productId))
}

/** The suppliers with only these products, also once they are on a draft (Draft & send keeps saying what it made). */
export const onlyProducts = (groups: readonly SupplierGroup[], ids: ReadonlySet<string>): SupplierGroup[] =>
  onlyLines(groups, (_, l) => ids.has(l.row.productId))

function onlyLines(groups: readonly SupplierGroup[], keep: (g: SupplierGroup, l: SupplierLine) => boolean): SupplierGroup[] {
  return groups.flatMap(g => {
    const lines = g.lines.filter(l => keep(g, l))
    if (!lines.length) return []
    return [lines.length === g.lines.length ? g : { ...g, ...lineTotals(g.supplierId, lines) }]
  })
}

/** "2 suppliers · 5 lines ticked". */
export function tickedWords(groups: readonly SupplierGroup[]): string {
  const lines = groups.reduce((n, g) => n + g.lines.length, 0)
  return `${groups.length} ${groups.length === 1 ? 'supplier' : 'suppliers'} · ${lines} ${lines === 1 ? 'line' : 'lines'} ticked`
}

/** A group can be drafted: it has a supplier and at least one line that goes. */
export const draftable = (g: SupplierGroup): boolean => sendingLines(g).length > 0

export type SupplierStep = { kind: 'set' } | { kind: 'open'; draft: OpenPoRef } | { kind: 'draft'; label: string }

/**
 * The supplier's one button. "Open PO-…" only when nothing is left to send; while a line still needs an order it says what
 * the press does to the open draft: "Raise PO-9 1 → 22", "Add 2 lines to PO-9", "Update PO-9 · 3 lines". With several open
 * drafts it names one only when every line goes to it.
 */
export function supplierStep(g: Pick<SupplierGroup, 'supplierId' | 'lines' | 'openDraft'>, fresh = 'Draft PO'): SupplierStep {
  if (!g.supplierId) return { kind: 'set' }
  const go = sendingLines(g)
  if (!go.length) {
    const draft = g.openDraft ?? g.lines.map(l => openDraftOf(l.row)).find(d => d !== null) ?? null
    return draft ? { kind: 'open', draft } : { kind: 'draft', label: fresh }
  }
  const raises = go.flatMap(l => (l.raise ? [{ ...l.raise, qty: l.qty }] : []))
  const lines = `${go.length} ${go.length === 1 ? 'line' : 'lines'}`
  if (raises.length === 1 && go.length === 1) return { kind: 'draft', label: raiseWords(raises[0], raises[0].qty) }
  if (!g.openDraft) return { kind: 'draft', label: fresh }
  const one = supplierDrafts(g.lines.map(l => l.row), g.supplierId).length === 1
  if (!raises.length) return { kind: 'draft', label: `Add ${lines} to ${one ? g.openDraft.poNumber : 'the newest draft'}` }
  const onto = new Set(raises.map(r => r.poNumber))
  const to = one || (raises.length === go.length && onto.size === 1) ? raises[0].poNumber : 'the open drafts'
  return { kind: 'draft', label: `Update ${to} · ${lines}` }
}

/** Under the quantity: "PO-9 has 1" (the press raises it) · "suggested 48" · "suggested 48 · 12 on a draft". */
export function lineNote(l: Pick<SupplierLine, 'row' | 'raise'>): string {
  if (l.raise) return `${l.raise.poNumber} has ${l.raise.from}`
  const held = l.row.orderGap?.held ?? 0
  return `suggested ${l.row.reorderQuantity}${held > 0 ? ` · ${held} on a draft` : ''}`
}

export function filterGroups(groups: readonly SupplierGroup[], s: BySupplierState): SupplierGroup[] {
  const q = s.q.trim().toLowerCase()
  return groups.filter(g => {
    if (q && !g.name.toLowerCase().includes(q) && !g.lines.some(l => l.row.sku.toLowerCase().includes(q) || l.row.name.toLowerCase().includes(q))) return false
    // Any line at the level, not only the worst: a supplier with an Out line keeps its Critical ones in "Critical".
    if (s.supply.length && !s.supply.some(l => g.levels[l] > 0)) return false
    if (s.ship.length && !s.ship.includes(g.ship)) return false
    if (s.moq && g.moq.kind !== s.moq) return false
    if (s.autoPo && (!g.info || (g.info.autoTriggerEnabled ? 'on' : 'off') !== s.autoPo)) return false
    return true
  })
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "6 SKUs · 5 out or critical"; with none of those "6 SKUs · 2 low". The suppliers' numbers add up to the strip's. */
export function worstWords(g: Pick<SupplierGroup, 'lines' | 'levels'>): string {
  const n = g.lines.length
  const parts = [`${n} ${n === 1 ? 'SKU' : 'SKUs'}`]
  const urgent = g.levels.OUT + g.levels.CRITICAL
  if (urgent) parts.push(`${urgent} out or critical`)
  else if (g.levels.LOW) parts.push(`${g.levels.LOW} low`)
  return parts.join(' · ')
}

/** "CN · USD · sea" — country, currency, shipping (left out when not known). */
export function supplierMeta(g: Pick<SupplierGroup, 'info' | 'currency' | 'ship'>): string {
  return [g.info?.country?.trim() || null, g.currency, g.ship === 'none' ? null : g.ship].filter(Boolean).join(' · ')
}

/** "€22,356"; with costs missing: "€22,356 + 2 without a cost"; none known: "no cost". */
export function valueWords(g: Pick<SupplierGroup, 'valueCents' | 'noCost' | 'units'>): string {
  if (g.units > 0 && g.valueCents === 0 && g.noCost > 0) return 'no cost'
  return euros(g.valueCents) + (g.noCost ? ` + ${g.noCost} without a cost` : '')
}

const romeDay = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short' }).format(d).replace(',', '')
}

/** "Today" · "3 d late" · "Thu 17 Dec" · "—". */
export function orderByWords(g: Pick<SupplierGroup, 'orderByInDays' | 'orderByDate'>): { words: string; late: boolean } {
  const d = g.orderByInDays
  if (d == null || !Number.isFinite(d)) return { words: '—', late: false }
  if (d < 0) return { words: `${Math.abs(Math.round(d))} d late`, late: true }
  if (d === 0) return { words: 'Today', late: true }
  return { words: (g.orderByDate && romeDay(g.orderByDate)) || `In ${Math.round(d)} d`, late: false }
}

const MODE_WORDS: Record<string, string> = { SEA_FCL_20: '20 ft FCL', SEA_FCL_40: '40 ft FCL', SEA_LCL: 'LCL', AIR: 'Air', ROAD: 'Road' }

/** The fill's binding share (the fuller of CBM and weight), 0–100+; null when unknown. */
export function fillPercent(f: Pick<ContainerFill, 'fillPercentByCbm' | 'fillPercentByWeight'> | null | undefined): number | null {
  if (!f) return null
  const parts = [f.fillPercentByCbm, f.fillPercentByWeight].filter((n): n is number => n != null && Number.isFinite(n))
  return parts.length ? Math.max(...parts) : null
}

/** "78 % · 20 ft FCL"; no profile → "No ship profile". */
export function fillShort(f: ContainerFill | null | undefined): string {
  if (!f) return 'No ship profile'
  const pct = fillPercent(f)
  const mode = MODE_WORDS[(f.mode ?? '').toUpperCase()] ?? f.mode
  return pct == null ? mode : `${Math.round(pct)} % · ${mode}`
}

/** The most a top-up may add: 90 days of sales minus what is ordered, in whole case packs; no sales → 0 (#3160). */
export const TOP_UP_DAYS = 90
export function topUpCap(row: Pick<SuggestionRow, 'velocity' | 'casePack'>, ordered: number): number {
  const v = row.velocity
  if (!(v > 0)) return 0
  const room = Math.floor(v * TOP_UP_DAYS) - Math.max(0, ordered)
  if (room <= 0) return 0
  const step = row.casePack && row.casePack > 1 ? row.casePack : 1
  return Math.floor(room / step) * step
}

export interface TopUp { productId: string; sku: string; add: number; cases: number | null }

/** The fill's top-up, each line capped at 90 days of sales (a line that is not on this PO gets none). */
export function topUps(g: Pick<SupplierGroup, 'fill' | 'lines'>): TopUp[] {
  const out: TopUp[] = []
  for (const t of g.fill?.topUpSuggestions ?? []) {
    const line = g.lines.find(l => l.row.productId === t.productId && !l.leftOut)
    if (!line) continue
    const add = Math.min(Math.max(0, Math.floor(t.addUnits)), topUpCap(line.row, line.qty))
    if (add <= 0) continue
    const pack = line.row.casePack && line.row.casePack > 1 ? line.row.casePack : null
    out.push({ productId: t.productId, sku: t.sku || line.row.sku, add, cases: pack && add % pack === 0 ? add / pack : null })
  }
  return out
}

/** "+ 48 GALE-JKT-BLK-L (2 cases) · + 24 GALE-JKT-RED-S". */
export function topUpWords(list: readonly TopUp[]): string {
  return list.map(t => `+ ${t.add} ${t.sku}${t.cases ? ` (${t.cases} ${t.cases === 1 ? 'case' : 'cases'})` : ''}`).join(' · ')
}

/** The quantities after "Add the top-up". */
export function withTopUp(g: Pick<SupplierGroup, 'lines'>, list: readonly TopUp[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of list) {
    const line = g.lines.find(l => l.row.productId === t.productId)
    if (line) out[t.productId] = line.qty + t.add
  }
  return out
}

/** The body of POST …/container-fill for the group as it stands (the person's quantities; sales a day caps the top-up). */
export function fillRequest(g: Pick<SupplierGroup, 'supplierId' | 'lines'>): { supplierId: string; items: Array<{ productId: string; unitsQty: number; casePack: number | null; urgency: Urgency; dailyDemand: number | null }> } | null {
  if (!g.supplierId) return null
  const items = sending(g.lines).map(l => ({
    productId: l.row.productId, unitsQty: l.qty, casePack: l.row.casePack ?? null, urgency: l.row.urgency,
    dailyDemand: l.row.velocity > 0 ? l.row.velocity : null,
  }))
  return items.length ? { supplierId: g.supplierId, items } : null
}

export interface FillAnswer extends Omit<ContainerFill, 'supplierId' | 'supplierName'> {
  skipped: Array<{ productId: string; sku: string | null; reason: 'PRODUCT_NOT_FOUND' | 'NO_SIZE_OR_WEIGHT' | 'ZERO_UNITS' }>
}

export function fillAnswerFrom(body: unknown): FillAnswer | null {
  const b = body as FillAnswer | null
  return b && typeof b.mode === 'string' && Array.isArray(b.skipped) ? b : null
}

/** "2 products have no size or weight, so the fill leaves them out: GALE-PNT-BLK-32, GALE-JKT-RED-S." (S11). */
export function fillSkippedWords(skipped: FillAnswer['skipped']): string | null {
  const noDims = skipped.filter(s => s.reason === 'NO_SIZE_OR_WEIGHT')
  const gone = skipped.filter(s => s.reason === 'PRODUCT_NOT_FOUND')
  const parts: string[] = []
  if (noDims.length) parts.push(`${noDims.length} ${noDims.length === 1 ? 'product has' : 'products have'} no size or weight, so the fill leaves ${noDims.length === 1 ? 'it' : 'them'} out: ${noDims.map(s => s.sku ?? s.productId).join(', ')}.`)
  if (gone.length) parts.push(`${gone.length} ${gone.length === 1 ? 'product is' : 'products are'} gone and left out.`)
  return parts.length ? parts.join(' ') : null
}

/** The PO's foot: "648 units · €22,356 · ≈ 78 % of a 20 ft container · ships ~ 3 Feb (52 d seen)". */
export function poFootWords(g: SupplierGroup, seenDays: number | null, now: number = Date.now()): string {
  const parts = [`${g.units.toLocaleString('en-GB')} units`, valueWords(g)]
  const pct = fillPercent(g.fill)
  if (g.fill && pct != null) {
    const mode = (g.fill.mode ?? '').toUpperCase()
    parts.push(mode.startsWith('SEA_FCL') ? `≈ ${Math.round(pct)} % of a ${MODE_WORDS[mode].replace(' FCL', '')} container` : `≈ ${Math.round(pct)} % ${MODE_WORDS[mode] ?? g.fill.mode}`)
  }
  const days = seenDays ?? g.leadTimeDays
  if (days != null && days > 0) {
    const at = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' }).format(new Date(now + days * 86_400_000))
    parts.push(`ships ~ ${at} (${Math.round(days)} d ${seenDays != null ? 'seen' : 'stated'})`)
  }
  return parts.join(' · ')
}

// ── Lead time ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const MIN_LEAD_SAMPLES = 3

export interface LeadTime {
  main: string
  sub: string | null
  /** Seen average (days) when measured; null otherwise. */
  seen: number | null
  stated: number | null
  spread: number | null
}

/** "52 ± 9 d (stated 45)" · "71 % on time · 14 POs"; fewer than 3 arrived POs: "10 d stated" · "2 POs: too few to measure (3 needed)". */
export function leadTimeWords(info: SupplierInfo | null, card: Scorecard | null | undefined, fallbackStated: number | null = null): LeadTime {
  const stated = card?.leadTime.stated ?? info?.leadTimeDays ?? fallbackStated
  const samples = card?.leadTime.sampleCount ?? 0
  const pos = card?.spend.poCount ?? null
  const sdRaw = info?.leadTimeStdDevDays
  const sd = sdRaw == null ? null : Number(sdRaw)
  const seen = card?.leadTime.observedAvgDays
  if (card && seen != null && samples >= MIN_LEAD_SAMPLES) {
    const spread = sd != null && Number.isFinite(sd) ? Math.round(sd) : null
    const onTime = card.onTime.percent != null ? `${Math.round(card.onTime.percent)} % on time · ` : ''
    return {
      main: `${Math.round(seen)}${spread != null ? ` ± ${spread}` : ''} d${stated != null ? ` (stated ${stated})` : ''}`,
      sub: `${onTime}${pos ?? samples} POs`,
      seen: Math.round(seen), stated, spread,
    }
  }
  const main = stated != null ? `${stated} d stated` : '—'
  if (!card) return { main, sub: null, seen: null, stated, spread: null }
  return { main, sub: `${samples} ${samples === 1 ? 'PO' : 'POs'}: too few to measure (${MIN_LEAD_SAMPLES} needed)`, seen: null, stated, spread: null }
}

// ── Above the grid ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface ValueShare {
  totalCents: number
  suppliers: number
  noSupplierSkus: number
  parts: Array<{ id: string; label: string; cents: number }>
}

/** The value to order by supplier (largest first) and the SKUs no supplier can take. */
export function valueShare(groups: readonly SupplierGroup[]): ValueShare {
  const withSupplier = groups.filter(g => g.supplierId && g.units > 0)
  const parts = withSupplier.map(g => ({ id: g.key, label: g.name, cents: g.valueCents })).sort((a, b) => b.cents - a.cents)
  return {
    totalCents: parts.reduce((s, p) => s + p.cents, 0),
    suppliers: withSupplier.length,
    noSupplierSkus: groups.filter(g => !g.supplierId).reduce((s, g) => s + g.lines.length, 0),
    parts,
  }
}

/** "€37,244 from 5 suppliers · 1 SKU has no supplier". */
export function valueShareWords(v: ValueShare): string {
  const head = `${euros(v.totalCents)} from ${v.suppliers} ${v.suppliers === 1 ? 'supplier' : 'suppliers'}`
  if (!v.noSupplierSkus) return head
  return `${head} · ${v.noSupplierSkus} ${v.noSupplierSkus === 1 ? 'SKU has' : 'SKUs have'} no supplier`
}

// ── Draft & send (R10) ──────────────────────────────────────────────────────────────────────────────────────────────

/** The groups as the Suggestions bulk model's DraftGroups, so ONE POST …/bulk-draft-po takes them (RP-1a). */
export function toDraftGroups(groups: readonly SupplierGroup[], notes: Readonly<Record<string, string>> = {}): DraftGroup[] {
  return groups.filter(g => g.supplierId).map(g => ({
    key: `supplier:${g.supplierId}`,
    kind: 'supplier' as const,
    supplierId: g.supplierId,
    name: g.name,
    currency: g.currency,
    fxRate: g.fxRate,
    leadTimeDays: g.leadTimeDays,
    openDraft: g.openDraft,
    skipped: false,
    lines: g.lines.map(l => ({ ...l, on: orders(l) })),
    fill: g.fill,
    note: notes[g.key] ?? '',
  }))
}

/**
 * The intent of one "Draft PO for <supplier>" press: the supplier, every line's quantity and the draft it raises. The same
 * lines pressed again while the first answer is unknown send the same Idempotency-Key (a double click makes one PO);
 * another quantity is another command.
 */
export function supplierDraftIntent(g: Pick<SupplierGroup, 'supplierId' | 'lines'>): string {
  const lines = sendingLines(g).map(l => `${l.row.productId}:${l.qty}${l.raise ? `:raise:${l.raise.poId}` : ''}`).sort()
  return `repl-supplier-po:${g.supplierId ?? NO_SUPPLIER}:${lines.join(',')}`
}

/** The header button: "Draft POs for 5 suppliers". */
export function draftAllLabel(n: number): string {
  return n === 1 ? 'Draft PO for 1 supplier' : `Draft POs for ${n} suppliers`
}

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** One line per SKU, under its supplier (Export CSV / Export ticked). */
export function suppliersCsv(groups: readonly SupplierGroup[]): string {
  const head = ['Supplier', 'SKU', 'Product', 'Supply status', 'Order qty', 'Value EUR', 'MOQ', 'Case pack', 'Left out']
  const rows = groups.flatMap(g => g.lines.map(l => {
    const v = rowValueCents(l.row, l.qty)
    return [g.name, l.row.sku, l.row.name, LEVEL_WORDS[levelOf(l.row)], l.qty, v == null ? '' : Math.round(v / 100), l.row.moq ?? '', l.row.casePack ?? '', l.leftOut ?? '']
  }))
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n')
}

/** A foreign supplier's value in its own currency, after the euros in small text: "(USD 24,240)"; EUR → null. */
export function foreignValueWords(g: Pick<SupplierGroup, 'currency' | 'lines' | 'supplierId'>): string | null {
  if (g.currency === 'EUR') return null
  let cents = 0
  for (const l of sendingLines(g)) {
    const cur = (l.row.unitCostCurrency ?? 'EUR').toUpperCase()
    if (cur !== g.currency || l.row.unitCostCents == null) return null
    cents += l.row.unitCostCents * l.qty
  }
  return cents > 0 ? `(${g.currency} ${Math.round(cents / 100).toLocaleString('en-GB')})` : null
}

/**
 * The intent of one Draft & send press: every supplier's lines and the made SKUs. The same selection pressed again while
 * the first answer is unknown (a double click, a retry after no answer, the dialog closed and opened again) sends the
 * same Idempotency-Key, so the server replays its first answer and no second set of POs is made.
 */
export function bulkDraftIntent(groups: readonly Pick<SupplierGroup, 'supplierId' | 'lines'>[], make: ReadonlyArray<{ productId: string; qty: number }> = []): string {
  const parts = groups.map(supplierDraftIntent).sort()
  const made = make.map(m => `${m.productId}:${m.qty}`).sort()
  return `repl-supplier-bulk:${parts.join('|')}${made.length ? `|make:${made.join(',')}` : ''}`
}

/** The lines the person set to 0 (or, for a raise, to no more than the draft holds): not sent, listed as skipped (R10). */
export function zeroLines(groups: readonly Pick<SupplierGroup, 'lines' | 'supplierId'>[]): string[] {
  return groups.flatMap(g => (g.supplierId ? g.lines.filter(l => !l.leftOut && !orders(l)) : []))
    .map(l => (l.raise ? `${l.row.sku}: ${l.raise.poNumber} keeps ${l.raise.from}` : `${l.row.sku}: quantity 0`))
}
