/**
 * Outbound R1 — FBA removal orders: the words, the limits, the flat file sent to Amazon and the parsers of Amazon's two
 * removal reports. Pure: nothing here touches a database or calls Amazon (sending is R2, the report sync R3).
 * Plan: docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §A.
 *
 * A removal asks Amazon to send FBA units back to one of our warehouses (RETURN) or to dispose of them (DISPOSE).
 * Nexus NEVER writes FBA stock for a removal: the FBA number moves only through the inventory sweep, and units that
 * arrive at our warehouse become stock only through Inbound's receive.
 *
 * Amazon facts (P4 §0.1): create = feed POST_FLAT_FILE_FBA_CREATE_REMOVAL (one row per SKU, order fields repeated);
 * status = report GET_FBA_FULFILLMENT_REMOVAL_ORDER_DETAIL_DATA; parcels = GET_FBA_FULFILLMENT_REMOVAL_SHIPMENT_DETAIL_DATA.
 * NOT verified yet (open item O1, closed in R2 from the Seller Central template): the exact RemovalDisposition strings,
 * the template's header rows and the longest MerchantRemovalOrderID. They live in the constants below, one place each.
 */

export const FBA_REMOVAL_FEED_TYPE = 'POST_FLAT_FILE_FBA_CREATE_REMOVAL'
export const FBA_REMOVAL_ORDER_REPORT = 'GET_FBA_FULFILLMENT_REMOVAL_ORDER_DETAIL_DATA'
export const FBA_REMOVAL_SHIPMENT_REPORT = 'GET_FBA_FULFILLMENT_REMOVAL_SHIPMENT_DETAIL_DATA'

/** Most SKUs one removal may carry. */
export const FBA_REMOVAL_MAX_LINES = 200
/** Longest MerchantRemovalOrderID we send (O1: Amazon's own limit is not documented; ours stays well under it). */
export const FBA_REMOVAL_ORDER_ID_MAX = 40
/** Amazon builds a near-real-time removal report at most once per 30 minutes: the sync never runs faster. */
export const FBA_REMOVAL_SYNC_MINUTES = 30

// ── words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const FBA_REMOVAL_STATUSES = [
  'DRAFT', 'SENDING', 'SENT', 'REJECTED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'FAILED',
] as const
export type FbaRemovalStatus = (typeof FBA_REMOVAL_STATUSES)[number]

/** Amazon still has work to do on these: the sync reads them. */
export const OPEN_FBA_REMOVAL_STATUSES = ['SENT', 'PENDING', 'IN_PROGRESS'] as const satisfies readonly FbaRemovalStatus[]
/** Only these may be edited or soft-deleted. */
export const EDITABLE_FBA_REMOVAL_STATUSES = ['DRAFT', 'REJECTED'] as const satisfies readonly FbaRemovalStatus[]

export const FBA_REMOVAL_STATUS_WORDS: Readonly<Record<FbaRemovalStatus, string>> = {
  DRAFT: 'Draft',
  SENDING: 'Sending to Amazon',
  SENT: 'Sent',
  REJECTED: 'Rejected by Amazon',
  PENDING: 'Pending at Amazon',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
}

export const FBA_REMOVAL_SOURCES = ['NEXUS', 'SELLER_CENTRAL'] as const
export type FbaRemovalSource = (typeof FBA_REMOVAL_SOURCES)[number]

export const FBA_REMOVAL_SOURCE_WORDS: Readonly<Record<FbaRemovalSource, string>> = {
  NEXUS: 'Made in Nexus',
  SELLER_CENTRAL: 'Made in Seller Central',
}

export const FBA_REMOVAL_DISPOSITIONS = ['RETURN', 'DISPOSE'] as const
export type FbaRemovalDisposition = (typeof FBA_REMOVAL_DISPOSITIONS)[number]

export const FBA_REMOVAL_DISPOSITION_WORDS: Readonly<Record<FbaRemovalDisposition, string>> = {
  RETURN: 'Return to our warehouse',
  DISPOSE: 'Dispose at Amazon',
}

