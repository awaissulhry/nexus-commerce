/**
 * Outbound v2 visual pass §9 (ov2v/api-order-window) — the order window's one source for "can I ship this, why not,
 * and what next". Pure: the API's order read (`apps/api/src/services/fulfillment/outbound-order-window.service.ts`)
 * gathers the facts and calls `orderWindow()`; the window's hero and the tab ⚠ badges both read its `blockers` and
 * `nextAction`, so they can never disagree.
 *
 *   orderSteps(...)     the "Where it is" times: ordered · paid · shipment created · packed · label · shipped · first /
 *                       last carrier scan · delivered. A step's time is when the LAST live parcel reached it; null while
 *                       any live parcel has not (or nobody stored it). Never a guessed time.
 *   isCarrierScan(e)    a tracking event the carrier sent (not Nexus's own "label announced", not a manual entry)
 *   orderBlockers(...)  every reason the order cannot move on, most urgent first, each with its tab
 *   nextAction(...)     the ONE next step: the first blocker's fix, else the next step of the flow
 *
 * Honest: unknown = null. A stock state is only known for an order on the Ship queue (no live shipment, or a parcel on
 * hold); every other order gets `stockState: null`, never "READY".
 */

/** The EU customs union: inside it a parcel needs no customs declaration (the customs preflight's own set). */
export const EU_CUSTOMS_UNION: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU',
  'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
])

/** A shipped parcel with no carrier scan for this long is flagged ("No carrier scan for 3 days"). */
export const NO_SCAN_AFTER_HOURS = 48
/** A parcel whose last carrier scan is older than this, and not delivered, is flagged too. */
export const STALE_SCAN_AFTER_HOURS = 120
/** A tracking upload still not sent this long after the parcel left is flagged. */
export const UPLOAD_WAIT_AFTER_HOURS = 24

const HOUR = 3_600_000
const PRE_LABEL = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']
const GONE = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED']
/** Tracking event codes that are not a carrier scan: Nexus's own "label announced" and a cancel. */
export const NOT_A_SCAN_CODES: readonly string[] = ['ANNOUNCED', 'CANCELLED']
/** The tracking event source of a person's own entry (not the carrier). */
export const MANUAL_EVENT_SOURCE = 'MANUAL'
const NOT_A_SCAN = new Set(NOT_A_SCAN_CODES)

export type WindowStockState = 'READY' | 'SHORT'
export interface WindowShortLine { sku: string; productId: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }
export type WindowTab = 'overview' | 'parcels' | 'customs' | 'activity'
export type UploadState = 'PENDING' | 'IN_FLIGHT' | 'FAILED' | 'DEAD_LETTER' | 'SUCCESS' | 'MISSING'

export type BlockerKind =
  | 'cancelled'
  | 'cancel_open'
  | 'buyer_blocked'
  | 'waits'
  | 'void_unconfirmed'
  | 'hold'
  | 'snoozed'
  | 'stock'
  | 'address'
  | 'customs'
  | 'upload_failed'
  | 'no_scan'
  | 'upload_waiting'

export interface OrderBlocker {
  kind: BlockerKind
  /** One plain sentence for the hero ("On hold: Orders over €500"). */
  words: string
  /** The tab that holds the detail (its ⚠ badge). */
  tab: WindowTab
  shipmentId: string | null
  /** Since when, ISO; null when not known. */
  since: string | null
}

export type NextActionKind =
  | 'check_void'
  | 'settle_cancel'
  | 'end_wait'
  | 'release'
  | 'wake'
  | 'ship_what_we_have'
  | 'create_anyway'
  | 'edit_address'
  | 'open_product'
  | 'retry_upload'
  | 'check_carrier'
  | 'create'
  | 'buy_label'
  | 'enter_tracking'
  | 'mark_shipped'
  | 'mark_delivered'

export interface NextAction {
  kind: NextActionKind
  label: string
  /** The parcels the action is for (empty for an order-level action). */
  shipmentIds: string[]
  /** open_product only. */
  productId: string | null
}

export interface OrderSteps {
  orderedAt: string | null
  paidAt: string | null
  shipmentCreatedAt: string | null
  packedAt: string | null
  labelPrintedAt: string | null
  shippedAt: string | null
  firstScanAt: string | null
  lastScanAt: string | null
  deliveredAt: string | null
}

