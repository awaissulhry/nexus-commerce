/**
 * ISR v2 ST-4 — the Stock product window (boards S03, S03b, S03c, S03P, S03s), as pure functions. No React: the tests
 * import it in Node. The window reads ONE bundle, `GET /api/stock/product/:id?family=true` (the old drawer's read), and
 * this file turns it into what each part draws:
 *
 *   windowTabs(bundle)            the tabs: a product Stock & bins · Reserved · Channels · Movements · Lots & serials · Cost ·
 *                                 Supply story (X06);
 *                                 a parent (family) Sizes · Movements · Channels (S03c "Parent product")
 *   startTab(tab, isParent)       the tab on show: the address's when the product has it, else the first one
 *   locationRows(bundle)          Stock & bins: own warehouses (editable), the own total, then the kept-apart rows
 *                                 (Amazon FBA: read only, lock; Shopify / channel mirrors) — never added to own stock
 *   toSellEquation(bundle)        the "why" of available: on hand − reserved (+ shared) − buffer = to sell
 *   heroOf(bundle, now)           the ONE next step on top (S03 hero, S03s): recalled lot > push failed > only at Amazon >
 *                                 shared pool > reorder soon > nothing to do
 *   channelRows(bundle)           Channels (S03b): what each listing shows, what it should show and why, mode, last push,
 *                                 state words (In step / Drift / Push failed + the error / Read only)
 *   reservationRows(bundle, now)  Reserved (S03c): why, for, where, units, ends; Release only for a manual hold of this
 *                                 business; a hold kept for another business says so instead
 *   lotRows(bundle, now)          Lots & serials: OK / expiring soon (≤ 30 d) / Recalled + the recall
 *   costView(bundle)              Cost: WAC, own value, FBA value apart, the layers (all the read returned)
 *   sizeRows(bundle)              Sizes × locations of a parent; FBA locked; status words; no editable parent number
 *   movementRows(list, locations) Movements: when, where, signed change, after, reason words, by, reference
 *
 * FBA is read only everywhere: no function here offers a write on an Amazon FBA level (`ownLevel` is the only door).
 */

// ── The bundle (apps/api services/stock/stock-read.service.ts `readProductStock`) ──

export type LocationType = 'WAREHOUSE' | 'AMAZON_FBA' | 'SHOPIFY_LOCATION' | 'CHANNEL_RESERVED' | string

export interface BundleLocation { id: string; code: string; name: string; type: LocationType; isActive?: boolean }

export interface BundleLevel {
  id: string
  location: BundleLocation
  quantity: number
  reserved: number
  available: number
  reorderThreshold: number | null
  lastUpdatedAt: string | null
  lastSyncedAt?: string | null
  syncStatus?: string | null
  activeReservations: number
}

export interface BundleListing {
  id: string
  channel: string
  marketplace: string | null
  listingStatus: string | null
  syncStatus: string | null
  lastSyncedAt: string | null
  lastSyncStatus: string | null
  lastSyncError: string | null
  quantity: number | null
  stockBuffer: number | null
  externalListingId: string | null
}

export interface BundleAtpRow {
  channelListingId: string
  channel: string
  marketplace: string
  fulfillmentMethod: string | null
  externalListingId: string | null
  listingStatus: string
  stockBuffer: number
  followMasterQuantity: boolean
  resolvedLocationCode: string | null
  source: string
  poolLenderName?: string
  state: 'FOLLOW' | 'PINNED' | 'PAUSED' | 'CLOSED' | 'UNCOUNTED' | 'FBA_EXCLUDED' | string
  onHand: number
  available: number
  channelQuantity: number | null
  drift: number | null
}

export interface UsedBy { businessName: string; orderRef: string | null }

export interface BundleMovement {
  id: string
  change: number
  balanceAfter: number | null
  quantityBefore?: number | null
  reason: string
  referenceType?: string | null
  referenceId?: string | null
  actor?: string | null
  /** The names behind the ids (absent from an older API). */
  referenceLabel?: string | null
  actorName?: string | null
  notes?: string | null
  createdAt: string
  locationId?: string | null
  fromLocationId?: string | null
  toLocationId?: string | null
  usedBy?: UsedBy | null
}

export type HoldSource =
  | { kind: 'transfer'; transferId: string; number: string; status: string }
  | { kind: 'fbaSend'; planId: string; shipments: Array<{ id: string; shipmentId: string; status: string }> }

export interface BundleReservation {
  id: string
  quantity: number
  orderId: string | null
  reason: string
  kind?: string | null
  expiresAt: string | null
  createdAt: string
  location: { id: string; code: string }
  usedBy: UsedBy | null
  source: HoldSource | null
}

export interface BundleLot {
  id: string
  lotNumber: string
  receivedAt: string | null
  expiresAt: string | null
  unitsReceived: number
  unitsRemaining: number
  supplierLotRef: string | null
  recalls: Array<{ id: string; reason: string | null; openedAt: string | null }>
}

export interface BundleSerial {
  id: string
  serialNumber: string
  status: string
  receivedAt: string | null
  currentOrderId: string | null
  manufacturerRef: string | null
  lot: { id: string; lotNumber: string } | null
}

export interface BundleLayer {
  id: string
  receivedAt: string
  unitCostCents: number
  unitsReceived: number
  unitsRemaining: number
  inboundShipmentId: string | null
  notes: string | null
  locationCode: string | null
}

export interface PoolSource { lenderName: string; grantId?: string; quantity: number; reserved: number; available: number; products?: number }

