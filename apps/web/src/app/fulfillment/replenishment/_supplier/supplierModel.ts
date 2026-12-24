/**
 * Suppliers › To order — the suggestions that need an order, grouped by supplier, and how full their container gets. No React:
 * the tests import it in Node. (The Order window has the sizes, the prices and the minimum: `_buying/`.)
 *
 *   supplierGroups   one group for each supplier, labelled by NAME (from the supplier's record, else the row; never an id);
 *                    products we make are not here (Made in house); those with no supplier sit in one last group
 *   lines on a draft left out of the pieces and the value when the drafts cover the need; one that holds too little is raised
 *   fillShort        "78 % · 20 ft FCL"
 *   topUps           what would fill the container, never more than 90 days of sales (`topUpCap`)
 *
 * The level of a line is its supply status (`levelOf`), as on Suggestions, the strip and the desk; never the old urgency.
 */
import { SUPPLY_LEVELS, supplySeverity, type SupplyLevel } from '@nexus/shared/supply-status'
import { waitsForOrder } from '../_lib/dismissed'
import { lineStart, orders, type DraftLine } from '../_suggestions/bulkModel'
import { joinDraftOf, rowValueCents, type ContainerFill, type OpenPoRef, type SuggestionRow } from '../_suggestions/suggestionsModel'
import { ladderCounts, levelOf, type LevelCounts } from '../_suggestions/supplyModel'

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

export function suppliersFrom(body: unknown): SupplierInfo[] | null {
  const b = body as { items?: unknown } | null
  if (!b || !Array.isArray(b.items)) return null
  return (b.items as SupplierInfo[]).filter(s => s && typeof s.id === 'string')
}

const SHIPS = ['sea', 'air', 'road', 'none'] as const
type Ship = (typeof SHIPS)[number]
const list = (raw: string | null) => (raw ?? '').split(',').map(s => s.trim()).filter(Boolean)

export interface SupplierLine extends Pick<DraftLine, 'row' | 'ask' | 'raise'> {
  /** The quantity that goes on the PO: what is still to order, or the person's own. */
  qty: number
  /** Why it does not go: "already on PO-2655" (the drafts cover its need). */
  leftOut: string | null
}

interface MoqState {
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

const NO_SUPPLIER = 'none'

/** The supplier's name: its record, else the row's; never an id ("Supplier 8f3a…" was RE-1 #22). */
function supplierName(info: SupplierInfo | null | undefined, rows: readonly SuggestionRow[]): string {
  const own = info?.name?.trim()
  if (own) return own
  const fromRow = rows.find(r => r.supplierName?.trim())?.supplierName?.trim()
  return fromRow || 'Supplier without a name'
}

/** The shipping profile's mode in a word for the filter: SEA_* → sea, AIR → air, ROAD → road; no profile → none. */
function shipOf(fill: Pick<ContainerFill, 'mode'> | null | undefined): Ship {
  const m = (fill?.mode ?? '').toUpperCase()
  if (m.startsWith('SEA')) return 'sea'
  if (m === 'AIR') return 'air'
  if (m === 'ROAD') return 'road'
  return 'none'
}

const sending = (lines: readonly SupplierLine[]) => lines.filter(orders)

function moqState(lines: readonly SupplierLine[]): MoqState {
  const go = sending(lines)
  const moqs = go.map(l => l.row.moq ?? 0).filter(m => m > 0)
  if (!moqs.length) return { kind: 'none', perSku: null, short: 0 }
  const short = go.reduce((s, l) => s + Math.max(0, (l.row.moq ?? 0) - l.qty), 0)
  const perSku = moqs.every(m => m === moqs[0]) ? moqs[0] : null
  return { kind: short > 0 ? 'below' : 'met', perSku, short }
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

interface GroupInput {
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

const MODE_WORDS: Record<string, string> = { SEA_FCL_20: '20 ft FCL', SEA_FCL_40: '40 ft FCL', SEA_LCL: 'LCL', AIR: 'Air', ROAD: 'Road' }

/** The fill's binding share (the fuller of CBM and weight), 0–100+; null when unknown. */
function fillPercent(f: Pick<ContainerFill, 'fillPercentByCbm' | 'fillPercentByWeight'> | null | undefined): number | null {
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
const TOP_UP_DAYS = 90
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

/** The quantities after "Add the top-up". */
export function withTopUp(g: Pick<SupplierGroup, 'lines'>, list: readonly TopUp[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of list) {
    const line = g.lines.find(l => l.row.productId === t.productId)
    if (line) out[t.productId] = line.qty + t.add
  }
  return out
}