/** The RemovalDisposition value sent in the flat file (O1: pinned against the Seller Central template in R2). */
export const AMAZON_REMOVAL_DISPOSITION: Readonly<Record<FbaRemovalDisposition, string>> = {
  RETURN: 'Return',
  DISPOSE: 'Disposal',
}

export const FBA_REMOVAL_FEE_SENTENCE =
  'Amazon charges a removal fee per unit; Nexus shows it once Amazon has processed the order.'

export function isFbaRemovalStatus(value: unknown): value is FbaRemovalStatus {
  return typeof value === 'string' && (FBA_REMOVAL_STATUSES as readonly string[]).includes(value)
}
export function isFbaRemovalSource(value: unknown): value is FbaRemovalSource {
  return typeof value === 'string' && (FBA_REMOVAL_SOURCES as readonly string[]).includes(value)
}
export function isFbaRemovalDisposition(value: unknown): value is FbaRemovalDisposition {
  return typeof value === 'string' && (FBA_REMOVAL_DISPOSITIONS as readonly string[]).includes(value)
}
export function isOpenFbaRemoval(status: string | null | undefined): boolean {
  return !!status && (OPEN_FBA_REMOVAL_STATUSES as readonly string[]).includes(status)
}
export function isEditableFbaRemoval(status: string | null | undefined): boolean {
  return !!status && (EDITABLE_FBA_REMOVAL_STATUSES as readonly string[]).includes(status)
}

/**
 * Amazon's order-status → our word. Unknown values give null: the caller keeps the raw value in `amazonStatus` and
 * leaves `status` as it was.
 */
export function fbaRemovalStatusFromAmazon(raw: string | null | undefined): FbaRemovalStatus | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  if (s === 'pending' || s === 'planning') return 'PENDING'
  if (s === 'processing' || s === 'in progress') return 'IN_PROGRESS'
  if (s === 'completed' || s === 'complete') return 'COMPLETED'
  if (s === 'cancelled' || s === 'canceled') return 'CANCELLED'
  return null
}

/** Amazon's order-type ("Return", "Disposal") → ours; anything else (e.g. Liquidation) → null (out of scope). */
export function fbaRemovalDispositionFromAmazon(raw: string | null | undefined): FbaRemovalDisposition | null {
  const s = (raw ?? '').trim().toLowerCase()
  if (s === 'return') return 'RETURN'
  if (s === 'disposal' || s === 'dispose') return 'DISPOSE'
  return null
}

/** Our MerchantRemovalOrderID for a removal row: `NX-` + the last 8 letters/digits of its id, upper case. */
export function merchantRemovalOrderId(removalRowId: string): string {
  const tail = removalRowId.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase()
  if (!tail) throw new Error('merchantRemovalOrderId: the removal id has no letters or digits')
  return `NX-${tail}`
}

// ── the draft: rules and the flat file ───────────────────────────────────────────────────────────────────────────────

export interface FbaRemovalShipTo {
  name: string
  line1: string
  line2?: string | null
  line3?: string | null
  city: string
  stateOrRegion?: string | null
  postalCode: string
  /** ISO 3166-1 alpha-2, e.g. IT. */
  countryCode: string
  phone?: string | null
}

export interface FbaRemovalDraftLine {
  sku: string
  sellableQty: number
  unsellableQty: number
}

export interface FbaRemovalDraft {
  merchantOrderId: string
  disposition: FbaRemovalDisposition
  /** Required for RETURN; ignored for DISPOSE. */
  shipTo?: FbaRemovalShipTo | null
  lines: readonly FbaRemovalDraftLine[]
  /** ShippingNotes (optional, one line). */
  notes?: string | null
}

/** What may still be removed per SKU: FBA units by condition minus the units already on open Nexus removals. */
export interface FbaRemovalAvailable {
  sellable: number
  unsellable: number
}

export interface FbaRemovalProblem {
  /** null = the whole removal. */
  sku: string | null
  message: string
}

function isCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0
}

/** Lines with at least one unit (a line with 0 and 0 is dropped, not refused). */
export function removalLinesToSend(lines: readonly FbaRemovalDraftLine[]): FbaRemovalDraftLine[] {
  return lines.filter((l) => isCount(l.sellableQty) && isCount(l.unsellableQty) && l.sellableQty + l.unsellableQty > 0)
}

/**
 * Every reason this draft cannot be sent, one sentence each. [] = it can be sent. `available` (optional) checks the
 * quantities against what Amazon holds per SKU.
 */
export function validateFbaRemovalDraft(
  draft: FbaRemovalDraft,
  available?: ReadonlyMap<string, FbaRemovalAvailable>,
): FbaRemovalProblem[] {
  const problems: FbaRemovalProblem[] = []
  const id = draft.merchantOrderId ?? ''
  if (!id.trim()) problems.push({ sku: null, message: 'The removal has no order id.' })
  else if (id.length > FBA_REMOVAL_ORDER_ID_MAX || !/^[A-Za-z0-9_-]+$/.test(id)) {
    problems.push({ sku: null, message: `The order id may use letters, digits, - and _ only, at most ${FBA_REMOVAL_ORDER_ID_MAX}.` })
  }
  if (!isFbaRemovalDisposition(draft.disposition)) {
    problems.push({ sku: null, message: 'Choose Return to our warehouse or Dispose at Amazon.' })
  }
  if (draft.disposition === 'RETURN') {
    const a = draft.shipTo
    const missing = !a ? ['the address'] : ([
      ['name', a.name], ['street', a.line1], ['city', a.city], ['postcode', a.postalCode], ['country', a.countryCode],
    ] as const).filter(([, v]) => !v || !String(v).trim()).map(([k]) => k)
    if (missing.length) problems.push({ sku: null, message: `The return warehouse address is missing: ${missing.join(', ')}.` })
    else if (!/^[A-Z]{2}$/.test(a!.countryCode.trim().toUpperCase())) {
      problems.push({ sku: null, message: 'The return warehouse country must be a two-letter code, e.g. IT.' })
    }
  }

  const seen = new Set<string>()
  for (const line of draft.lines) {
    const sku = (line.sku ?? '').trim()
    if (!sku) { problems.push({ sku: null, message: 'A line has no SKU.' }); continue }
    if (seen.has(sku)) { problems.push({ sku, message: 'This SKU is on the removal twice: one line per SKU.' }); continue }
    seen.add(sku)
    if (!isCount(line.sellableQty) || !isCount(line.unsellableQty)) {
      problems.push({ sku, message: 'Quantities must be whole numbers, 0 or more.' })
      continue
    }
    const have = available?.get(sku)
    if (available && line.sellableQty + line.unsellableQty > 0) {
      if (!have) problems.push({ sku, message: 'Amazon holds no units of this SKU in this marketplace.' })
      else {
        if (line.sellableQty > have.sellable) problems.push({ sku, message: `Only ${have.sellable} sellable units can be removed.` })
        if (line.unsellableQty > have.unsellable) problems.push({ sku, message: `Only ${have.unsellable} unsellable units can be removed.` })
      }
    }
  }
  const toSend = removalLinesToSend(draft.lines)
  if (toSend.length === 0) problems.push({ sku: null, message: 'Add at least one SKU with a quantity.' })
  if (toSend.length > FBA_REMOVAL_MAX_LINES) {
    problems.push({ sku: null, message: `A removal may carry at most ${FBA_REMOVAL_MAX_LINES} SKUs; split it.` })
  }
  return problems
}

/** The flat file's columns, in order (P4 §0.1, Amazon's FBA feed attributes). */
export const FBA_REMOVAL_FLAT_FILE_COLUMNS = [
  'AddressName',
  'AddressFieldOne',
  'AddressFieldTwo',
  'AddressFieldThree',
  'AddressCity',
  'AddressStateOrRegion',
  'AddressPostalCode',
  'AddressCountryCode',
  'ContactPhoneNumber',
  'ShippingNotes',
  'MerchantRemovalOrderID',
  'MerchantSKU',
  'SellableQuantity',
  'UnsellableQuantity',
  'RemovalDisposition',
] as const