export interface LentUsage { workspaceId: string; businessName: string; heldNow: number; sold30d: number; putBack30d: number }

export interface FamilyChild {
  id: string
  sku: string
  name: string
  thumbnailUrl: string | null
  abcClass: string | null
  lowStockThreshold: number
  totalStock: number
  totalReserved: number
  totalAvailable: number
  inTransit: number
  poolSource: PoolSource | null
  stockLevels: Array<{ locationId: string; locationCode: string; locationType: LocationType; quantity: number; reserved: number; available: number }>
}

export interface ProductBundle {
  product: {
    id: string
    sku: string
    name: string
    amazonAsin: string | null
    isParent: boolean
    abcClass: string | null
    lowStockThreshold: number | null
    costPrice: number | null
    costingMethod?: string | null
    weightedAvgCostCents: number | null
    thumbnailUrl: string | null
  }
  stockLevels: BundleLevel[]
  channelListings: BundleListing[]
  atpPerChannel?: BundleAtpRow[]
  movements: BundleMovement[]
  salesVelocity: {
    last30Units: number
    avgDailyUnits: number
    daysOfStock: number | null
    totalAvailable: number
    dailyHistory: Array<{ day: string; units: number }>
  }
  atp: {
    leadTimeDays: number
    leadTimeSource?: string
    totalOpenInbound: number
    transfersInTransit?: Array<{ destinationLocationId: string; units: number }>
    fbaInbound?: number
    openShipments?: Array<{ shipmentId: string; status: string; expectedAt: string | null; remainingUnits: number; reference: string | null; countsAsSupply: boolean }>
    openPurchaseOrders?: Array<{ purchaseOrderId: string; poNumber: string; status: string; expectedAt: string | null; remainingUnits: number; countsAsSupply: boolean }>
  } | null
  costing: { method: string | null; weightedAvgCostCents: number | null; layers: BundleLayer[] }
  reservations: BundleReservation[]
  lots: BundleLot[]
  serials: BundleSerial[]
  serialCounts: Record<string, number>
  poolSource: PoolSource | null
  lentUsage?: LentUsage[]
  inTransit?: { units: number; lines: Array<{ transferId: string; number: string; status: string; destination: { id: string; code: string; name: string }; units: number; shippedAt: string | null }> }
  family: null | {
    totalStock: number
    totalReserved: number
    totalAvailable: number
    locations: BundleLocation[]
    children: FamilyChild[]
  }
}

// ── Tabs ──

export type WindowTabId = 'stock' | 'reserved' | 'channels' | 'movements' | 'lots' | 'cost' | 'supply' | 'sizes'

export interface WindowTab { id: WindowTabId; label: string; count: number | null }

// X06: "Supply story" last (lane F's tab, `&tab=supply`); a parent has none (the story is one SKU's).
const PRODUCT_TABS: readonly WindowTabId[] = ['stock', 'reserved', 'channels', 'movements', 'lots', 'cost', 'supply']
const PARENT_TABS: readonly WindowTabId[] = ['sizes', 'movements', 'channels']

const TAB_LABEL: Record<WindowTabId, string> = {
  stock: 'Stock & bins', reserved: 'Reserved', channels: 'Channels', movements: 'Movements', lots: 'Lots & serials', cost: 'Cost', supply: 'Supply story', sizes: 'Sizes',
}

/** The tab ids a product (or a parent) has, in board order. */
export function tabIdsOf(isParent: boolean): readonly WindowTabId[] {
  return isParent ? PARENT_TABS : PRODUCT_TABS
}

/**
 * The window's tabs with their counts (S03: "Reserved 3 · Channels 5 · Lots & serials 2"; X06: "Supply story 24" = the
 * story's events in 90 days, null while not read).
 */
export function windowTabs(b: ProductBundle | null, isParent = !!b?.product.isParent, storyCount: number | null = null): WindowTab[] {
  const count = (id: WindowTabId): number | null => {
    if (!b) return null
    switch (id) {
      case 'reserved': return b.reservations.length
      case 'channels': return isParent ? parentListingCount(b) : b.channelListings.length
      case 'lots': return b.lots.length + b.serials.length
      case 'sizes': return b.family?.children.length ?? 0
      case 'supply': return storyCount
      default: return null
    }
  }
  return tabIdsOf(isParent).map((id) => ({ id, label: TAB_LABEL[id], count: count(id) }))
}

function parentListingCount(b: ProductBundle): number {
  return b.channelListings.length
}

/** The tab on show: the address's tab when this product has it; otherwise the first (Stock & bins, or Sizes). */
export function startTab(tab: string | null | undefined, isParent: boolean): WindowTabId {
  const ids = tabIdsOf(isParent)
  const t = (tab ?? '').trim().toLowerCase() as WindowTabId
  return ids.includes(t) ? t : ids[0]
}

// ── Where the stock is ──

export const isOwn = (type: LocationType) => type === 'WAREHOUSE'
export const isFba = (type: LocationType) => type === 'AMAZON_FBA'

export type LocationRowKind = 'own' | 'fba' | 'mirror'

export interface LocationRow {
  kind: LocationRowKind
  levelId: string
  locationId: string
  code: string
  /** "Own warehouse · Milano", "Amazon's number · read 10:30", "Shopify's own number". */
  sub: string
  onHand: number
  reserved: number
  available: number
  /** Units on open transfers to this warehouse (never added to on hand). */
  inTransit: number
  reorderAt: number | null
  activeReservations: number
  lastUpdatedAt: string | null
  /** Only own rows can be adjusted, moved or reserved; FBA and mirrors are read only (a lock). */
  editable: boolean
}

