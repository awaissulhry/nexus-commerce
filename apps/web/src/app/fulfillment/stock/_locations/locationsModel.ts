import { channelLabel } from '@nexus/shared/channel-label'
import { whenInSentence, type WhenOptions } from '../../_lib/whenWords'

/**
 * ISR v2 ST-17 — Stock › Locations (boards S12, S12b, S12P): the pure part. Node tests import it.
 *
 *   Views     Locations (own warehouses, Amazon FBA) · Shopify locations (the mirror, read only) · Bins (inside a warehouse)
 *   Address   `?view=`, `q`, `type`, `active`, `at` (the bins' warehouse code), `bq` (bin search), `page`, `rows`; every
 *             key not ours (the product window's `product`, `tab`) is kept as it was.
 *   Rows      a location joins its Warehouse row (address, created, default) by `warehouseId`: GET /stock/locations does
 *             not send the address (ST-1 §6.3: the old page showed an empty address for every location).
 *   Rules     FBA and Shopify locations are read only here; a location that still holds units is never switched off
 *             (the server refuses it: "move or count them out first"); a code is fixed after creation.
 */

export type LocationsView = 'locations' | 'shopify' | 'bins'
export const LOCATIONS_VIEWS: readonly LocationsView[] = ['locations', 'shopify', 'bins']
export const VIEW_WORDS: Record<LocationsView, string> = { locations: 'Locations', shopify: 'Shopify locations', bins: 'Bins' }

export type LocationType = 'WAREHOUSE' | 'AMAZON_FBA' | 'CHANNEL_RESERVED' | 'SHOPIFY_LOCATION'
/** The types the Locations list shows (Shopify locations have their own tab). */
export const LIST_TYPES = ['WAREHOUSE', 'AMAZON_FBA', 'CHANNEL_RESERVED'] as const
export type ListType = (typeof LIST_TYPES)[number]
export const TYPE_WORDS: Record<LocationType, string> = {
  WAREHOUSE: 'Warehouse', AMAZON_FBA: 'Amazon FBA', CHANNEL_RESERVED: 'Channel reserved', SHOPIFY_LOCATION: 'Shopify location',
}
export const ACTIVE_CHOICES = ['yes', 'no'] as const
export type ActiveChoice = (typeof ACTIVE_CHOICES)[number]
export const ACTIVE_WORDS: Record<ActiveChoice, string> = { yes: 'Yes', no: 'No' }

export const LOCATIONS_PAGE_SIZES = [25, 50, 100, 200] as const

export interface LocationsParams {
  view: LocationsView
  q: string
  type: ListType[]
  active: ActiveChoice[]
  /** Bins: the warehouse code; '' = the first own warehouse. */
  at: string
  /** Bins: search a bin or a SKU. */
  bq: string
  page: number
  pageSize: number
}

export const DEFAULT_LOCATIONS_PARAMS: LocationsParams = { view: 'locations', q: '', type: [], active: [], at: '', bq: '', page: 1, pageSize: 50 }

const OWN_KEYS = ['view', 'q', 'type', 'active', 'at', 'bq', 'page', 'rows']
const list = (v: string | null) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])
const only = <T extends string>(v: string[], from: readonly T[]): T[] => v.filter((x): x is T => (from as readonly string[]).includes(x))