/** A cell may not break the file: tabs and line breaks become one space, the ends are trimmed. */
function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value).replace(/[\t\r\n]+/g, ' ').trim()
}

export interface FbaRemovalFlatFile {
  header: string[]
  rows: string[][]
  /** header + rows, tab separated, CRLF line ends, ending in CRLF. */
  tsv: string
}

/**
 * The flat file for one removal: one row per SKU with at least one unit, the order fields repeated on every row. For
 * DISPOSE the address cells stay empty. Throws when the draft has a problem (call validateFbaRemovalDraft first to
 * show them as sentences).
 */
export function buildFbaRemovalFlatFile(draft: FbaRemovalDraft): FbaRemovalFlatFile {
  const problems = validateFbaRemovalDraft(draft)
  if (problems.length) throw new Error(`buildFbaRemovalFlatFile: ${problems.map((p) => (p.sku ? `${p.sku}: ` : '') + p.message).join(' ')}`)
  const a = draft.disposition === 'RETURN' ? draft.shipTo! : null
  const order = [
    a?.name, a?.line1, a?.line2, a?.line3, a?.city, a?.stateOrRegion, a?.postalCode, a?.countryCode.trim().toUpperCase(),
    a?.phone, draft.notes, draft.merchantOrderId,
  ].map(cell)
  const disposition = AMAZON_REMOVAL_DISPOSITION[draft.disposition]
  const rows = removalLinesToSend(draft.lines).map((l) => [
    ...order, cell(l.sku), String(l.sellableQty), String(l.unsellableQty), disposition,
  ])
  const header = [...FBA_REMOVAL_FLAT_FILE_COLUMNS]
  const tsv = [header, ...rows].map((r) => r.join('\t')).join('\r\n') + '\r\n'
  return { header, rows, tsv }
}

// ── Amazon's reports ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A tab-separated report (already decoded to text) → one record per row keyed by the lower-case header. */
export function parseAmazonTsv(text: string): Array<Record<string, string>> {
  const body = (text ?? '').replace(/^﻿/, '')
  const lines = body.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length === 0) return []
  const headers = lines[0]!.split('\t').map((h) => h.trim().toLowerCase())
  return lines.slice(1).map((line) => {
    const cols = line.split('\t')
    const row: Record<string, string> = {}
    headers.forEach((h, i) => { row[h] = (cols[i] ?? '').trim() })
    return row
  })
}