export interface LocationView {
  own: LocationRow[]
  total: { onHand: number; reserved: number; available: number; inTransit: number } | null
  apart: LocationRow[]
}

const TYPE_SUB: Record<string, string> = {
  AMAZON_FBA: "Amazon's number",
  SHOPIFY_LOCATION: "Shopify's own number",
  CHANNEL_RESERVED: 'Kept by the channel',
}

export function locationRows(b: ProductBundle): LocationView {
  const transit = new Map<string, number>()
  for (const t of b.atp?.transfersInTransit ?? []) transit.set(t.destinationLocationId, (transit.get(t.destinationLocationId) ?? 0) + t.units)
  for (const l of b.inTransit?.lines ?? []) if (!b.atp?.transfersInTransit?.length) transit.set(l.destination.id, (transit.get(l.destination.id) ?? 0) + l.units)
  const row = (l: BundleLevel): LocationRow => {
    const kind: LocationRowKind = isOwn(l.location.type) ? 'own' : isFba(l.location.type) ? 'fba' : 'mirror'
    return {
      kind,
      levelId: l.id,
      locationId: l.location.id,
      code: l.location.code,
      sub: kind === 'own' ? `Own warehouse · ${l.location.name}` : (TYPE_SUB[l.location.type] ?? l.location.name),
      onHand: l.quantity,
      reserved: l.reserved,
      available: l.available,
      inTransit: kind === 'own' ? (transit.get(l.location.id) ?? 0) : kind === 'fba' ? (b.atp?.fbaInbound ?? 0) : 0,
      reorderAt: kind === 'own' ? l.reorderThreshold : null,
      activeReservations: l.activeReservations,
      lastUpdatedAt: l.lastUpdatedAt,
      editable: kind === 'own',
    }
  }
  const all = b.stockLevels.map(row)
  const own = all.filter((r) => r.kind === 'own').sort((a, z) => a.code.localeCompare(z.code))
  const apart = all.filter((r) => r.kind !== 'own').sort((a, z) => (a.kind === z.kind ? a.code.localeCompare(z.code) : a.kind === 'fba' ? -1 : 1))
  const total = own.length
    ? own.reduce((t, r) => ({ onHand: t.onHand + r.onHand, reserved: t.reserved + r.reserved, available: t.available + r.available, inTransit: t.inTransit + r.inTransit }), { onHand: 0, reserved: 0, available: 0, inTransit: 0 })
    : null
  return { own, total, apart }
}

/** The own warehouse level with this location id — the ONLY door to a stock write (FBA and mirrors: null). */
export function ownLevel(b: ProductBundle, locationId: string): BundleLevel | null {
  const l = b.stockLevels.find((x) => x.location.id === locationId)
  return l && isOwn(l.location.type) ? l : null
}

/** The Amazon FBA numbers, read only (none: null). */
export function fbaTotals(b: ProductBundle): { onHand: number; reserved: number; available: number } | null {
  const rows = b.stockLevels.filter((l) => isFba(l.location.type))
  if (!rows.length) return null
  return rows.reduce((t, l) => ({ onHand: t.onHand + l.quantity, reserved: t.reserved + l.reserved, available: t.available + l.available }), { onHand: 0, reserved: 0, available: 0 })
}

// ── The "why" of available (EquationStrip) ──

export interface EquationTerm { op: '' | '+' | '−'; value: number; label: string }
export interface Equation { terms: EquationTerm[]; result: number; resultLabel: string; note: string | null }

/**
 * S03 / S03b: "On hand 13 − reserved 3 − buffer 1 = 9 to sell". Own warehouses only (FBA and mirrors are apart). A
 * product that sells from a pool adds the pool's free units ("+ shared 27"), never into on hand. The buffer is the
 * smallest buffer of the listings that follow stock (the most any listing can show); none following → no buffer term.
 */
export function toSellEquation(b: ProductBundle): Equation {
  const own = locationRows(b).total ?? { onHand: 0, reserved: 0, available: 0, inTransit: 0 }
  const terms: EquationTerm[] = [
    { op: '', value: own.onHand, label: 'On hand' },
    { op: '−', value: own.reserved, label: 'reserved' },
  ]
  let result = Math.max(0, own.onHand - own.reserved)
  if (b.poolSource && b.poolSource.available > 0) {
    terms.push({ op: '+', value: b.poolSource.available, label: 'shared' })
    result += b.poolSource.available
  }
  const following = (b.atpPerChannel ?? []).filter((r) => r.state === 'FOLLOW')
  const buffer = following.length ? Math.min(...following.map((r) => Math.max(0, r.stockBuffer ?? 0))) : 0
  if (buffer > 0) {
    terms.push({ op: '−', value: buffer, label: 'buffer' })
    result = Math.max(0, result - buffer)
  }
  const drifts = (b.atpPerChannel ?? []).filter((r) => r.drift != null && r.drift !== 0)
  const note = drifts.length
    ? `drift ${drifts.map((r) => `${channelName(r.channel, r.marketplace, false)} ${r.drift! > 0 ? '+' : '−'}${Math.abs(r.drift!)}`).join(', ')}`
    : null
  return { terms, result, resultLabel: 'to sell', note }
}

// ── The hero: the ONE next step ──

export type HeroTone = 'danger' | 'warning' | 'info' | 'neutral'

export type HeroAction =
  | { kind: 'recall'; recallId: string }
  | { kind: 'channels' }
  | { kind: 'fba' }
  | { kind: 'replenish'; sku: string }
  | null