export function parseLocationsParams(search: string | URLSearchParams): LocationsParams {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search
  const view = p.get('view')
  const size = Number(p.get('rows'))
  const page = Math.floor(Number(p.get('page')))
  return {
    view: (LOCATIONS_VIEWS as readonly string[]).includes(view ?? '') ? (view as LocationsView) : 'locations',
    q: (p.get('q') ?? '').trim(),
    type: only(list(p.get('type')), LIST_TYPES),
    active: only(list(p.get('active')), ACTIVE_CHOICES),
    at: (p.get('at') ?? '').trim().toUpperCase(),
    bq: (p.get('bq') ?? '').trim(),
    page: page >= 1 ? page : 1,
    pageSize: (LOCATIONS_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

export function serializeLocationsParams(state: LocationsParams, keep: string = ''): string {
  const p = new URLSearchParams(keep)
  for (const k of OWN_KEYS) p.delete(k)
  const d = DEFAULT_LOCATIONS_PARAMS
  if (state.view !== d.view) p.set('view', state.view)
  if (state.q) p.set('q', state.q)
  if (state.type.length) p.set('type', state.type.join(','))
  if (state.active.length) p.set('active', state.active.join(','))
  if (state.at) p.set('at', state.at)
  if (state.bq) p.set('bq', state.bq)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== d.pageSize) p.set('rows', String(state.pageSize))
  return p.toString()
}

export function locationFiltersOn(s: LocationsParams): number {
  return (s.q ? 1 : 0) + (s.type.length ? 1 : 0) + (s.active.length ? 1 : 0)
}

export function clearedLocations(s: LocationsParams): LocationsParams {
  return { ...s, q: '', type: [], active: [], page: 1 }
}

// ── API shapes ──

export interface ApiFeed { channel: string | null; marketplace: string | null }
export interface ApiLocation {
  id: string
  code: string
  name: string
  type: LocationType
  isActive: boolean
  syncRoutes?: ApiFeed[]
  feedsEveryMarket?: boolean
  warehouseId: string | null
  skuCount: number
  totalQuantity: number
  totalReserved: number
  totalAvailable: number
}
export interface ApiWarehouse {
  id: string
  code: string
  name: string
  addressLine1: string | null
  addressLine2: string | null
  postalCode: string | null
  city: string | null
  country: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
}
export interface ApiShopifyLocation {
  id: string
  code: string
  name: string
  externalLocationId: string | null
  isActive: boolean
  skuCount: number
  totalQuantity: number
  /** When Shopify last sent a stock number of this location (absent from an older API). */
  lastReportAt?: string | null
}
export interface ApiDiscover { total: number; created: number; updated: number; unchanged: number; errors: Array<{ externalLocationId: string; error: string }> }
export interface ApiBinProduct { productId: string; sku: string | null; name: string | null; units: number }
export interface ApiBin {
  id: string
  locationId: string
  code: string
  name: string | null
  zone: string | null
  binType: string | null
  capacity: number | null
  isActive: boolean
  units: number
  productCount: number
  products: ApiBinProduct[]
}
/** GET /api/stock/bins/unbinned: per SKU, on hand − the units its bins hold (only SKUs with loose units). */
export interface ApiUnbinnedItem { productId: string; variationId: string | null; sku: string | null; name: string | null; onHand: number; inBins: number; loose: number }
export interface ApiUnbinned { items: ApiUnbinnedItem[]; loose: number }

/** "GALE-JKT-BLK-L 4 · AIREON-VEST 3 · and 2 more": the first `max` SKUs with no bin. */
export function unbinnedWords(items: readonly ApiUnbinnedItem[], max = 8): { shown: ApiUnbinnedItem[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) }
}
export interface ApiBinUnits { binId: string; code: string; name: string | null; zone: string | null; units: number }

// ── Words ──

const n = (v: number) => v.toLocaleString('en-GB')
export const unitsWords = (v: number) => `${n(v)} ${v === 1 ? 'unit' : 'units'}`
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2 Oct" (this year) or "2 Oct 2025". */
export function dateWords(iso: string | null | undefined, now: number): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const year = d.getUTCFullYear() === new Date(now).getUTCFullYear() ? '' : ` ${d.getUTCFullYear()}`
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year}`
}

/** "Via dell'Industria 12, 47921 Rimini" — street, postcode + city; the country only when it is not Italy. */
export function addressWords(w: Pick<ApiWarehouse, 'addressLine1' | 'addressLine2' | 'postalCode' | 'city' | 'country'> | null): string | null {
  if (!w) return null
  const town = [w.postalCode, w.city].filter((x) => x && x.trim()).join(' ')
  const parts = [w.addressLine1, w.addressLine2, town, w.country && w.country !== 'IT' ? w.country : null].filter((x): x is string => !!x && !!x.trim())
  return parts.length ? parts.join(', ') : null
}

/** One feed in words (as Valuation's channelWords): "Amazon IT", "eBay", or a market alone: "IT". */
export function feedWords(f: ApiFeed): string {
  const m = (f.marketplace ?? '').trim().toUpperCase()
  if (!f.channel) return m
  const name = channelLabel(f.channel)
  return !m || m === 'GLOBAL' || m === 'DEFAULT' ? name : `${name} ${m}`
}

export type RoutesKind = 'every' | 'some' | 'none' | 'off'
/** What a location feeds: every market, a list, nothing (not a sync source), or nothing while switched off. */
export function routesOf(l: ApiLocation): { kind: RoutesKind; words: string } {
  if (l.type !== 'WAREHOUSE') return { kind: 'none', words: 'not a sync source' }
  if (!l.isActive) return { kind: 'off', words: '—' }
  const feeds = (l.syncRoutes ?? []).map(feedWords).filter(Boolean)
  if (l.feedsEveryMarket || feeds.length === 0) return { kind: 'every', words: 'every market' }
  return { kind: 'some', words: feeds.join(' · ') }
}

// ── Rows ──

export interface LocationRow {
  id: string
  code: string
  name: string
  type: LocationType
  typeWord: string
  isActive: boolean
  isDefault: boolean
  warehouse: ApiWarehouse | null
  address: string | null
  createdAt: string | null
  onHand: number
  reserved: number
  available: number
  skus: number
  /** Bins at the location (null: not read, or not a warehouse). */
  bins: number | null
  routes: { kind: RoutesKind; words: string }
  /** Own warehouse: Edit here. FBA, channel-reserved and another business's shared copy are read only. */
  editable: boolean
}

const TYPE_ORDER: Record<LocationType, number> = { WAREHOUSE: 0, AMAZON_FBA: 1, CHANNEL_RESERVED: 2, SHOPIFY_LOCATION: 3 }

/** Active first inside a type, then the code A → Z. */
export function compareLocations(a: LocationRow, b: LocationRow): number {
  return TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || Number(b.isActive) - Number(a.isActive) || a.code.localeCompare(b.code)
}

export function locationRows(
  locations: readonly ApiLocation[],
  warehouses: readonly ApiWarehouse[] | null,
  binCounts: ReadonlyMap<string, number> | null,
): LocationRow[] {
  const byId = new Map((warehouses ?? []).map((w) => [w.id, w]))
  return locations
    .filter((l) => l.type !== 'SHOPIFY_LOCATION')
    .map((l) => {
      const warehouse = l.warehouseId ? byId.get(l.warehouseId) ?? null : null
      const own = l.type === 'WAREHOUSE' && (!l.warehouseId || !!warehouse || warehouses == null)
      return {
        id: l.id,
        code: l.code,
        name: l.name,
        type: l.type,
        typeWord: TYPE_WORDS[l.type] ?? l.type,
        isActive: l.isActive,
        isDefault: !!warehouse?.isDefault,
        warehouse,
        address: addressWords(warehouse),
        createdAt: warehouse?.createdAt ?? null,
        onHand: l.totalQuantity,
        reserved: l.totalReserved,
        available: l.totalAvailable,
        skus: l.skuCount,
        bins: l.type === 'WAREHOUSE' && binCounts ? binCounts.get(l.id) ?? 0 : null,
        routes: routesOf(l),
        editable: own,
      }
    })
    .sort(compareLocations)
}

export function filterLocations(rows: readonly LocationRow[], s: LocationsParams): LocationRow[] {
  const q = s.q.toLowerCase()
  return rows.filter((r) =>
    (!q || [r.code, r.name, r.address ?? ''].some((v) => v.toLowerCase().includes(q)))
    && (!s.type.length || (s.type as string[]).includes(r.type))
    && (!s.active.length || s.active.includes(r.isActive ? 'yes' : 'no')))
}

/** The own warehouses that can hold bins: active first, then the code. */
export function binWarehouses(rows: readonly LocationRow[]): LocationRow[] {
  return rows.filter((r) => r.type === 'WAREHOUSE' && r.editable)
}

/** "Where the units are": own units by warehouse (FBA and the Shopify mirror apart, never added). */
export interface WhereSplit {
  own: number
  fba: number
  mirror: number
  parts: Array<{ id: string; code: string; units: number }>
}

export function whereSplit(locations: readonly ApiLocation[]): WhereSplit {
  let own = 0; let fba = 0; let mirror = 0
  const parts: WhereSplit['parts'] = []
  for (const l of locations) {
    if (l.type === 'WAREHOUSE') {
      own += l.totalQuantity
      if (l.totalQuantity > 0) parts.push({ id: l.id, code: l.code, units: l.totalQuantity })
    } else if (l.type === 'AMAZON_FBA') fba += l.totalQuantity
    else if (l.type === 'SHOPIFY_LOCATION') mirror += l.totalQuantity
  }
  parts.sort((a, b) => b.units - a.units || a.code.localeCompare(b.code))
  return { own, fba, mirror, parts }
}

// ── The location form (New location / Edit) ──

/** The code a location is made with (the server's rule): upper case, letters, digits and dashes, up to 30. */
export const LOCATION_CODE = /^[A-Z0-9][A-Z0-9-]{0,29}$/

export interface LocationForm {
  code: string
  name: string
  type: 'WAREHOUSE' | 'AMAZON_FBA'
  street: string
  postcode: string
  city: string
  country: string
  isActive: boolean
}

export const BLANK_LOCATION: LocationForm = { code: '', name: '', type: 'WAREHOUSE', street: '', postcode: '', city: '', country: 'IT', isActive: true }

export function formOf(r: LocationRow): LocationForm {
  const w = r.warehouse
  return {
    code: r.code, name: r.name, type: r.type === 'AMAZON_FBA' ? 'AMAZON_FBA' : 'WAREHOUSE',
    street: w?.addressLine1 ?? '', postcode: w?.postalCode ?? '', city: w?.city ?? '', country: w?.country ?? '', isActive: r.isActive,
  }
}

/** Why the switch-off cannot be saved (units still there), or null. */
export function switchOffHeld(row: Pick<LocationRow, 'code' | 'onHand' | 'reserved' | 'isActive'> | null, f: LocationForm): string | null {
  if (!row || !row.isActive || f.isActive) return null
  return row.onHand > 0 || row.reserved > 0 ? `${row.code} still holds ${unitsWords(row.onHand)} — move or count them out first.` : null
}

/** Why Save cannot run, or null. `row` = the location being edited (null: New location). */
export function locationHeld(f: LocationForm, row: LocationRow | null): string | null {
  if (!row) {
    if (!f.code.trim()) return 'Type a code.'
    if (!LOCATION_CODE.test(f.code.trim().toUpperCase())) return 'The code takes letters, digits and dashes, up to 30.'
  }
  if (!f.name.trim()) return 'Type a name.'
  const country = f.country.trim()
  if (country && !/^[A-Za-z]{2}$/.test(country)) return 'The country is two letters, e.g. IT.'
  const off = switchOffHeld(row, f)
  if (off) return off
  if (row && !locationChanges(f, row).any) return 'Nothing changed.'
  return null
}

/** POST /stock/locations — a WAREHOUSE also makes its Warehouse row with this address. */
export function newLocationBody(f: LocationForm): Record<string, unknown> {
  const address = {
    ...(f.street.trim() ? { street: f.street.trim() } : {}),
    ...(f.postcode.trim() ? { postcode: f.postcode.trim() } : {}),
    ...(f.city.trim() ? { city: f.city.trim() } : {}),
    ...(f.country.trim() ? { country: f.country.trim().toUpperCase() } : {}),
  }
  return {
    code: f.code.trim().toUpperCase(), name: f.name.trim(), type: f.type, isActive: f.isActive,
    ...(Object.keys(address).length ? { address } : {}),
  }
}

export interface LocationChanges {
  any: boolean
  /** PATCH /stock/warehouses/:id — name and address (blank = cleared); the name lands on the location too. */
  warehouse: Record<string, unknown> | null
  /** PATCH /stock/locations/:id — the switch, and the name when there is no Warehouse row. */
  location: Record<string, unknown> | null
}

/** What an Edit sends: only what changed, each part to the row that holds it. */
export function locationChanges(f: LocationForm, row: LocationRow): LocationChanges {
  const was = formOf(row)
  const w: Record<string, unknown> = {}
  const l: Record<string, unknown> = {}
  const nameChanged = f.name.trim() !== was.name.trim()
  if (row.warehouse) {
    if (nameChanged) w.name = f.name.trim()
    if (f.street.trim() !== was.street.trim()) w.addressLine1 = f.street.trim() || null
    if (f.postcode.trim() !== was.postcode.trim()) w.postalCode = f.postcode.trim() || null
    if (f.city.trim() !== was.city.trim()) w.city = f.city.trim() || null
    if (f.country.trim() && f.country.trim().toUpperCase() !== was.country.trim().toUpperCase()) w.country = f.country.trim().toUpperCase()
  } else if (nameChanged) l.name = f.name.trim()
  if (f.isActive !== row.isActive) l.isActive = f.isActive
  const warehouse = Object.keys(w).length ? w : null
  const location = Object.keys(l).length ? l : null
  return { any: !!warehouse || !!location, warehouse, location }
}

/** True when the address fields can be saved for this row (it has a Warehouse row, or it is new). */
export const addressEditable = (row: LocationRow | null) => !row || !!row.warehouse

// ── Shopify locations ──

export interface ShopifyRow { id: string; name: string; code: string; isActive: boolean; skus: number; units: number; reported: string }

/** Shopify tells Nexus each change of a number by itself: "Last number today 09:20", or that none came yet. */
const reportedWords = (at: string | null | undefined, when: WhenOptions): string => (at ? `Last number ${whenInSentence(at, when)}` : 'No number from Shopify yet')

export function shopifyRows(list: readonly ApiShopifyLocation[], when: WhenOptions = {}): ShopifyRow[] {
  return list
    .map((l) => ({ id: l.id, name: l.name, code: l.code, isActive: l.isActive, skus: l.skuCount, units: l.totalQuantity, reported: reportedWords(l.lastReportAt, when) }))
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))
}

/** "Discover: 2 found · 0 new · 1 error" — honest on failure (the old tab said "complete" and hid errors[]). */
export function discoverWords(d: ApiDiscover): { title: string; tone: 'success' | 'warning'; lines: string[] } {
  const errors = d.errors.length
  const title = `Discover: ${d.total} found · ${d.created} new${d.updated ? ` · ${d.updated} changed` : ''}${errors ? ` · ${errors} ${errors === 1 ? 'error' : 'errors'}` : ''}`
  return { title, tone: errors ? 'warning' : 'success', lines: d.errors.map((e) => (e.externalLocationId && e.externalLocationId !== '*' ? `${e.externalLocationId}: ${e.error}` : e.error)) }
}

// ── Bins ──

export interface BinRow {
  id: string
  code: string
  name: string | null
  zone: string | null
  /** "A · jackets": the zone, then the name when it says more than the code. */
  where: string
  capacity: number | null
  isActive: boolean
  units: number
  skus: number
  products: ApiBinProduct[]
}

export function binRows(bins: readonly ApiBin[]): BinRow[] {
  return bins
    .map((b) => {
      const name = b.name && b.name !== b.code ? b.name : null
      const where = [b.zone, name].filter(Boolean).join(' · ') || '—'
      return { id: b.id, code: b.code, name: b.name, zone: b.zone, where, capacity: b.capacity, isActive: b.isActive, units: b.units, skus: b.productCount, products: b.products }
    })
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || (a.zone ?? '').localeCompare(b.zone ?? '') || a.code.localeCompare(b.code))
}

export function filterBins(rows: readonly BinRow[], q: string): BinRow[] {
  const t = q.trim().toLowerCase()
  if (!t) return [...rows]
  return rows.filter((r) => [r.code, r.zone ?? '', r.name ?? ''].some((v) => v.toLowerCase().includes(t))
    || r.products.some((p) => (p.sku ?? '').toLowerCase().includes(t)))
}

/** "1,018 of 1,020 units are in a bin · 2 have no bin". */
export function binCover(onHand: number, bins: readonly BinRow[]): { inBins: number; onHand: number; loose: number } {
  const inBins = bins.reduce((t, b) => t + b.units, 0)
  return { inBins, onHand, loose: Math.max(0, onHand - inBins) }
}

export interface BinForm { code: string; name: string; zone: string; capacity: string }
export const BLANK_BIN: BinForm = { code: '', name: '', zone: '', capacity: '' }
export const binFormOf = (b: BinRow): BinForm => ({ code: b.code, name: b.name ?? '', zone: b.zone ?? '', capacity: b.capacity == null ? '' : String(b.capacity) })

export function binHeld(f: BinForm, row: BinRow | null): string | null {
  if (!row && !f.code.trim()) return 'Type a bin code.'
  const cap = f.capacity.trim()
  if (cap && !/^\d+$/.test(cap)) return 'The capacity is a whole number of units.'
  if (row) {
    const was = binFormOf(row)
    if (f.name.trim() === was.name.trim() && f.zone.trim() === was.zone.trim() && cap === was.capacity) return 'Nothing changed.'
  }
  return null
}

export function binBody(f: BinForm, locationId: string | null): Record<string, unknown> {
  const cap = f.capacity.trim()
  return {
    ...(locationId ? { locationId, code: f.code.trim() } : {}),
    name: f.name.trim() || null,
    zone: f.zone.trim() || null,
    capacity: cap ? Number(cap) : null,
  }
}

/** Why Move cannot run, or null. */
export function moveHeld(m: { productId: string; fromBinId: string; toBinId: string; units: string }, max: number | null): string | null {
  if (!m.productId) return 'Pick the product.'
  if (!m.fromBinId) return 'Pick the bin to move from.'
  if (!m.toBinId) return 'Pick the bin to move to.'
  if (m.fromBinId === m.toBinId) return 'Pick a different bin to move to.'
  if (!/^\d+$/.test(m.units.trim()) || Number(m.units) <= 0) return 'Type the units, a whole number above 0.'
  if (max != null && Number(m.units) > max) return `The bin holds ${unitsWords(max)} of this product.`
  return null
}
