import type { LiveState } from '../../_shared/buying/hooks'
import type { PickerReason } from '../../_shared/reasons/api'
import type { LotCounts, PastStockRow, PerUnit, QualityStatus, ReservedKey, StockRow, Uom } from '../../_shared/stock/api'
import { decimalValue, isHeld, type StockCan } from '../../_shared/stock/model'
// N33: the filter bar.
import { STOCK_FILTERS, STOCK_KEY_FIELDS, stockLineTest } from '@nexus/factory-domain/views/filters/lists/warehouse'
import { readTerm, withAsk } from '@nexus/factory-domain/views/filters/spec'
import { addressBar, termOfAddress, valuesIn, withoutField } from '../../../list-frame/filters/model'
import type { AdjustDialogModel } from './adjust/model'
import type { HoldRow } from './daily/api'
import type { HoldDialogModel, HoldSubjectLine } from './daily/dialog-model'
import { availableOf, holdOfRow, holdsBySubject, spreadReservations, type HoldFact } from './daily/model'
// B-W2b-327: the places with their kinds and blocks, below minimum, why is it this number, Move…, a waiting adjustment.
import type { PlaceView } from '../locations/depth/api'
import type { LowRow, WaitingAdjustment, Why } from './depth/api'
import type { Loaded, MoveDialogModel } from './depth/model'

/**
 * Warehouse › Stock (SCR-060; design warehouse.stock), pure: the saved views and the tile filters in the address, the
 * API's rows (one per site, location, item, colour, lot and hide) folded into the rows the grid shows (a leather lot at
 * a place is ONE row with its hides counted and its area summed; the Leather view keeps one row per hide), the search
 * (text or a scanned code), the notices (the most serious first) and the totals per unit (never across units).
 * B-W2a-64: what reservations hold of each row (and what is left available, never below what is reserved), why a row is
 * held (a quality hold's reason), the stock as of a past date (`?asOf=<instant>`: read only, held / reserved /
 * available are not kept for past days), the lots a selection puts on hold, and what the person may do every day.
 */

/** A stock row as read now or as of a past date (then held and available are null). */
export type GridRow = PastStockRow

/** The every-day abilities the shared StockCan does not carry (B-W2a-64). */
export interface DailyCan {
  /** quality.holds.view: the holds' reasons are read and said on the rows. */
  holdsView: boolean
  /** quality.holds.place: lots can be put on hold. */
  holdsPlace: boolean
  /** files.upload: a write-off's photo. */
  filesUpload: boolean
  /** quality.ncr.raise: "Open a nonconformance" on a write-off. */
  ncrRaise: boolean
}
export function dailyCan(permissions: readonly string[]): DailyCan {
  const held = new Set(permissions)
  return { holdsView: held.has('quality.holds.view'), holdsPlace: held.has('quality.holds.place'), filesUpload: held.has('files.upload'), ncrRaise: held.has('quality.ncr.raise') }
}

export const STOCK_VIEWS = ['material', 'lot', 'location', 'leather', 'quarantine'] as const
export type StockViewKey = (typeof STOCK_VIEWS)[number]
// B-W2b-327 (SCM-281): 'low' = Below minimum (its rows are the materials below their minimum, not stock rows).
export const STOCK_TILES = ['quarantine', 'crvi', 'blocked', 'reserved', 'low'] as const
export type StockTile = (typeof STOCK_TILES)[number]