export interface Hero { id: 'recall' | 'push' | 'fbaOnly' | 'pool' | 'reorder' | 'sizes' | 'none'; tone: HeroTone; title: string; desc: string; action: HeroAction; actionLabel: string | null }

const DAY = 24 * 3600_000

/** "22 Dec", in UTC so tests and every machine agree. */
export function shortDate(at: string | number | Date | null | undefined): string {
  if (at == null) return '—'
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

const n = (v: number) => v.toLocaleString('en-GB')

/** "62", "62, 56", "S, M, L and 2 more". */
const sizeNames = (rows: readonly SizeRow[]): string => {
  const names = rows.map((r) => r.label.replace(/^Size /, ''))
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
}

/**
 * A parent's hero from the sizes table under it, so it never says "in order" above an Out: the sizes that are out,
 * critical or low on our own shelves. A size that sells from a shared pool, or that is only at Amazon, is not one
 * (a size's own window says so too). None → null.
 */
function sizesHero(b: ProductBundle): Hero | null {
  const pooled = new Set((b.family?.children ?? []).filter((c) => c.poolSource).map((c) => c.id))
  const rows = sizeRows(b).filter((r) => !pooled.has(r.id) && !(r.fba > 0 && Object.values(r.byLocation).every((l) => l.onHand === 0)))
  const at = (status: SizeStatus) => rows.filter((r) => r.status === status)
  const groups = ([['out', 'out of stock'], ['critical', 'critical'], ['low', 'low']] as const)
    .map(([status, words]) => ({ status, words, rows: at(status) })).filter((g) => g.rows.length > 0)
  if (groups.length === 0) return null
  const [first, ...rest] = groups
  return {
    id: 'sizes', tone: first!.status === 'out' ? 'danger' : 'warning', action: null, actionLabel: null,
    title: [`${first!.rows.length} ${first!.rows.length === 1 ? 'size' : 'sizes'} ${first!.words}`, ...rest.map((g) => `${g.rows.length} ${g.words}`)].join(' · '),
    desc: `Own warehouses: ${groups.map((g) => `${sizeNames(g.rows)} ${g.words}`).join('; ')}. Open a size for its next step.`,
  }
}

export function heroOf(b: ProductBundle, now: number): Hero {
  const recalled = b.lots.find((l) => l.recalls.length > 0 && l.unitsRemaining > 0)
  if (recalled) {
    return {
      id: 'recall', tone: 'danger', action: { kind: 'recall', recallId: recalled.recalls[0].id }, actionLabel: 'Open the recall',
      title: `${n(recalled.unitsRemaining)} ${recalled.unitsRemaining === 1 ? 'unit is' : 'units are'} in a recalled lot`,
      desc: `${recalled.lotNumber}. Do not ship them.`,
    }
  }
  const failed = channelRows(b).find((r) => r.state === 'failed')
  if (failed) {
    return {
      id: 'push', tone: 'danger', action: { kind: 'channels' }, actionLabel: 'Open Channels',
      title: `${failed.channelLabel} did not take the last number`,
      desc: `It shows ${failed.shows ?? '—'}; it should show ${failed.shouldShow ?? '—'}.${failed.error ? ` ${failed.error}` : ''}`,
    }
  }
  const view = locationRows(b)
  const fba = fbaTotals(b)
  const ownOnHand = view.total?.onHand ?? 0
  if (!b.product.isParent && fba && ownOnHand === 0 && !b.poolSource) {
    return {
      id: 'fbaOnly', tone: 'info', action: { kind: 'fba' }, actionLabel: 'Open Amazon FBA',
      title: 'All of this product is at Amazon',
      desc: `Own stock 0. Amazon has ${n(fba.onHand)}. Nothing to adjust here: Amazon counts it.`,
    }
  }
  if (!b.product.isParent && b.poolSource) {
    return {
      id: 'pool', tone: 'info', action: null, actionLabel: null,
      title: `Sells from ${b.poolSource.lenderName}'s stock`,
      desc: `Own ${n(ownOnHand)}, shared ${n(b.poolSource.available)}. You can adjust your own ${n(ownOnHand)}; the lender counts the shared ${n(b.poolSource.available)}.`,
    }
  }
  const v = b.salesVelocity
  const lead = b.atp?.leadTimeDays ?? null
  if (!b.product.isParent && v.daysOfStock != null && lead != null && v.daysOfStock <= lead + 7) {
    const po = (b.atp?.openPurchaseOrders ?? []).find((p) => p.countsAsSupply && p.remainingUnits > 0)
    const reorder = view.own.find((r) => r.reorderAt != null)?.reorderAt ?? null
    const parts = [`${n(view.total?.available ?? 0)} available at ${v.avgDailyUnits.toLocaleString('en-GB', { maximumFractionDigits: 2 })} sold a day; the supplier needs ${lead} days.`]
    if (po) parts.push(`${po.poNumber} brings ${n(po.remainingUnits)}${po.expectedAt ? ` on ${shortDate(po.expectedAt)}` : ''}.`)
    if (reorder != null) parts.push(`Reorder at ${n(reorder)} per warehouse.`)
    return {
      // Addendum 1 colours: reorder soon / low = amber; red only when nothing is left to sell (out), a recall or a failed push.
      id: 'reorder', tone: v.daysOfStock === 0 || (view.total?.available ?? 0) <= 0 ? 'danger' : 'warning',
      action: { kind: 'replenish', sku: b.product.sku }, actionLabel: 'Open in Replenishment',
      title: v.daysOfStock === 0 ? 'Reorder now: no days of own stock left' : `Reorder soon: about ${v.daysOfStock} ${v.daysOfStock === 1 ? 'day' : 'days'} of own stock left`,
      desc: parts.join(' '),
    }
  }
  void now
  const sizes = b.product.isParent ? sizesHero(b) : null
  if (sizes) return sizes
  return { id: 'none', tone: 'neutral', action: null, actionLabel: null, title: 'Nothing to do', desc: 'Stock, channels and lots are in order.' }
}

// ── Channels (S03b) ──

const CHANNEL_WORDS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }

export function channelName(channel: string, marketplace: string | null | undefined, fba: boolean): string {
  const c = CHANNEL_WORDS[channel.toUpperCase()] ?? channel
  return `${c}${fba ? ' FBA' : ''}${marketplace ? ` ${marketplace}` : ''}`
}

export type ChannelState = 'inStep' | 'drift' | 'failed' | 'readOnly' | 'pending' | 'held' | 'never'

export interface ChannelRow {
  id: string
  channelLabel: string
  channel: string
  market: string | null
  listing: string | null
  shows: number | null
  shouldShow: number | null
  mode: string
  modeTone: 'neutral' | 'info' | 'warning'
  lastPush: string | null
  state: ChannelState
  stateWord: string
  stateTone: 'success' | 'warning' | 'danger' | 'neutral'
  error: string | null
  fba: boolean
}

const MODE: Record<string, string> = {
  FOLLOW: 'Follows own stock', PINNED: 'Fixed', PAUSED: 'Held', CLOSED: 'Closed', UNCOUNTED: 'Not counted', FBA_EXCLUDED: 'Amazon counts',
}

/** The error in short words (the drawer cut at 60 characters; the window keeps 140). */
export function shortError(e: string | null | undefined, max = 140): string | null {
  const t = (e ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export function channelRows(b: ProductBundle): ChannelRow[] {
  const atpOf = new Map((b.atpPerChannel ?? []).map((r) => [r.channelListingId, r]))
  return b.channelListings.map((l) => {
    const a = atpOf.get(l.id)
    const fba = a?.state === 'FBA_EXCLUDED' || a?.fulfillmentMethod === 'FBA'
    const failed = l.lastSyncStatus === 'FAILED' || l.syncStatus === 'FAILED'
    const pending = l.syncStatus === 'PENDING' || l.syncStatus === 'SYNCING' || l.lastSyncStatus === 'PENDING'
    let mode = a ? (MODE[a.state] ?? a.state) : '—'
    if (a?.state === 'PINNED') mode = `Fixed ${n(a.available)}`
    if (a?.state === 'FOLLOW' && a.source === 'SHARED_POOL') mode = `Follows ${a.poolLenderName ?? 'the'} shared stock`
    if (a?.state === 'FOLLOW' && (a.stockBuffer ?? 0) > 0) mode = `${mode} −${a.stockBuffer} buffer`
    const shows = a?.channelQuantity ?? l.quantity ?? null
    const shouldShow = fba ? null : (a ? a.available : null)
    let state: ChannelState
    if (fba) state = 'readOnly'
    else if (failed) state = 'failed'
    else if (a?.state === 'PAUSED' || a?.state === 'CLOSED') state = 'held'
    else if (pending) state = 'pending'
    else if (!l.lastSyncedAt) state = 'never'
    else if (a?.drift != null && a.drift !== 0) state = 'drift'
    else state = 'inStep'
    const words: Record<ChannelState, [string, ChannelRow['stateTone']]> = {
      inStep: ['In step', 'success'], drift: [`Drift ${a?.drift && a.drift > 0 ? '+' : '−'}${Math.abs(a?.drift ?? 0)}`, 'warning'],
      failed: ['Push failed', 'danger'], readOnly: ['Read only', 'neutral'], pending: ['Sending…', 'neutral'],
      held: [a?.state === 'CLOSED' ? 'Closed' : 'Held', 'neutral'], never: ['Never synced', 'warning'],
    }
    return {
      id: l.id,
      channelLabel: channelName(l.channel, null, fba),
      channel: l.channel,
      market: l.marketplace,
      listing: l.externalListingId ?? a?.externalListingId ?? null,
      shows,
      shouldShow,
      mode,
      modeTone: a?.state === 'PINNED' ? 'info' : a?.state === 'PAUSED' ? 'warning' : 'neutral',
      lastPush: fba ? null : l.lastSyncedAt,
      state,
      stateWord: words[state][0],
      stateTone: words[state][1],
      error: failed ? shortError(l.lastSyncError) : null,
      fba,
    }
  })
}

// ── Reserved (S03c) ──

const WHY: Record<string, string> = {
  PENDING_ORDER: 'Order', OPEN_ORDER: 'Order', MANUAL_HOLD: 'Manual', PROMOTION: 'Promotion', CART_HOLD: 'Cart', TRANSFER: 'Transfer', FBA_SEND: 'FBA send',
}

export interface ReservationRow {
  id: string
  why: string
  forWords: string
  orderId: string | null
  where: string
  units: number
  ends: string
  /** Release here: a manual hold or promotion of this business; not an order's (it goes with the order) nor another business's. */
  canRelease: boolean
  /** Why not, in words ("Consumed when it ships", "Released with the transfer"). */
  note: string | null
  usedBy: UsedBy | null
}

/** "in 47 min", "in 2 d", "ended 3 h ago". */
export function endsWords(at: string | null, now: number): string {
  if (!at) return '—'
  const ms = new Date(at).getTime() - now
  if (Number.isNaN(ms)) return '—'
  const abs = Math.abs(ms)
  const words = abs < 3600_000 ? `${Math.max(1, Math.round(abs / 60_000))} min` : abs < DAY ? `${Math.round(abs / 3600_000)} h` : `${Math.round(abs / DAY)} d`
  return ms >= 0 ? `in ${words}` : `ended ${words} ago`
}

export function reservationRows(b: ProductBundle, now: number): ReservationRow[] {
  return b.reservations.map((r) => {
    const why = WHY[r.reason] ?? (r.reason.charAt(0) + r.reason.slice(1).toLowerCase().replace(/_/g, ' '))
    let forWords = r.reason === 'MANUAL_HOLD' ? 'Manual hold' : r.reason === 'PROMOTION' ? 'Promotion' : '—'
    let note: string | null = null
    if (r.orderId) { forWords = `Order ${r.orderId}`; note = 'Consumed when it ships' }
    if (r.source?.kind === 'transfer') { forWords = `Transfer ${r.source.number}`; note = 'Released when the transfer ships' }
    if (r.source?.kind === 'fbaSend') { forWords = 'FBA send plan'; note = 'Released when the FBA shipment leaves' }
    if (r.usedBy) { forWords = `${r.usedBy.businessName}${r.usedBy.orderRef ? ` · order ${r.usedBy.orderRef}` : ''}`; note = 'Held for another business' }
    const canRelease = !r.usedBy && !r.orderId && !r.source && (r.reason === 'MANUAL_HOLD' || r.reason === 'PROMOTION' || r.reason === 'CART_HOLD')
    return {
      id: r.id, why, forWords, orderId: r.orderId, where: r.location.code, units: r.quantity, ends: endsWords(r.expiresAt, now),
      canRelease, note: canRelease ? null : note, usedBy: r.usedBy,
    }
  })
}

// ── Lots & serials ──

export interface LotRow { id: string; lot: string; units: number; received: string; expires: string; state: 'ok' | 'expiring' | 'expired' | 'recalled'; stateWord: string; recallId: string | null }

export function lotRows(b: ProductBundle, now: number): LotRow[] {
  return b.lots.map((l) => {
    const exp = l.expiresAt ? new Date(l.expiresAt).getTime() : null
    const recall = l.recalls[0] ?? null
    const state: LotRow['state'] = recall ? 'recalled' : exp != null && exp < now ? 'expired' : exp != null && exp - now <= 30 * DAY ? 'expiring' : 'ok'
    const stateWord = { ok: 'OK', expiring: 'Expiring soon', expired: 'Expired', recalled: 'Recalled' }[state]
    return { id: l.id, lot: l.lotNumber, units: l.unitsRemaining, received: shortDate(l.receivedAt), expires: l.expiresAt ? shortDate(l.expiresAt) : '—', state, stateWord, recallId: recall?.id ?? null }
  })
}

const SERIAL_WORDS: Record<string, string> = { IN_STOCK: 'In stock', RESERVED: 'Reserved', SOLD: 'Sold', RETURNED: 'Returned', DEFECTIVE: 'Defective', SCRAPPED: 'Scrapped' }

export function serialWords(status: string): string {
  return SERIAL_WORDS[status] ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ')
}

/** "Serials: not tracked for this product." or "Serials: 4 in stock · 1 sold". */
export function serialSummary(b: ProductBundle): string {
  const parts = Object.entries(b.serialCounts ?? {}).filter(([, c]) => c > 0).map(([s, c]) => `${n(c)} ${serialWords(s).toLowerCase()}`)
  return parts.length ? `Serials: ${parts.join(' · ')}.` : 'Serials: not tracked for this product.'
}

// ── Cost ──

export interface CostView {
  wacCents: number | null
  ownUnits: number
  ownValueCents: number | null
  fbaUnits: number
  fbaValueCents: number | null
  layers: Array<{ id: string; received: string; unitsLeft: number; unitCostCents: number; from: string }>
}

export function costView(b: ProductBundle): CostView {
  const wac = b.costing.weightedAvgCostCents ?? (b.product.costPrice != null ? Math.round(b.product.costPrice * 100) : null)
  const own = locationRows(b).total?.onHand ?? 0
  const fba = fbaTotals(b)?.onHand ?? 0
  return {
    wacCents: wac,
    ownUnits: own,
    ownValueCents: wac == null ? null : wac * own,
    fbaUnits: fba,
    fbaValueCents: wac == null ? null : wac * fba,
    layers: b.costing.layers.map((l) => ({
      id: l.id, received: shortDate(l.receivedAt), unitsLeft: l.unitsRemaining, unitCostCents: l.unitCostCents,
      from: l.notes?.match(/PO-[\w-]+/)?.[0] ?? (l.inboundShipmentId ? 'Inbound shipment' : l.locationCode ?? '—'),
    })),
  }
}

// ── Sizes (a parent) ──

export type SizeStatus = 'out' | 'critical' | 'low' | 'ok'

export interface SizeRow {
  id: string
  sku: string
  label: string
  /** Per own warehouse code: on hand and reserved. */
  byLocation: Record<string, { onHand: number; reserved: number }>
  ownAvailable: number
  fba: number
  status: SizeStatus
  statusWord: string
}

/** The supply ladder (RULING L8) on own available against the size's threshold: Out · Critical · Low · OK. */
export function sizeStatus(available: number, threshold: number | null | undefined): SizeStatus {
  if (available <= 0) return 'out'
  const t = threshold && threshold > 0 ? threshold : 5
  if (available <= Math.max(1, Math.floor(t / 2))) return 'critical'
  if (available <= t) return 'low'
  return 'ok'
}

const SIZE_WORDS: Record<SizeStatus, string> = { out: 'Out of stock', critical: 'Critical', low: 'Low', ok: 'In stock' }

export function sizeColumns(b: ProductBundle): string[] {
  const codes = new Set<string>()
  for (const c of b.family?.children ?? []) for (const l of c.stockLevels) if (isOwn(l.locationType)) codes.add(l.locationCode)
  return [...codes].sort()
}

export function sizeRows(b: ProductBundle): SizeRow[] {
  const parentSku = b.product.sku
  return (b.family?.children ?? []).map((c) => {
    const byLocation: SizeRow['byLocation'] = {}
    let fba = 0
    for (const l of c.stockLevels) {
      if (isOwn(l.locationType)) {
        const cur = byLocation[l.locationCode] ?? { onHand: 0, reserved: 0 }
        byLocation[l.locationCode] = { onHand: cur.onHand + l.quantity, reserved: cur.reserved + l.reserved }
      } else if (isFba(l.locationType)) fba += l.quantity
    }
    const status = sizeStatus(c.totalAvailable, c.lowStockThreshold)
    const tail = c.sku.startsWith(`${parentSku}-`) ? c.sku.slice(parentSku.length + 1) : c.sku
    return { id: c.id, sku: c.sku, label: `Size ${tail}`, byLocation, ownAvailable: c.totalAvailable, fba, status, statusWord: SIZE_WORDS[status] }
  })
}

// ── Movements ──

const REASON_WORDS: Record<string, string> = {
  ORDER_PLACED: 'Order placed', ORDER_SHIPPED: 'Order shipped', ORDER_CANCELLED: 'Order cancelled', RETURN_RECEIVED: 'Return received',
  INBOUND_RECEIVED: 'Received', PO_RECEIVED: 'Received', TRANSFER_OUT: 'Transfer sent', TRANSFER_IN: 'Transfer received',
  MANUAL_ADJUSTMENT: 'Adjusted', INVENTORY_COUNT: 'Recount', WRITE_OFF: 'Write-off', SYNC_RECONCILIATION: 'Sync',
  FBA_SYNC: 'Amazon sync', RESERVATION_CREATED: 'Reserved', RESERVATION_RELEASED: 'Released', BIN_TRANSFER: 'Bin move',
  IMPORT: 'Import', CYCLE_COUNT: 'Recount',
}

export function reasonWords(reason: string, notes?: string | null): string {
  const pick = notes?.match(/^\[([A-Z_]+)\]/)?.[1]
  const base = REASON_WORDS[reason] ?? (reason.charAt(0) + reason.slice(1).toLowerCase().replace(/_/g, ' '))
  const pickWords = pick ? pick.charAt(0) + pick.slice(1).toLowerCase().replace(/_/g, ' ') : ''
  if (pick && pick !== 'UNDO') return pickWords === base ? base : `${base} · ${pickWords}`
  return pick === 'UNDO' ? `${base} · undo` : base
}

/** The actor in a person's words: system jobs say "System". */
export function actorWords(actor: string | null | undefined): string {
  const a = (actor ?? '').trim()
  if (!a) return 'System'
  if (/^(system|cron|sweep|sync|job|worker)/i.test(a) || /-(sweep|cron|sync|job)$/i.test(a) || /^[a-z]+(-[a-z]+)+$/.test(a)) return 'System'
  // A person with no name in Nexus: never their id.
  return isRecordId(a.replace(/^user:/, '')) ? 'A team member' : a
}

/** A cuid or an id with a UUID in it: ours, for nobody to read. */
const isRecordId = (v: string) => /^c[a-z0-9]{20,}$/i.test(v) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(v)

/** What a reference is, when it has no name of its own (by kind, "_" and case left out). */
const REFERENCE_KIND: Record<string, string> = {
  RESERVATION: 'Hold', STOCKRESERVATION: 'Hold', TRANSFER: 'Transfer', STOCKTRANSFER: 'Transfer', STOCKTRANSFERLINE: 'Transfer', CYCLECOUNT: 'Count', CASECOUNT: 'Case count',
  INBOUNDSHIPMENT: 'Shipment', IMPORT: 'Import', BULKIMPORT: 'Import', BULKIMPORTREVERT: 'Import undone', RETURN: 'Return', WORKORDER: 'Work order', STOCKMOVEMENT: 'Undo',
  FBAINBOUNDPLAN: 'FBA plan', FBAINBOUNDSHIPMENT: 'FBA shipment', CHANNELSTOCKEVENT: 'Channel count', ORDER: 'Order',
}

/** The reference in a person's words: its name ("TR-000129", "PO-2026-0412", the order number), else its kind ("Hold"). */
export function referenceWords(m: { referenceType?: string | null; referenceId?: string | null; referenceLabel?: string | null; orderId?: string | null }): string {
  const kind = (m.referenceType ?? '').replace(/_/g, '').toUpperCase()
  const label = m.referenceLabel?.trim()
  if (label) return kind === 'CYCLECOUNT' && /^auto-scheduled/i.test(label) ? 'Auto count (ABC)' : label
  const id = m.orderId ?? m.referenceId ?? null
  if (!id) return '—'
  // A marketplace's own order number and a number like "TR-0042" are names; every other id here is a record id of ours.
  if ((m.orderId || kind === 'ORDER' || /^[A-Z]{2,4}-[\d-]*\d$/.test(id)) && !isRecordId(id)) return id
  return m.orderId ? 'Order' : REFERENCE_KIND[kind] ?? (isRecordId(id) ? '—' : id)
}

export interface MovementRow { id: string; when: string; where: string; change: number; changeWords: string; after: number | null; reason: string; by: string; reference: string; usedBy: UsedBy | null }

/** "14 Dec 10:31" (UTC when no zone is given, so tests agree). */
export function dayTime(at: string | number | Date, timeZone?: string): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone })
  return `${day} ${time}`
}