export interface UploadInput {
  shipmentId: string
  channel: string
  marketplace: string | null
  state: UploadState
  attempts: number | null
  maxAttempts: number | null
  lastError: string | null
  /** When the wait started: the parcel's shippedAt, else the upload row's creation. */
  waitingSince: Date | null
  /** When the channel acknowledged it (SUCCESS only). */
  sentAt: Date | null
}

export interface UploadView {
  shipmentId: string
  channel: string
  marketplace: string | null
  state: UploadState
  attempts: number | null
  maxAttempts: number | null
  lastError: string | null
  waitingSince: string | null
  /** How long it has waited (ms) until now; null once sent or when the start is unknown. */
  waitedMs: number | null
  sentAt: string | null
}

export interface ParcelInput {
  id: string
  status: string
  carrierCode: string
  trackingNumber: string | null
  createdAt: Date | null
  packedAt: Date | null
  labelPrintedAt: Date | null
  shippedAt: Date | null
  deliveredAt: Date | null
  heldAt: Date | null
  heldReason: string | null
  voidUnconfirmed: boolean
  firstScanAt: Date | null
  lastScanAt: Date | null
}

export interface OrderWindowInput {
  now: Date
  order: {
    status: string
    cancelledAt: Date | null
    purchaseDate: Date | null
    paidAt: Date | null
    /** Only a delivery date the order did not guess (the API drops HEURISTIC_FBA_3D). */
    deliveredAt: Date | null
    shipSnoozedUntil: Date | null
    shipSnoozedByName: string | null
    /** The parcel waits now (the buyer was asked, or somebody holds it): no label, no "shipped" until then. `until` null = until a person releases it. */
    wait?: { until: Date | null; reason: string } | null
    /** A cancel is open at the channel: nothing goes on until the channel, or a person, has answered. */
    cancel?: { state: 'ASKED' | 'NOT_SURE'; reason: string } | null
    /** A person blocked this buyer: no new label until a person says "Ship anyway". */
    block?: { reason: string } | null
    /** The effective ship-to country (ISO-2), null when the address has none. */
    shipToCountry: string | null
  }
  /** The Ship queue's readiness; null when the order is not on the queue or it could not be read. */
  stock: { stockState: WindowStockState; shortUnits: number; shortLines: WindowShortLine[]; canShipWhatWeHave: boolean } | null
  /** Order lines whose product has no HS code (with their product); only read for a destination outside the EU. */
  linesWithoutHs: Array<{ sku: string; productId: string | null }>
  /** Parcels in creation order, cancelled ones included (they are skipped). */
  parcels: ParcelInput[]
  uploads: UploadInput[]
  /** Channel name for words ("eBay"); the API passes a display name. */
  channelName: string
}