export interface StockAddress {
  site: string | null
  view: StockViewKey
  q: string
  tile: StockTile | null
  /** Stock as of a past instant (B-W2a-64, design st-asof); null: now. */
  asOf?: string | null
  /** N33: the filter bar's term. */
  f: string
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

const one = <T extends string>(value: string | null | undefined, allowed: readonly T[]): T | null => (value && (allowed as readonly string[]).includes(value) ? (value as T) : null)

/** The page's state from its address (`?site=&view=&q=&tile=`); unknown values fall back to the defaults. */
export function stockAddressOf(params: { get(name: string): string | null } | null): StockAddress {
  return {
    site: params?.get('site') || null,
    view: one(params?.get('view'), STOCK_VIEWS) ?? 'material',
    q: params?.get('q') ?? '',
    tile: one(params?.get('tile'), STOCK_TILES),
    asOf: asOfParam(params?.get('asOf')),
    f: termOfAddress(params), // N33
  }
}

/** An as-of instant from the address: a UTC instant in the past (a future or unreadable one is ignored: now). */
export function asOfParam(value: string | null | undefined, now: number = Date.now()): string | null {
  if (!value || !INSTANT.test(value)) return null
  const at = Date.parse(value)
  return Number.isFinite(at) && at <= now + 60_000 ? new Date(at).toISOString() : null
}

export function stockQueryString(address: StockAddress): string {
  const query = new URLSearchParams()
  if (address.site) query.set('site', address.site)
  if (address.view !== 'material') query.set('view', address.view)
  if (address.q.trim()) query.set('q', address.q.trim())
  if (address.tile) query.set('tile', address.tile)
  if (address.asOf) query.set('asOf', address.asOf)
  if (address.f) query.set('f', address.f) // N33
  return query.toString()
}

// ---- N33: the filter bar ----

/** The tiles that are a filter of the bar too: pressed, the tile shows in the bar; picked in the bar, the tile is pressed. */
const TILE_ASKS: Partial<Record<StockTile, { readonly field: 'quality' | 'reserved'; readonly values: readonly string[] }>> = {
  quarantine: { field: 'quality', values: ['QUARANTINE'] },
  blocked: { field: 'quality', values: ['BLOCKED', 'REJECTED'] },
  reserved: { field: 'reserved', values: ['true'] },
}
const SITE_BAR = addressBar<typeof STOCK_FILTERS, StockAddress>(STOCK_FILTERS, { single: { site: 'site' } })
/** What the rows below their minimum can say of themselves: the material, its kind, its colour, the site. */
export const onlyKeyFields = (term: string): string => STOCK_FILTERS.fields.filter((field) => !(STOCK_KEY_FIELDS as readonly string[]).includes(field.key)).reduce((out, field) => withoutField(out, field.key), term)

export const STOCK_BAR = {
  /** What the bar shows: one site is its older term, a tile its own filter. */
  term(address: StockAddress): string {
    const term = SITE_BAR.term(address)
    const tile = address.tile ? TILE_ASKS[address.tile] : undefined
    return tile && valuesIn(STOCK_FILTERS, term, tile.field).length === 0 ? withAsk(term, tile.field, { kind: 'choice', values: tile.values }) : term
  },
  /** The bar changed: exactly what a tile says presses the tile; a tile of another filter (Cr VI, below minimum) stays. */
  change(address: StockAddress, next: string): Partial<StockAddress> {
    const { f: rest, ...out } = SITE_BAR.change(address, next)
    if (address.tile && !TILE_ASKS[address.tile]) return { ...out, f: rest }
    const says = (tile: StockTile) => {
      const ask = TILE_ASKS[tile]
      const picked = ask ? valuesIn(STOCK_FILTERS, next, ask.field) : []
      return !!ask && picked.length === ask.values.length && ask.values.every((value) => picked.includes(value))
    }
    const tile = [...(address.tile ? [address.tile] : []), ...STOCK_TILES].find(says) ?? null
    return { ...out, tile, f: tile ? withoutField(rest ?? '', TILE_ASKS[tile]!.field) : rest }
  },
  /** A tile pressed keeps the bar it is counted under (underTiles), so its number is its rows; below minimum keeps what its own rows can say. */
  tile(address: StockAddress, tile: StockTile | null): Partial<StockAddress> {
    return { tile, f: tile === 'low' ? onlyKeyFields(address.f) : tile ? underTiles(address) : address.f }
  },
}

/** What the tiles count under: the bar without the filters the tiles are themselves (one site is read by the API). */
export const underTiles = (address: StockAddress): string => withoutField(withoutField(address.f, 'quality'), 'reserved')

/** The bar's asks (a term that is not this list's is refused by the frame, with no row). */
const asksIn = (term: string) => readTerm(STOCK_FILTERS, term, () => true).asks

/** The materials below their minimum that the bar keeps. */
export const lowUnder = (rows: readonly LowRow[], term: string): LowRow[] =>
  rows.filter(((test) => (row: LowRow) => test({ siteId: row.site.id, item: row.item, materialKind: row.item.kind, colour: row.colour, location: { id: '' }, lot: null }))(stockLineTest(asksIn(onlyKeyFields(term)), () => null)))

/** One row of the grid: a stock key at a place (a leather lot's hides folded into it, except in the Leather view). */
export interface StockLine {
  id: string
  siteId: string
  siteCode: string
  location: StockRow['location']
  item: StockRow['item']
  colour: StockRow['colour']
  lot: StockRow['lot']
  /** One hide (the Leather view, or a lot of one hide here): adjustable as it stands. */
  hide: StockRow['hide']
  /** N33: the material's kind, the lot's supplier, and whether the lot waits for its Cr VI result (as the API's row says; undefined: an answer without it). */
  materialKind?: string | undefined
  supplier?: StockRow['supplier']
  waitsCrVi?: boolean | undefined
  /** A customer gave it: theirs, without a cost and a value (undefined: an answer without it). */
  ofCustomer?: boolean | undefined
  /** The hides folded into this row (leather); 0 for anything else. */
  hides: number
  onHand: string
  /** Null as of a past date (no history of quality status). */
  held: string | null
  /** What hides' own reservations hold of the row (the API's rows.reserved, summed). */
  hideReserved: number
  /** What reservations hold of the row (its hides' own, and the lot / any-lot ones placed on it); null as of a past date. */
  reserved: number | null
  /** On hand − held − reserved (below 0 when over-reserved); null as of a past date. */
  available: string | null
  /** The ACTIVE quality hold of the row's lot or hide (its reason in words), when the person may read holds. */
  hold: HoldFact | null
  unitCost: string | null | undefined
  value: number | null | undefined
}
/** Finished garments that lie loose: they move by the window that asks which one it is, when several of one size wait for Quality. */
export const movesAsGarment = (line: Pick<StockLine, 'materialKind' | 'lot' | 'hide'>): boolean => line.materialKind === 'FINISHED' && !line.lot && !line.hide

const add = (a: string, b: string) => ((decimalValue(a) ?? 0) + (decimalValue(b) ?? 0)).toFixed(4)
const addOrNull = (a: string | null, b: string | null) => (a === null || b === null ? null : add(a, b))

/**
 * The API's rows as the grid shows them: per site, place, item, colour and lot; one per hide only when `perHide`. With
 * `holds` each row carries its lot's (or hide's) ACTIVE quality hold; as of a past date (held null) nothing is reserved.
 */
export function stockLines(rows: readonly GridRow[], perHide: boolean, withCost: boolean, holds: ReadonlyMap<string, HoldFact> = new Map()): StockLine[] {
  const lines = new Map<string, StockLine>()
  for (const row of rows) {
    const leather = row.item.tracking === 'HIDE' && row.hide !== null
    const key = [row.siteId, row.location.id, row.item.id, row.colour?.id ?? '-', row.lot?.id ?? '-', perHide ? (row.hide?.id ?? '-') : '-'].join('|')
    const found = lines.get(key)
    if (!found) {
      lines.set(key, {
        id: key,
        siteId: row.siteId,
        siteCode: row.siteCode,
        location: row.location,
        item: row.item,
        colour: row.colour,
        lot: row.lot,
        hide: row.hide,
        materialKind: row.materialKind,
        supplier: row.supplier,
        waitsCrVi: row.waitsCrVi,
        ofCustomer: row.ofCustomer,
        hides: leather ? 1 : 0,
        onHand: row.onHand,
        held: row.held,
        hideReserved: decimalValue(row.reserved) ?? 0,
        reserved: row.held === null ? null : (decimalValue(row.reserved) ?? 0),
        available: row.available,
        hold: holdOfRow(holds, { lotId: row.lot?.id ?? null, hideId: row.hide?.id ?? null }),
        unitCost: withCost ? (row.unitCost ?? null) : undefined,
        value: withCost ? (row.value ?? null) : undefined,
      })
      continue
    }
    found.hides += leather ? 1 : 0
    found.hide = null
    found.onHand = add(found.onHand, row.onHand)
    found.held = addOrNull(found.held, row.held)
    found.available = addOrNull(found.available, row.available)
    found.hideReserved = Math.round((found.hideReserved + (decimalValue(row.reserved) ?? 0)) * 10_000) / 10_000
    found.reserved = found.reserved === null || row.held === null ? null : found.hideReserved
    found.hold = found.hold ?? holdOfRow(holds, { lotId: row.lot?.id ?? null, hideId: row.hide?.id ?? null })
    if (withCost) {
      // A lot's hides share the lot's cost; a value is unknown as soon as one part of it is.
      found.unitCost = found.unitCost !== null && found.unitCost === (row.unitCost ?? null) ? found.unitCost : null
      found.value = found.value === null || found.value === undefined || row.value === null || row.value === undefined ? null : found.value + row.value
    }
  }
  return [...lines.values()]
}

const text = (line: StockLine) => [line.item.code, line.item.name, line.colour?.code, line.colour?.name, line.lot?.code, line.hide?.code, line.location.code, line.location.name].filter(Boolean).join(' ').toLowerCase()

/** What the lines' reservations come to: the lot and any-lot ones placed per row, available again, and the keys over-reserved. */
export function reservedLines(lines: StockLine[], reservations: readonly ReservedKey[]): { lines: StockLine[]; over: number } {
  if (lines.some((line) => line.held === null)) return { lines, over: 0 }
  const spread = spreadReservations(
    lines.map((line) => ({ id: line.id, siteId: line.siteId, itemId: line.item.id, colourId: line.colour?.id ?? null, lotId: line.lot?.id ?? null, ofCustomer: line.ofCustomer, locationCode: line.location.code, onHand: decimalValue(line.onHand) ?? 0, held: decimalValue(line.held) ?? 0, hideReserved: line.hideReserved })),
    reservations,
  )
  return {
    lines: lines.map((line) => {
      const reserved = spread.reserved.get(line.id) ?? line.hideReserved
      return { ...line, reserved, available: availableOf(decimalValue(line.onHand) ?? 0, decimalValue(line.held) ?? 0, reserved).toFixed(4) }
    }),
    over: spread.over.size,
  }
}

/** What the page knows beside the rows: the reservations per key and the ACTIVE quality holds (both may be absent). */
export interface StockExtras {
  reservations?: readonly ReservedKey[]
  holds?: readonly HoldRow[]
}

/** The rows of a view, a tile, the filter bar and a search, in the view's order. `crViLots` = the lots that wait for their Cr VI result (for rows that do not say it). */
export function visibleLines(rows: readonly GridRow[], address: Omit<StockAddress, 'f'> & { readonly f?: string }, withCost: boolean, crViLots: ReadonlySet<string> = new Set(), extras: StockExtras = {}): StockLine[] {
  const holds = holdsBySubject(extras.holds ?? [])
  // Reservations are placed over every row of the site (before a view or a filter narrows them: the figures never change with it).
  let lines = reservedLines(stockLines(rows.filter((row) => address.view !== 'leather' || row.item.tracking === 'HIDE'), address.view === 'leather', withCost, holds), extras.reservations ?? []).lines
  if (address.view === 'lot') lines = lines.filter((line) => line.lot !== null)
  // On hold: lots not released, and (B-W2a-64) stock under a quality hold.
  if (address.view === 'quarantine') lines = lines.filter((line) => isHeld(line.lot?.qualityStatus) || line.hold !== null)
  if (address.tile === 'quarantine') lines = lines.filter((line) => line.lot?.qualityStatus === 'QUARANTINE')
  if (address.tile === 'blocked') lines = lines.filter((line) => line.lot?.qualityStatus === 'BLOCKED' || line.lot?.qualityStatus === 'REJECTED')
  if (address.tile === 'crvi') lines = lines.filter((line) => line.lot !== null && (line.waitsCrVi ?? crViLots.has(line.lot.id)))
  if (address.tile === 'reserved') lines = lines.filter((line) => (line.reserved ?? 0) > 0)
  if (address.f) lines = lines.filter(stockLineTest(asksIn(address.f), (line: StockLine) => (line.reserved === null ? null : line.reserved > 0))) // N33
  const needle = address.q.trim().toLowerCase()
  if (needle) lines = lines.filter((line) => text(line).includes(needle))
  const by = (...parts: (string | undefined | null)[]) => parts.map((part) => part ?? '').join('\u0000')
  const order: Record<StockViewKey, (line: StockLine) => string> = {
    material: (line) => by(line.item.code, line.colour?.code, line.lot?.code, line.location.code),
    lot: (line) => by(line.lot?.code, line.location.code),
    location: (line) => by(line.siteCode, line.location.code, line.item.code, line.lot?.code),
    leather: (line) => by(line.item.code, line.lot?.code, line.hide?.code),
    quarantine: (line) => by(line.lot?.qualityStatus, line.lot?.code, line.location.code),
  }
  return lines.sort((a, b) => order[address.view](a).localeCompare(order[address.view](b)))
}

/** A scanned (or typed) code that names exactly one record here: a hide tag or a lot code opens it. */
export function scanTarget(rows: readonly GridRow[], code: string): { type: 'Hide' | 'Lot'; id: string } | null {
  const wanted = code.trim().toUpperCase()
  if (!wanted) return null
  const hide = rows.find((row) => row.hide?.code.toUpperCase() === wanted)
  if (hide?.hide) return { type: 'Hide', id: hide.hide.id }
  const lot = rows.find((row) => row.lot?.code.toUpperCase() === wanted)
  return lot?.lot ? { type: 'Lot', id: lot.lot.id } : null
}

/** On hand per unit over some rows (the filter's or the selection's totals; units never added together). */
export function onHandPerUnit(lines: readonly StockLine[]): PerUnit[] {
  const sums = new Map<Uom, number>()
  for (const line of lines) sums.set(line.item.baseUom, (sums.get(line.item.baseUom) ?? 0) + (decimalValue(line.onHand) ?? 0))
  return [...sums.entries()].map(([uom, value]) => ({ uom, quantity: value.toFixed(4) }))
}

/** The hides among some rows. */
export const hidesOf = (lines: readonly StockLine[]) => lines.reduce((sum, line) => sum + line.hides, 0)

/** The rows' value in minor units with its currency, null when one is unknown or the currencies differ. */
export function valueOf(lines: readonly StockLine[], currencyOf: (line: StockLine) => string | null): { amount: number; currency: string } | null {
  let amount = 0
  let currency: string | null = null
  for (const line of lines) {
    // What a customer gave is worth nothing to us: it is in no sum, and it makes none unknown.
    if (line.ofCustomer) continue
    const own = currencyOf(line)
    if (line.value === null || line.value === undefined || !own || (currency !== null && own !== currency)) return null
    currency = own
    amount += line.value
  }
  return currency === null ? null : { amount, currency }
}

// ---- notices ------------------------------------------------------------------------------------------------------------

export interface StockNotice {
  id: string
  tone: 'warning' | 'danger' | 'info'
  key: string
  params?: Record<string, string | number>
  /** The tile it applies ("Show them"). */
  tile?: StockTile
}

/** The notices of the page, the most serious first (design st-notice: one at a time, the rest behind "n more"). */
export function stockNotices(counts: LotCounts | null, truncated: boolean, unvalued: number | null, overReserved = 0): StockNotice[] {
  const notices: StockNotice[] = []
  // N33: first, because the bar, the search and the tiles then look in a part of the rows.
  if (truncated) notices.push({ id: 'truncated', tone: 'warning', key: 'st.notice.truncated' })
  if (overReserved > 0) notices.push({ id: `overReserved:${overReserved}`, tone: 'warning', key: 'st.notice.overReserved', params: { count: overReserved }, tile: 'reserved' })
  if (counts && counts.crViFailed > 0) notices.push({ id: `crViFailed:${counts.crViFailed}`, tone: 'danger', key: 'st.notice.crViFailed', params: { count: counts.crViFailed } })
  if (counts && counts.waitingCrVi > 0) notices.push({ id: `crvi:${counts.waitingCrVi}`, tone: 'warning', key: 'st.notice.crVi', params: { count: counts.waitingCrVi }, tile: 'crvi' })
  if (counts && counts.quarantine > 0) notices.push({ id: `quarantine:${counts.quarantine}`, tone: 'info', key: 'st.notice.quarantine', params: { count: counts.quarantine }, tile: 'quarantine' })
  if (unvalued !== null && unvalued > 0) notices.push({ id: `unvalued:${unvalued}`, tone: 'info', key: 'st.notice.unvalued', params: { count: unvalued } })
  return notices
}

/** The tile's count (lots; for Reserved the rows holding reservations), unknown as "—" (never 0). */
export function tileCount(tile: StockTile, counts: LotCounts | null, reservedRows: number | null = null): number | null {
  if (tile === 'reserved') return reservedRows
  if (tile === 'low') return null
  if (!counts) return null
  return tile === 'quarantine' ? counts.quarantine : tile === 'crvi' ? counts.waitingCrVi : counts.blocked + counts.rejected
}

/** The quantity a tile's lots hold here, per unit (the tile's second number: "3 lots · 412,5 ft²"); Reserved: what is reserved. */
export function tileStock(rows: readonly GridRow[], tile: StockTile, crViLots: ReadonlySet<string>, extras: StockExtras = {}, /** N33: the bar the tiles count under. */ under = ''): PerUnit[] {
  if (tile === 'low') return []
  const lines = visibleLines(rows, { site: null, view: 'material', q: '', tile, f: under }, false, crViLots, extras)
  if (tile !== 'reserved') return onHandPerUnit(lines)
  return reservedPerUnit(lines)
}

/** N33: the lots a tile's rows hold under the bar (the API's count knows the site only). */
export const tileLots = (rows: readonly GridRow[], tile: StockTile, crViLots: ReadonlySet<string>, under: string): number =>
  new Set(visibleLines(rows, { site: null, view: 'material', q: '', tile, f: under }, false, crViLots).map((line) => line.lot?.id)).size

/** What reservations hold over some rows, per unit. */
export function reservedPerUnit(lines: readonly StockLine[]): PerUnit[] {
  const sums = new Map<Uom, number>()
  for (const line of lines) if ((line.reserved ?? 0) > 0) sums.set(line.item.baseUom, (sums.get(line.item.baseUom) ?? 0) + (line.reserved ?? 0))
  return [...sums.entries()].map(([uom, value]) => ({ uom, quantity: value.toFixed(4) }))
}

/** How many keys hold more reserved than there is (the notice). */
export const overReservedKeys = (rows: readonly GridRow[], withCost: boolean, reservations: readonly ReservedKey[]): number =>
  reservedLines(stockLines(rows, false, withCost), reservations).over

// ---- putting lots on hold ---------------------------------------------------------------------------------------------------

/** The lots some rows name (each once, with what of it these rows hold, per unit and in hides), and the rows without a lot. */
export function holdSubjectsOf(lines: readonly StockLine[]): { subjects: HoldSubjectLine[]; leftOut: number } {
  const subjects = new Map<string, HoldSubjectLine>()
  let leftOut = 0
  for (const line of lines) {
    if (!line.lot) {
      leftOut += 1
      continue
    }
    const found = subjects.get(line.lot.id) ?? { id: line.lot.id, code: line.lot.code, stock: [], hides: 0 }
    found.stock = [...found.stock, { uom: line.item.baseUom, quantity: line.onHand }]
    found.hides += line.hides
    subjects.set(line.lot.id, found)
  }
  return { subjects: [...subjects.values()], leftOut }
}

/** Why "Put N lots on hold" is held (a key of warehouse-daily), or null. */
export function holdHeldKey(lines: readonly StockLine[], can: Pick<DailyCan, 'holdsPlace'>, pastDate: boolean): string | null {
  if (pastDate) return 'hold.held.pastDate'
  if (!can.holdsPlace) return 'hold.held.noRight'
  if (!lines.some((line) => line.lot !== null)) return lines.length === 1 ? 'hold.held.noLot' : 'hold.held.pickLots'
  return null
}

// ---- stock as of a date ------------------------------------------------------------------------------------------------------

/** The as-of dialog's draft: a day (YYYY-MM-DD) and a time (HH:MM, end of day by default). */
export interface AsOfDraft {
  day: string
  time: string
}

// ---- the page model --------------------------------------------------------------------------------------------------------

export interface SiteChoice {
  id: string
  code: string
  name: string
}

export interface StockPageModel {
  prefix: string
  can: StockCan
  address: StockAddress
  sites: SiteChoice[]
  /** null while the first read runs. */
  rows: GridRow[] | null
  problem: string | null
  truncated: boolean
  counts: LotCounts | null
  /** The lots waiting for their Cr VI result (the tile's filter). */
  crViLots: string[]
  /** Moves not valued yet (cost grain only; null otherwise or unknown). */
  unvalued: number | null
  /** Currencies of the items (the value's), when known. */
  currencies?: Readonly<Record<string, string>>
  asOf: string | null
  live: LiveState
  updates: number
  dismissed: readonly string[]
  timeZone: string
  notice?: { tone: 'success' | 'danger'; key: string; params?: Record<string, string | number> } | null
  adjust?: AdjustDialogModel | null
  /** B-W2a-64: the every-day abilities (holds, photos, NCRs). */
  daily?: DailyCan
  /** What open reservations hold per site, material, colour and lot (empty as of a past date). */
  reservations?: readonly ReservedKey[]
  /** The ACTIVE quality holds of the site's lots and hides (quality.holds.view), and the HOLD reasons' words. */
  holds?: readonly HoldRow[]
  holdReasons?: readonly PickerReason[]
  /** The as-of dialog open (its draft), the hold dialog. */
  asOfDialog?: AsOfDraft | null
  hold?: HoldDialogModel | null
  /** "Now" for the as-of dialog's checks (design cases fix it; else the clock). */
  now?: string
  /** Design cases: the rows selected, the keys panel open. */
  selected?: readonly string[]
  focusRow?: number
  helpOpen?: boolean
  /** B-W2b-327: the places of the sites shown, with their kinds (In transit) and blocks (Move…). */
  places?: readonly PlaceView[]
  /** B-W2b-327 (SCM-281): the materials below their minimum at the sites shown (the tile's count and its rows). */
  low?: Loaded<{ count: number; rows: LowRow[]; alertsOff: boolean }> | null
  /** B-W2b-327 (design st-why): the row whose quantity's "why is it this number" is open, and its read. */
  why?: { lineId: string; state: Loaded<Why> } | null
  /** B-W2b-327: Move… of the rows picked. */
  move?: MoveDialogModel | null
  /** B-W2b-327 (design mv-approval): an adjustment that waits for a yes (nothing posted yet). */
  waiting?: WaitingAdjustment | null
}

export interface StockPageActions {
  onAddress?: (next: Partial<StockAddress>) => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onDismiss?: (id: string) => void
  onOpenRecord?: (type: 'Hide' | 'Lot', id: string) => void
  onAdjust?: (line: StockLine) => void
  onExport?: (lines: StockLine[]) => void
  onNotice?: () => void
  /** B-W2a-64: the as-of dialog (open with a draft, change, show, back to now, close) and Put on hold. */
  onAsOf?: (draft: AsOfDraft | null) => void
  onAsOfShow?: (draft: AsOfDraft) => void
  onNow?: () => void
  onHold?: (lines: StockLine[]) => void
  /** B-W2b-327: open (a row) or close (null) the quantity's "why is it this number"; read it again. */
  onWhy?: (line: StockLine | null) => void
  onRetryWhy?: () => void
  /** B-W2b-327: Move… of some rows; a waiting adjustment's notice dismissed. */
  onMove?: (lines: StockLine[]) => void
  onDismissWaiting?: () => void
  onRetryLow?: () => void
  onExportLow?: (rows: LowRow[]) => void
  onOpenItem?: (itemId: string) => void
}

/** Why Adjust cannot start on this row (one stock key at one place; a leather row of several hides names one hide). */
export function adjustHeldKey(line: StockLine | null, can: Pick<StockCan, 'adjust'>, pastDate = false): string | null {
  if (pastDate) return 'st.held.pastDate'
  if (!can.adjust) return 'st.held.noAdjust'
  if (!line) return 'st.held.pickOne'
  if (line.item.tracking === 'HIDE' && !line.hide) return 'st.held.severalHides'
  return null
}

export const qualityOf = (line: StockLine): QualityStatus | null => line.lot?.qualityStatus ?? null