export function signed(v: number): string {
  return v > 0 ? `+${n(v)}` : v < 0 ? `−${n(Math.abs(v))}` : '0'
}

export function movementRows(list: readonly BundleMovement[], codes: ReadonlyMap<string, string>, timeZone?: string): MovementRow[] {
  return list.map((m) => {
    const at = (id: string | null | undefined) => (id ? codes.get(id) ?? '—' : null)
    const from = at(m.fromLocationId)
    const to = at(m.toLocationId)
    const where = from && to ? `${from} → ${to}` : at(m.locationId) ?? from ?? to ?? '—'
    return {
      id: m.id, when: dayTime(m.createdAt, timeZone), where, change: m.change, changeWords: signed(m.change), after: m.balanceAfter ?? null,
      reason: reasonWords(m.reason, m.notes), by: actorWords(m.actorName ?? m.actor), reference: referenceWords(m), usedBy: m.usedBy ?? null,
    }
  })
}

/** Location id → code, from the bundle's levels (and a family's location list). */
export function locationCodes(b: ProductBundle): Map<string, string> {
  const m = new Map<string, string>()
  for (const l of b.stockLevels) m.set(l.location.id, l.location.code)
  for (const l of b.family?.locations ?? []) m.set(l.id, l.code)
  return m
}