export interface OrderWindowView {
  stockState: WindowStockState | null
  shortUnits: number | null
  shortLines: WindowShortLine[] | null
  steps: OrderSteps
  hold: { shipmentId: string; reason: string | null; heldAt: string | null } | null
  snooze: { until: string; byName: string | null } | null
  /** `until` null = no end time: it waits until a person releases it. */
  wait: { until: string | null; reason: string; byName: string | null } | null
  cancel: { state: 'ASKED' | 'NOT_SURE'; reason: string } | null
  block: { reason: string } | null
  uploads: UploadView[]
  /** Outside the EU only: does every line have an HS code? null inside the EU or without a country. */
  customsReady: boolean | null
  blockers: OrderBlocker[]
  nextAction: NextAction | null
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const live = (parcels: readonly ParcelInput[]) => parcels.filter((p) => p.status !== 'CANCELLED')
const isManual = (p: Pick<ParcelInput, 'carrierCode'>) => p.carrierCode === 'MANUAL'
const gone = (p: ParcelInput) => GONE.includes(p.status)

/** True for an event the carrier sent: not Nexus's own "label announced", not a cancel, not typed in by a person. */
export function isCarrierScan(e: { code: string; source: string }): boolean {
  return !NOT_A_SCAN.has(String(e.code).toUpperCase()) && String(e.source).toUpperCase() !== MANUAL_EVENT_SOURCE
}

/** "under an hour" · "5 h" · "3 days". */
export function waitWords(ms: number): string {
  const h = Math.floor(ms / HOUR)
  if (h < 1) return 'under an hour'
  if (h < 48) return `${h} h`
  const d = Math.floor(h / 24)
  return `${d} days`
}

/** When the last live parcel reached a step; null while any live parcel has not. */
function lastOf(parcels: readonly ParcelInput[], pick: (p: ParcelInput) => Date | null): string | null {
  if (!parcels.length) return null
  let max: Date | null = null
  for (const p of parcels) {
    const t = pick(p)
    if (!t) return null
    if (!max || t > max) max = t
  }
  return iso(max)
}

export function orderSteps(input: Pick<OrderWindowInput, 'order' | 'parcels'>): OrderSteps {
  const parcels = live(input.parcels)
  // The first scan is the earliest of any parcel (the order reached the carrier); the last scan the latest of any.
  let first: Date | null = null
  let last: Date | null = null
  for (const p of parcels) {
    if (p.firstScanAt && (!first || p.firstScanAt < first)) first = p.firstScanAt
    if (p.lastScanAt && (!last || p.lastScanAt > last)) last = p.lastScanAt
  }
  return {
    orderedAt: iso(input.order.purchaseDate),
    paidAt: iso(input.order.paidAt),
    shipmentCreatedAt: lastOf(parcels, (p) => p.createdAt),
    packedAt: lastOf(parcels, (p) => p.packedAt),
    labelPrintedAt: lastOf(parcels, (p) => p.labelPrintedAt),
    shippedAt: lastOf(parcels, (p) => p.shippedAt),
    firstScanAt: iso(first),
    lastScanAt: iso(last),
    deliveredAt: lastOf(parcels, (p) => p.deliveredAt) ?? iso(input.order.deliveredAt),
  }
}

function stockWords(lines: readonly WindowShortLine[]): string {
  const parts = lines.map((l) => (l.reason === 'UNLINKED' ? `${l.sku} has no product linked` : `${Math.max(0, l.need - l.have)} of ${l.need} ${l.sku} short`))
  return `Can't ship: ${parts.join(' · ')}`
}

function uploadView(u: UploadInput, now: Date): UploadView {
  const waiting = u.state !== 'SUCCESS' && u.waitingSince ? Math.max(0, now.getTime() - u.waitingSince.getTime()) : null
  return {
    shipmentId: u.shipmentId,
    channel: u.channel,
    marketplace: u.marketplace,
    state: u.state,
    attempts: u.attempts,
    maxAttempts: u.maxAttempts,
    lastError: u.lastError,
    waitingSince: iso(u.waitingSince),
    waitedMs: waiting,
    sentAt: iso(u.sentAt),
  }
}

/** Every reason the order cannot move on, most urgent first. */
export function orderBlockers(input: OrderWindowInput): OrderBlocker[] {
  const { now, order, stock, channelName } = input
  const parcels = live(input.parcels)
  const out: OrderBlocker[] = []
  const add = (kind: BlockerKind, words: string, tab: WindowTab, shipmentId: string | null = null, since: Date | null = null) =>
    out.push({ kind, words, tab, shipmentId, since: iso(since) })
  // "Parcel 2: on hold: …" with several parcels, "On hold: …" with one.
  const lead = (p: ParcelInput, text: string) => (parcels.length > 1 ? `Parcel ${parcels.indexOf(p) + 1}: ${text}` : text[0].toUpperCase() + text.slice(1))

  if (order.cancelledAt || order.status === 'CANCELLED') {
    add('cancelled', 'The order is cancelled', 'overview', null, order.cancelledAt)
    return out
  }
  if (order.cancel) add('cancel_open', order.cancel.reason, 'overview')
  // A printed label goes: the block stops the parcels that have none yet.
  if (order.block && (parcels.length === 0 || parcels.some((p) => !gone(p) && p.status !== 'LABEL_PRINTED'))) add('buyer_blocked', order.block.reason, 'overview')
  // The parcel of the whole order stands still, whatever its state is. Once every parcel left there is nothing to stop.
  if (order.wait && (parcels.length === 0 || parcels.some((p) => !gone(p)))) add('waits', order.wait.reason, 'overview')
  for (const p of parcels) {
    if (p.voidUnconfirmed) add('void_unconfirmed', lead(p, 'the label void has no known outcome; check it before shipping'), 'parcels', p.id)
  }
  for (const p of parcels) {
    if (p.status === 'ON_HOLD') add('hold', lead(p, `on hold: ${p.heldReason?.trim() || 'no reason stored'}`), 'parcels', p.id, p.heldAt)
  }
  const snoozed = !order.wait && order.shipSnoozedUntil && order.shipSnoozedUntil > now && parcels.length === 0
  // The window words the date from `snooze.until` (its own time zone); the sentence names who.
  if (snoozed) add('snoozed', `Snoozed${order.shipSnoozedByName ? ` by ${order.shipSnoozedByName}` : ''}`, 'overview')
  if (stock?.stockState === 'SHORT') add('stock', stockWords(stock.shortLines), 'overview')

  const toShip = parcels.length === 0 || parcels.some((p) => !gone(p))
  if (toShip && !order.shipToCountry) add('address', 'The ship-to address has no country', 'overview')
  if (toShip && order.shipToCountry && !EU_CUSTOMS_UNION.has(order.shipToCountry) && input.linesWithoutHs.length) {
    const where = `${order.shipToCountry}, outside the EU`
    const what = input.linesWithoutHs.length === 1 ? `${input.linesWithoutHs[0].sku} has no HS code` : `${input.linesWithoutHs.length} lines have no HS code`
    add('customs', `${what} (${where})`, 'customs')
  }

  for (const u of input.uploads) {
    const name = u.marketplace ? `${channelName} ${u.marketplace}` : channelName
    if (u.state === 'DEAD_LETTER') add('upload_failed', `Upload to ${name} gave up after ${u.attempts ?? '?'} tries${u.lastError ? `: ${u.lastError}` : ''}`, 'activity', u.shipmentId, u.waitingSince)
    else if (u.state === 'FAILED') add('upload_failed', `Upload to ${name} failed${u.lastError ? `: ${u.lastError}` : ''}; it is tried again`, 'activity', u.shipmentId, u.waitingSince)
  }
  for (const p of parcels) {
    if (!gone(p) || p.status === 'DELIVERED' || p.deliveredAt) continue
    if (!p.lastScanAt) {
      if (p.shippedAt && now.getTime() - p.shippedAt.getTime() >= NO_SCAN_AFTER_HOURS * HOUR) {
        add('no_scan', lead(p, `no carrier scan in ${waitWords(now.getTime() - p.shippedAt.getTime())} since it shipped`), 'parcels', p.id, p.shippedAt)
      }
    } else if (now.getTime() - p.lastScanAt.getTime() >= STALE_SCAN_AFTER_HOURS * HOUR) {
      add('no_scan', lead(p, `no carrier scan for ${waitWords(now.getTime() - p.lastScanAt.getTime())}`), 'parcels', p.id, p.lastScanAt)
    }
  }
  for (const u of input.uploads) {
    if (u.state !== 'PENDING' && u.state !== 'IN_FLIGHT' && u.state !== 'MISSING') continue
    if (!u.waitingSince || now.getTime() - u.waitingSince.getTime() < UPLOAD_WAIT_AFTER_HOURS * HOUR) continue
    const name = u.marketplace ? `${channelName} ${u.marketplace}` : channelName
    const words = u.state === 'MISSING'
      ? `Tracking never queued for ${name} (${waitWords(now.getTime() - u.waitingSince.getTime())} since it shipped)`
      : `Upload to ${name} pending for ${waitWords(now.getTime() - u.waitingSince.getTime())}`
    add('upload_waiting', words, 'activity', u.shipmentId, u.waitingSince)
  }
  return out
}

export interface ParcelStep { kind: 'buy_label' | 'enter_tracking' | 'mark_shipped'; ids: string[] }
/**
 * What parcels that nothing stops need next: a label, else the number of a carrier we pay ourselves (carrier "MANUAL": there is no label to
 * buy), else they can leave. One rule for the window of the order and for its row in a list: the row said "Print label" where the window
 * said "Enter tracking".
 */
export function parcelStep(list: ReadonlyArray<Pick<ParcelInput, 'id' | 'status' | 'carrierCode' | 'trackingNumber'>>): ParcelStep | null {
  const parcels = list.filter((p) => p.status !== 'CANCELLED')
  const label = parcels.find((p) => !isManual(p) && PRE_LABEL.includes(p.status))
  if (label) return { kind: 'buy_label', ids: [label.id] }
  const track = parcels.find((p) => isManual(p) && !p.trackingNumber && p.status !== 'ON_HOLD')
  if (track) return { kind: 'enter_tracking', ids: [track.id] }
  const ship = parcels.filter((p) => p.status === 'LABEL_PRINTED' || (isManual(p) && !!p.trackingNumber && PRE_LABEL.includes(p.status)))
  return ship.length ? { kind: 'mark_shipped', ids: ship.map((p) => p.id) } : null
}
const STEP_WORDS: Record<ParcelStep['kind'], string> = { buy_label: 'Buy label', enter_tracking: 'Enter tracking', mark_shipped: 'Mark shipped' }

/** The ONE next step: the first blocker that has a fix, else the next step of the flow (board O07 `pri`). */
export function nextAction(input: OrderWindowInput, blockers: readonly OrderBlocker[]): NextAction | null {
  const act = (kind: NextActionKind, label: string, shipmentIds: string[] = [], productId: string | null = null): NextAction => ({ kind, label, shipmentIds, productId })
  const parcels = live(input.parcels)
  for (const b of blockers) {
    switch (b.kind) {
      case 'cancelled':
        return null
      case 'cancel_open':
        // Asked: Nexus reads the answer by itself, there is nothing to press. Not sure: a person says what the channel shows.
        return input.order.cancel?.state === 'NOT_SURE' ? act('settle_cancel', `Look on ${input.channelName}`) : null
      case 'buyer_blocked':
        return act('end_wait', 'Ship anyway')
      case 'waits':
        return act('end_wait', 'Release')
      case 'void_unconfirmed':
        return act('check_void', 'Check the void', [b.shipmentId!])
      case 'hold':
        return act('release', input.stock?.stockState === 'SHORT' ? 'Release anyway…' : 'Release', [b.shipmentId!])
      case 'snoozed':
        return act('wake', 'Wake')
      case 'stock':
        return input.stock?.canShipWhatWeHave ? act('ship_what_we_have', 'Ship what we have') : act('create_anyway', 'Create anyway…')
      case 'address':
        return act('edit_address', 'Edit address')
      case 'customs':
        return act('open_product', 'Open product', [], input.linesWithoutHs.find((l) => l.productId)?.productId ?? null)
      case 'upload_failed':
        return act('retry_upload', 'Send again', [b.shipmentId!])
      case 'no_scan':
        return act('check_carrier', 'Check with carrier', [b.shipmentId!])
      case 'upload_waiting':
        break // a wait, not a step: the flow's next step stands
    }
  }
  if (!parcels.length) return act('create', 'Create shipment')
  const step = parcelStep(parcels)
  if (step) return act(step.kind, STEP_WORDS[step.kind], step.ids)
  if (parcels.every(gone) && !input.order.deliveredAt && parcels.some((p) => p.status !== 'DELIVERED')) return act('mark_delivered', 'Mark delivered')
  return null
}

export function orderWindow(input: OrderWindowInput): OrderWindowView {
  const parcels = live(input.parcels)
  const held = parcels.filter((p) => p.status === 'ON_HOLD').sort((a, b) => (b.heldAt?.getTime() ?? 0) - (a.heldAt?.getTime() ?? 0))[0]
  const wait = input.order.wait ?? null
  const snoozed = !wait && input.order.shipSnoozedUntil && input.order.shipSnoozedUntil > input.now
  const outsideEu = input.order.shipToCountry ? !EU_CUSTOMS_UNION.has(input.order.shipToCountry) : null
  const blockers = orderBlockers(input)
  return {
    stockState: input.stock?.stockState ?? null,
    shortUnits: input.stock ? input.stock.shortUnits : null,
    shortLines: input.stock ? input.stock.shortLines : null,
    steps: orderSteps(input),
    hold: held ? { shipmentId: held.id, reason: held.heldReason, heldAt: iso(held.heldAt) } : null,
    snooze: snoozed ? { until: input.order.shipSnoozedUntil!.toISOString(), byName: input.order.shipSnoozedByName } : null,
    wait: wait ? { until: wait.until?.toISOString() ?? null, reason: wait.reason, byName: input.order.shipSnoozedByName } : null,
    cancel: input.order.cancel ?? null,
    block: input.order.block ?? null,
    uploads: input.uploads.map((u) => uploadView(u, input.now)),
    customsReady: outsideEu ? input.linesWithoutHs.length === 0 : null,
    blockers,
    nextAction: nextAction(input, blockers),
  }
}