function int(value: string | undefined): number {
  const n = Number.parseInt((value ?? '').replace(/[^\d-]/g, ''), 10)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** "1.23", "1,23" or "" → cents (null when blank or not a number). */
export function amazonMoneyToCents(value: string | undefined): number | null {
  const s = (value ?? '').trim()
  if (!s) return null
  const n = Number(s.replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

/** An Amazon date (ISO with or without offset, or YYYY-MM-DD) → ISO string; blank or unreadable → null. */
export function amazonDateToIso(value: string | undefined): string | null {
  const s = (value ?? '').trim()
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function isUnsellable(disposition: string | undefined): boolean {
  return (disposition ?? '').trim().toLowerCase().startsWith('unsellable')
}

export interface FbaRemovalOrderReportRow {
  requestDate: string | null
  orderId: string
  orderSource: string
  orderType: string
  disposition: FbaRemovalDisposition | null
  orderStatus: string
  status: FbaRemovalStatus | null
  lastUpdatedDate: string | null
  sku: string
  fnsku: string | null
  /** The unit condition of this row (Amazon's `disposition` column: Sellable / Unsellable). */
  unsellable: boolean
  requestedQty: number
  cancelledQty: number
  disposedQty: number
  shippedQty: number
  inProcessQty: number
  feeCents: number | null
  currency: string | null
}

/** GET_FBA_FULFILLMENT_REMOVAL_ORDER_DETAIL_DATA → rows; rows without an order-id or sku are skipped. */
export function parseFbaRemovalOrderReport(text: string): FbaRemovalOrderReportRow[] {
  return parseAmazonTsv(text).flatMap((r) => {
    const orderId = r['order-id'] ?? ''
    const sku = r['sku'] ?? ''
    if (!orderId || !sku) return []
    return [{
      requestDate: amazonDateToIso(r['request-date']),
      orderId,
      orderSource: r['order-source'] ?? '',
      orderType: r['order-type'] ?? '',
      disposition: fbaRemovalDispositionFromAmazon(r['order-type']),
      orderStatus: r['order-status'] ?? '',
      status: fbaRemovalStatusFromAmazon(r['order-status']),
      lastUpdatedDate: amazonDateToIso(r['last-updated-date']),
      sku,
      fnsku: r['fnsku'] || null,
      unsellable: isUnsellable(r['disposition']),
      requestedQty: int(r['requested-quantity']),
      cancelledQty: int(r['cancelled-quantity']),
      disposedQty: int(r['disposed-quantity']),
      shippedQty: int(r['shipped-quantity']),
      inProcessQty: int(r['in-process-quantity']),
      feeCents: amazonMoneyToCents(r['removal-fee']),
      currency: r['currency'] || null,
    }]
  })
}

export interface FbaRemovalOrderLineSummary {
  sku: string
  fnsku: string | null
  sellableQty: number
  unsellableQty: number
  requestedQty: number
  cancelledQty: number
  disposedQty: number
  shippedQty: number
  inProcessQty: number
  feeCents: number | null
}

export interface FbaRemovalOrderSummary {
  orderId: string
  requestDate: string | null
  disposition: FbaRemovalDisposition | null
  orderStatus: string
  status: FbaRemovalStatus | null
  lastUpdatedDate: string | null
  feeCents: number | null
  currency: string | null
  lines: FbaRemovalOrderLineSummary[]
}

function sumFee(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0)
}

/**
 * Order-detail rows → one summary per order, one line per SKU: the sellable and unsellable rows of a SKU are summed
 * (their requested units become sellableQty / unsellableQty). Order fields come from the most recently updated row.
 */
export function groupFbaRemovalOrderRows(rows: readonly FbaRemovalOrderReportRow[]): FbaRemovalOrderSummary[] {
  const orders = new Map<string, FbaRemovalOrderSummary & { lineMap: Map<string, FbaRemovalOrderLineSummary> }>()
  for (const r of rows) {
    let o = orders.get(r.orderId)
    if (!o) {
      o = { orderId: r.orderId, requestDate: r.requestDate, disposition: r.disposition, orderStatus: r.orderStatus, status: r.status,
        lastUpdatedDate: r.lastUpdatedDate, feeCents: null, currency: r.currency, lines: [], lineMap: new Map() }
      orders.set(r.orderId, o)
    } else if ((r.lastUpdatedDate ?? '') > (o.lastUpdatedDate ?? '')) {
      o.orderStatus = r.orderStatus
      o.status = r.status
      o.lastUpdatedDate = r.lastUpdatedDate
    }
    o.currency ??= r.currency
    o.feeCents = sumFee(o.feeCents, r.feeCents)
    let l = o.lineMap.get(r.sku)
    if (!l) {
      l = { sku: r.sku, fnsku: r.fnsku, sellableQty: 0, unsellableQty: 0, requestedQty: 0, cancelledQty: 0, disposedQty: 0,
        shippedQty: 0, inProcessQty: 0, feeCents: null }
      o.lineMap.set(r.sku, l)
      o.lines.push(l)
    }
    l.fnsku ??= r.fnsku
    if (r.unsellable) l.unsellableQty += r.requestedQty
    else l.sellableQty += r.requestedQty
    l.requestedQty += r.requestedQty
    l.cancelledQty += r.cancelledQty
    l.disposedQty += r.disposedQty
    l.shippedQty += r.shippedQty
    l.inProcessQty += r.inProcessQty
    l.feeCents = sumFee(l.feeCents, r.feeCents)
  }
  return [...orders.values()].map(({ lineMap: _lineMap, ...o }) => o)
}

export interface FbaRemovalShipmentReportRow {
  requestDate: string | null
  orderId: string
  shipmentDate: string | null
  sku: string
  fnsku: string | null
  unsellable: boolean
  shippedQty: number
  carrier: string | null
  trackingNumber: string | null
  removalOrderType: string
}

/** GET_FBA_FULFILLMENT_REMOVAL_SHIPMENT_DETAIL_DATA → rows; rows without an order-id or sku are skipped. */
export function parseFbaRemovalShipmentReport(text: string): FbaRemovalShipmentReportRow[] {
  return parseAmazonTsv(text).flatMap((r) => {
    const orderId = r['order-id'] ?? ''
    const sku = r['sku'] ?? ''
    if (!orderId || !sku) return []
    return [{
      requestDate: amazonDateToIso(r['request-date']),
      orderId,
      shipmentDate: amazonDateToIso(r['shipment-date']),
      sku,
      fnsku: r['fnsku'] || null,
      unsellable: isUnsellable(r['disposition']),
      shippedQty: int(r['shipped-quantity']),
      carrier: r['carrier'] || null,
      trackingNumber: r['tracking-number'] || null,
      removalOrderType: r['removal-order-type'] ?? '',
    }]
  })
}

/** FNV-1a, 32 bit, as 8 hex digits. */
function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/**
 * The key of one removal parcel (the report has no shipment id): order-id + carrier + tracking + shipment day, case
 * and spaces ignored. Same parcel → same key on every sync. 16 hex digits.
 */
export function removalShipmentKey(parts: {
  orderId: string
  carrier: string | null
  trackingNumber: string | null
  shipmentDate: string | null
}): string {
  const norm = (s: string | null) => (s ?? '').trim().toUpperCase().replace(/\s+/g, '')
  const text = [norm(parts.orderId), norm(parts.carrier), norm(parts.trackingNumber), (parts.shipmentDate ?? '').slice(0, 10)].join('|')
  return fnv1a(text, 0x811c9dc5) + fnv1a(text, 0x050c5d1f)
}

export interface FbaRemovalShipmentLine {
  sku: string
  fnsku: string | null
  /** SELLABLE | UNSELLABLE: unsellable units arrive as unsellable (Inbound's QC). */
  condition: 'SELLABLE' | 'UNSELLABLE'
  qty: number
}

export interface FbaRemovalShipmentSummary {
  orderId: string
  key: string
  carrier: string | null
  trackingNumber: string | null
  shippedAt: string | null
  lines: FbaRemovalShipmentLine[]
}

/** Shipment-detail rows → one parcel per (order, key), lines summed per SKU and condition. */
export function groupFbaRemovalShipmentRows(rows: readonly FbaRemovalShipmentReportRow[]): FbaRemovalShipmentSummary[] {
  const parcels = new Map<string, FbaRemovalShipmentSummary>()
  for (const r of rows) {
    const key = removalShipmentKey(r)
    const id = `${r.orderId}\u0000${key}`
    let p = parcels.get(id)
    if (!p) {
      p = { orderId: r.orderId, key, carrier: r.carrier, trackingNumber: r.trackingNumber, shippedAt: r.shipmentDate, lines: [] }
      parcels.set(id, p)
    }
    const condition = r.unsellable ? 'UNSELLABLE' : 'SELLABLE'
    const line = p.lines.find((l) => l.sku === r.sku && l.condition === condition)
    if (line) { line.qty += r.shippedQty; line.fnsku ??= r.fnsku }
    else p.lines.push({ sku: r.sku, fnsku: r.fnsku, condition, qty: r.shippedQty })
  }
  return [...parcels.values()]
}