// ── Header ──

/**
 * The variant words of a size/colour ("Black · L"): the product's own variant attributes (PIM, in their order), else —
 * a child without attributes — the last SKU segment ("GALE-JKT-BLK-L" → "L"). A product with no parent has none.
 */
export function variantWords(attrs: unknown, sku: string, parentId: string | null): string | null {
  if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
    // jsonb keeps keys by length, not as written ("Size" before "Color"): colour first, then size, then the rest.
    const rank = (k: string) => (/^(colou?re?|farbe|couleur)$/i.test(k) ? 0 : /^(size|taglia|größe|groesse|taille)$/i.test(k) ? 1 : 2)
    const entries = Object.entries(attrs as Record<string, unknown>).sort((a, b) => rank(a[0]) - rank(b[0]))
    const values = entries.map(([, v]) => (v == null ? '' : String(v).trim())).filter(Boolean)
    if (values.length) return values.join(' · ')
  }
  if (!parentId) return null
  const tail = sku.split('-').pop()?.trim()
  return tail && tail !== sku ? tail : null
}

/** "GALE Touring Jacket · Black · L" (the board's window title). */
export function titleOf(name: string, variant: string | null): string {
  return variant && !name.endsWith(variant) ? `${name} · ${variant}` : name
}

/** "GALE-JKT-BLK-L · ASIN B0CX4GALEL · bin A-03-2" / a parent: "GALE-JKT-BLK · parent · 5 sizes · 2 warehouses". */
export function subtitleOf(b: ProductBundle, mainBin: string | null): string {
  if (b.product.isParent) {
    const sizes = b.family?.children.length ?? 0
    const wh = sizeColumns(b).length
    return [b.product.sku, 'parent', `${sizes} ${sizes === 1 ? 'size' : 'sizes'}`, `${wh} ${wh === 1 ? 'warehouse' : 'warehouses'}`].join(' · ')
  }
  return [b.product.sku, b.product.amazonAsin ? `ASIN ${b.product.amazonAsin}` : null, mainBin ? `bin ${mainBin}` : null].filter(Boolean).join(' · ')
}

/** FBM / FBA / Shared pool tags, in that order (as the Overview row). */
export function tagsOf(b: ProductBundle): string[] {
  const out: string[] = []
  const own = b.product.isParent ? (b.family?.children ?? []).some((c) => c.stockLevels.some((l) => isOwn(l.locationType))) : b.stockLevels.some((l) => isOwn(l.location.type))
  const fba = b.product.isParent ? (b.family?.children ?? []).some((c) => c.stockLevels.some((l) => isFba(l.locationType))) : b.stockLevels.some((l) => isFba(l.location.type))
  if (own) out.push('FBM')
  if (fba) out.push('FBA')
  if (b.poolSource) out.push('Shared pool')
  return out
}

/** The footer's held reasons for one product: no write without the permission, none on a parent, none with no own shelf. */
export function writesHeld(b: ProductBundle | null, permissionHeld: string | null): { adjust: string | null; move: string | null; reserve: string | null } {
  if (!b) return { adjust: 'Reading the product…', move: 'Reading the product…', reserve: 'Reading the product…' }
  if (permissionHeld) return { adjust: permissionHeld, move: permissionHeld, reserve: permissionHeld }
  if (b.product.isParent) {
    const why = 'Open a size to adjust, move or reserve: the parent has no number of its own.'
    return { adjust: why, move: why, reserve: why }
  }
  const own = locationRows(b).own
  if (!own.length) {
    const why = 'No own warehouse holds this product: Amazon FBA and channel mirrors are read only.'
    return { adjust: why, move: why, reserve: why }
  }
  return {
    adjust: null,
    move: own.every((r) => r.available <= 0) ? 'Nothing available to move: every own unit is reserved or out.' : null,
    reserve: own.every((r) => r.available <= 0) ? 'Nothing available to reserve.' : null,
  }
}
