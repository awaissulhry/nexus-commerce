import { namesOf as everyNameOf } from '../../product/style-texts/texts'
import { namedFor, type ReaderLocale } from '../../../platform/portal/product-name'
import { offerIsOver, offerStands, type OffersRead, type RequestOffer } from '../portal-ordering/offers'
import { DRAFT_REQUEST, LISTED_REQUEST, OFFERED_REQUEST } from './listed'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { ProductionShareLevel } from '@nexus/factory-domain/production-brand/levels'
import { saidPromises, type PromiseEvent, type SaidPromises } from '@nexus/factory-domain/sales/portal-orders/promise'
// B-OP-044 (order page N6, lines-derived): a shipment's orders are its lines' orders.
import { orderIdsOfShipments, shipmentsOfOrdersWhere } from '../../shipping/shipments/orders-of'
// pg-fx4: a sent draft's pieces by the od- lane's ONE rule, over its own partner reads of the lines and their people.
import { piecesOfLine } from '../portal-ordering/people'
import { readLines as readDraftLines, readPeople as readDraftPeople } from '../portal-ordering/store'

export { DRAFT_REQUEST, LISTED_REQUEST, OFFERED_REQUEST }

/**
 * The reads of customer orders in the portal (B-W2b-175). Two kinds, never mixed in one query:
 *
 *   the partner's own (the session's party scope: factory_partner_runtime, row-level security by party): orders, lines,
 *   sizes, deposit requests, portal requests, shipments, their lines, parcels, tracking events, DDTs and the files shared
 *   with the party. Every select names its columns and never one the partner role cannot read (Prisma would fail with
 *   "permission denied"): no cost, no internal note, no office person, no freight cost, no closing reason.
 *
 *   the tenant's (the office scope, read as the person, only AFTER the partner read found the order): the names of the
 *   styles and colourways, the order's audit rows (the promise moves, the days its status moved), the production counts
 *   (work orders, bundles and scans, quality releases) and the customer's PortalSettings — none of them partner-readable.
 *
 * Every reader runs one query at a time (one connection runs one query at a time).
 */

export type Reader = FactoryClient

/** A calendar day stored as @db.Date. */
export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dayOrNull = (value: Date | null): BusinessDate | null => (value ? dayOf(value) : null)

/** A day the customer may read as our promise: none while the order waits for our yes. The office may write one before; it is told with the yes. */
export const saidPromise = (status: string, day: Date | null): BusinessDate | null => (status === 'PENDING_APPROVAL' ? null : dayOrNull(day))

/** At most this many orders of a party in one portal answer (a party has far fewer). */
export const ORDERS_MAX = 1000

export const ORDER_SELECT = {
  lineLayout: true, // s2-grid (session 2 PR 1, D4): the lines grid's layout (partner-readable)
  id: true,
  companyId: true,
  partyId: true,
  number: true,
  customerRef: true,
  // B-TH-105: the customer's own running number ("Your order 12").
  customerSeq: true,
  status: true,
  orderDate: true,
  currency: true,
  language: true,
  shipTo: true,
  paymentTerms: true,
  requestedDate: true,
  promiseDate: true,
  originalPromiseDate: true,
  noWithdrawal: true,
  depositRequired: true,
  netAmount: true,
  vatAmount: true,
  grossAmount: true,
  // Null: no tax details yet (VAT is added later); the portal is told only that.
  taxMode: true,
  reapprovalNeededAt: true,
  closedAt: true,
  version: true,
  // owb- po1.5 (order workflow): the order's chosen picture and when (partner-readable; who set it is hidden from the partner role).
  pictureFileId: true,
  pictureSetAt: true,
} as const satisfies Prisma.SalesOrderSelect
export type PortalOrderRow = Prisma.SalesOrderGetPayload<{ select: typeof ORDER_SELECT }>

/** The session's company's orders of the party (row-level security keeps them the party's), by promise date. */
export const readOrders = (db: Reader, companyId: string): Promise<PortalOrderRow[]> =>
  db.salesOrder.findMany({ where: { companyId }, select: ORDER_SELECT, orderBy: [{ promiseDate: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }], take: ORDERS_MAX })

/** One order of the party in the session's company, or null (another party's is as unknown as a wrong id). */
export async function readOrder(db: Reader, companyId: string, orderId: string): Promise<PortalOrderRow | null> {
  if (!isUuid(orderId)) return null
  const row = await db.salesOrder.findUnique({ where: { id: orderId }, select: ORDER_SELECT })
  return row && row.companyId === companyId ? row : null
}

export const LINE_SELECT = {
  // s2-grid (session 2 PR 1, D8): the line's own delivery address and its address-book entry (partner-readable).
  shipTo: true,
  shipToAddressId: true,
  customerNote: true, // s2-lines-tabs: the customer's own words on the line
  materialText: true,
  sizeText: true,
  id: true,
  orderId: true,
  seq: true,
  kind: true,
  styleId: true,
  colourwayId: true,
  measurementProfileId: true,
  baseSize: true,
  description: true,
  quantity: true,
  unitPrice: true,
  priceToFollow: true, // owr-s1-ordwait: S4's A19 mark (the portal says "The factory still sets a price" to a reader who sees prices)
  netAmount: true,
  vatAmount: true,
  requestedDate: true,
  promiseDate: true,
  closedShortQuantity: true,
  closedShortAt: true,
  takenOut: true, // s2-lines-tabs (R6): taken out by a change of the order: shown on the Lines tab, in no total
} as const satisfies Prisma.SalesOrderLineSelect
export type PortalLineRow = Prisma.SalesOrderLineGetPayload<{ select: typeof LINE_SELECT }>

export interface PortalLine extends PortalLineRow {
  readonly sizes: { readonly size: string; readonly quantity: number; readonly unitPrice: Prisma.Decimal | null }[]
}

/**
 * The orders' lines in their order, each with its size rows. s2-lines-tabs (R6): without the lines a change of the order took out (they count in
 * no total, stage or board, as the line deleted before R6); `takenOut: true` reads them too (the record's Lines tab, the shipments' names).
 */
export async function readLines(db: Reader, orderIds: readonly string[], options: { readonly takenOut?: boolean } = {}): Promise<PortalLine[]> {
  if (orderIds.length === 0) return []
  const lines = await db.salesOrderLine.findMany({ where: { orderId: { in: [...orderIds] }, ...(options.takenOut ? {} : { takenOut: false }) }, select: LINE_SELECT, orderBy: [{ orderId: 'asc' }, { seq: 'asc' }] })
  if (lines.length === 0) return []
  const sizes = await db.salesOrderLineSize.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true, unitPrice: true } })
  return lines.map((line) => ({ ...line, sizes: sizes.filter((row) => row.lineId === line.id).map(({ size, quantity, unitPrice }) => ({ size, quantity, unitPrice })) }))
}

/** s2-lines-tabs: the files of these lines the customer may open (the partner's read; the content wall after it, in the tenant's scope). */
export const readLineFiles = (db: Reader, lineIds: readonly string[], seesPrices: boolean) =>
  db.storedFile.findMany({ where: { recordType: 'SalesOrderLine', recordId: { in: [...lineIds] }, status: 'AVAILABLE', supersededAt: null, visibility: { has: 'PARTNER' }, ...(seesPrices ? {} : { priced: false }) }, select: { id: true, recordId: true } })

export const SHIPMENT_SELECT = {
  id: true,
  // Its boxes (shipping/box-receipt) check the party once more.
  companyId: true,
  siteId: true,
  partyId: true,
  salesOrderId: true,
  number: true,
  status: true,
  transportBy: true,
  carrierName: true,
  serviceCode: true,
  packedAt: true,
  shippedAt: true,
  deliveredAt: true,
  returnedAt: true,
  // B-W2b-F14: the carrier's expected delivery (partner-visible).
  expectedDeliveryAt: true,
  // B-OP-031 (order page plan N5): the number typed for a carrier booked by hand (partner-visible; no carrier feeds it).
  manualTrackingNumber: true,
  // B-OP-034 (order page plan N5, set C): the tracking link typed beside it (https only; partner-visible on its own party).
  manualTrackingUrl: true,
} as const satisfies Prisma.ShipmentSelect
export type PortalShipmentRow = Prisma.ShipmentGetPayload<{ select: typeof SHIPMENT_SELECT }>

// ── B-OP-044 (order page N6, lines-derived): an order's shipments are those made for it and those carrying its garments ──
/** A shipment as the portal reads it, with every order it carries (its lines' orders, the first first: the customer's own). */
export type PortalShipment = PortalShipmentRow & { readonly salesOrderIds: readonly string[] }

/** The shipments of these orders (every status: the caller decides what it shows), each with the orders it carries. */
export async function readShipments(db: Reader, orderIds: readonly string[]): Promise<PortalShipment[]> {
  if (orderIds.length === 0) return []
  const rows = await db.shipment.findMany({ where: shipmentsOfOrdersWhere(orderIds), select: SHIPMENT_SELECT, orderBy: { id: 'asc' } })
  const carried = await orderIdsOfShipments(db, rows)
  return rows.map((row) => ({ ...row, salesOrderIds: carried.get(row.id) ?? [row.salesOrderId] }))
}

// ── end B-OP-044 ──

/** Shipments whose garments count as shipped (they left; a RETURNED one came back): modules/sales/orders' LEFT. */
export const LEFT = ['SHIPPED', 'DELIVERED'] as const
export const hasLeft = (status: string): boolean => (LEFT as readonly string[]).includes(status)

/** Pieces of each order line and size on these shipments (B-OP-044: only these orders' lines, when given). */
export async function shippedPieces(db: Reader, shipmentIds: readonly string[], /* B-OP-044 */ orderIds?: readonly string[]): Promise<{ lineId: string; size: string; quantity: number }[]> {
  if (shipmentIds.length === 0) return []
  const rows = await db.shipmentLine.groupBy({ by: ['salesOrderLineId', 'size'], where: { shipmentId: { in: [...shipmentIds] }, ...(orderIds ? { salesOrderLine: { orderId: { in: [...orderIds] } } } : {}) }, _sum: { quantity: true } })
  return rows.map((row) => ({ lineId: row.salesOrderLineId, size: row.size, quantity: row._sum.quantity ?? 0 }))
}

export const SHIPMENT_LINE_SELECT = { shipmentId: true, parcelId: true, salesOrderLineId: true, size: true, quantity: true } as const satisfies Prisma.ShipmentLineSelect
export const readShipmentLines = (db: Reader, shipmentIds: readonly string[]) =>
  shipmentIds.length === 0 ? Promise.resolve([]) : db.shipmentLine.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: SHIPMENT_LINE_SELECT, orderBy: [{ id: 'asc' }] })

// B-OS-006 (order shipments tab; X2-B1): + the label's provider id, so a TEST label's number never reaches the customer.
export const readParcels = (db: Reader, shipmentIds: readonly string[]) =>
  shipmentIds.length === 0 ? Promise.resolve([]) : db.parcel.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: { id: true, shipmentId: true, seq: true, trackingNumber: true, trackingUrl: true, /* B-OS-006 */ carrierParcelId: true, /* B-OS-022: named; the customer's own shipments only */ manualTrackingNumber: true, manualTrackingUrl: true }, orderBy: [{ shipmentId: 'asc' }, { seq: 'asc' }] })

export const TRACKING_SELECT = { id: true, shipmentId: true, parcelId: true, status: true, /* a box received by a person (shipping/box-receipt) */ carrierStatusCode: true, source: true, description: true, location: true, occurredAt: true, recordedAt: true } as const satisfies Prisma.TrackingEventSelect
export type PortalTrackingRow = Prisma.TrackingEventGetPayload<{ select: typeof TRACKING_SELECT }>
export const readTracking = (db: Reader, shipmentIds: readonly string[]): Promise<PortalTrackingRow[]> =>
  shipmentIds.length === 0 ? Promise.resolve([]) : db.trackingEvent.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: TRACKING_SELECT, orderBy: [{ occurredAt: 'asc' }, { recordedAt: 'asc' }, { id: 'asc' }] })

/** Each shipment's live DDT (the newest one not cancelled): number and date. */
export async function liveDdts(db: Reader | CommandTx, shipmentIds: readonly string[]): Promise<Map<string, { number: string; date: BusinessDate }>> { // owb-po-f1b: also inside a command (the claim link)
  if (shipmentIds.length === 0) return new Map()
  const ddts = await db.ddt.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: { id: true, shipmentId: true, number: true, documentDate: true, issuedAt: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }] })
  if (ddts.length === 0) return new Map()
  const cancelled = new Set((await db.ddtCancellation.findMany({ where: { ddtId: { in: ddts.map((row) => row.id) } }, select: { ddtId: true } })).map((row) => row.ddtId))
  const live = new Map<string, { number: string; date: BusinessDate }>()
  for (const ddt of ddts) if (ddt.shipmentId && !cancelled.has(ddt.id) && !live.has(ddt.shipmentId)) live.set(ddt.shipmentId, { number: ddt.number, date: dayOf(ddt.documentDate) })
  return live
}

/** The shipments' papers the office shared with the party's portal (available, the newest version of each); of-fx6s (B-OF-005): a priced one only for a person who sees prices. */
export const readPapers = (db: Reader, shipmentIds: readonly string[], seesPrices: boolean) =>
  shipmentIds.length === 0
    ? Promise.resolve([])
    : db.storedFile.findMany({
        where: { recordType: 'Shipment', recordId: { in: [...shipmentIds] }, status: 'AVAILABLE', supersededAt: null, visibility: { has: 'PARTNER' }, ...(seesPrices ? {} : { priced: false }) },
        select: { id: true, recordId: true, originalName: true, contentType: true, sizeBytes: true, versionNo: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })

/** The portal requests the orders came from (their send is the day the customer asked). */
export async function requestSends(db: Reader, orderIds: readonly string[]): Promise<Map<string, Date>> {
  if (orderIds.length === 0) return new Map()
  const rows = await db.portalOrderRequest.findMany({ where: { salesOrderId: { in: [...orderIds] }, sentAt: { not: null } }, select: { salesOrderId: true, sentAt: true } })
  return new Map(rows.flatMap((row) => (row.salesOrderId && row.sentAt ? [[row.salesOrderId, row.sentAt] as const] : [])))
}

/**
 * owb- po2 (S1 lead add) → owr-s2-23 (S4's ask, ONE rule for the record and the list): each order's subject — the customer's own words,
 * the subject of the Draft/Sent order (portal order request) it was confirmed from, the newest decided first — and that request's id.
 * Read in the partner's own scope (the subject is partner-readable; row-level security: the party's own requests only). An order
 * with no such request (made in the office) is absent.
 */
export async function orderSubjects(db: Reader, orderIds: readonly string[]): Promise<Map<string, { readonly requestId: string; readonly subject: string | null }>> {
  if (orderIds.length === 0) return new Map()
  const rows = await db.portalOrderRequest.findMany({ where: { salesOrderId: { in: [...orderIds] } }, select: { id: true, salesOrderId: true, subject: true }, orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }] })
  const subjects = new Map<string, { readonly requestId: string; readonly subject: string | null }>()
  for (const row of rows) if (row.salesOrderId && !subjects.has(row.salesOrderId)) subjects.set(row.salesOrderId, { requestId: row.id, subject: row.subject })
  return subjects
}

/**
 * The party's SENT portal requests with no order yet (the list's "Requested"), with their pieces; and those the factory answered with an offer
 * that still stands (`offer`), until its order is made: that one is then their row.
 */
export async function sentRequests(db: Reader, companyId: string, offersRead: OffersRead) {
  const requests = await db.portalOrderRequest.findMany({
    where: { companyId, OR: [LISTED_REQUEST, OFFERED_REQUEST] },
    // pg-fx4: its subject (the draft's title, od- s.3: partner-readable) names the row. NEVER `styleIds` or `decidedById` here: the
    // partner role cannot read them (the whole read would fail).
    // owr-s2-22: + the customer's own number ("Your order 7", partner-readable), given at its first Send.
    select: { id: true, number: true, customerRef: true, subject: true, requestedDate: true, sentAt: true, currency: true, customerSeq: true, status: true, quoteId: true },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: ORDERS_MAX,
  })
  const offers = await offersRead(requests.map((row) => row.quoteId))
  const standing = requests.flatMap((row): ((typeof requests)[number] & { readonly offer: RequestOffer | null })[] => {
    const offer = row.quoteId ? offers.get(row.quoteId) : undefined
    return row.status === 'SENT' ? [{ ...row, offer: null }] : offerStands(offer) ? [{ ...row, offer }] : []
  })
  return withLineFacts(db, standing)
}

/**
 * PR-16 (video build 2026-12-20, CUS-04; design R1 § W4 "Withdrawn orders are kept, but hidden", the sheet's ‹Withdrawn n›): the party's
 * requests that left the list — WITHDRAWN (the customer's ✕ on a sent order, or "Delete" of a draft taken back: it keeps its number) and
 * REFUSED (the factory's no: the base's ONE life rule says WITHDRAWN for both, factory-domain orderLifeOf). Read only by the sheet when the
 * Orders page asks (`withdrawn=true`); never by the list, its chips, the band or the catalogue card (LISTED_REQUEST stays SENT only).
 */
export const CLOSED_REQUEST_STATUSES = ['WITHDRAWN', 'REFUSED'] as const
export type ClosedRequestStatus = (typeof CLOSED_REQUEST_STATUSES)[number]

/**
 * PR-16: the party's withdrawn and refused portal requests (CLOSED_REQUEST_STATUSES) and the ones whose offer is over, the newest first, with
 * sentRequests' facts — read in the partner's own scope, the party named too (row-level security: the party's own rows only). The same partner-readable columns as
 * sentRequests and its status; never the office's series (`number`), never who decided or why.
 */
export async function closedRequests(db: Reader, input: { readonly companyId: string; readonly partyId: string }, offersRead: OffersRead) {
  const requests = await db.portalOrderRequest.findMany({
    where: { companyId: input.companyId, partyId: input.partyId, OR: [{ status: { in: [...CLOSED_REQUEST_STATUSES] } }, OFFERED_REQUEST] },
    select: { id: true, customerRef: true, subject: true, requestedDate: true, sentAt: true, currency: true, customerSeq: true, status: true, quoteId: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: ORDERS_MAX,
  })
  const offers = await offersRead(requests.map((row) => row.quoteId))
  const closed = requests.flatMap((row): (Omit<(typeof requests)[number], 'status'> & { readonly status: ClosedRequestStatus; readonly offer: RequestOffer | null })[] => {
    const offer = row.quoteId ? offers.get(row.quoteId) : undefined
    if (row.status !== 'ACCEPTED') return [{ ...row, status: row.status as ClosedRequestStatus, offer: null }]
    // Our offer is over and no order came of it. Their own no is a withdrawal, an end or our taking back is the factory's.
    return offerIsOver(offer) ? [{ ...row, status: (offer.state === 'DECLINED' ? 'WITHDRAWN' : 'REFUSED') as ClosedRequestStatus, offer }] : []
  })
  return withLineFacts(db, closed)
}

/**
 * owr-s2-fl3: the party's DRAFT portal requests (DRAFT_REQUEST; the caller asks only for a reader who keeps drafts), the newest saved
 * first, with sentRequests' facts — the styles their lines name, their pieces. Read in the partner's own scope, the party named too. No
 * office series and no customer's number (D7: a draft has no number before its Send; one taken back keeps neither for the customer).
 */
export async function draftRequests(db: Reader, input: { readonly companyId: string; readonly partyId: string }) {
  const requests = await db.portalOrderRequest.findMany({
    where: { companyId: input.companyId, partyId: input.partyId, ...DRAFT_REQUEST },
    select: { id: true, customerRef: true, subject: true, requestedDate: true, currency: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: ORDERS_MAX,
  })
  return withLineFacts(db, requests)
}

/** Each request with the styles its lines name and its pieces (sentRequests' and draftRequests' ONE rule). */
async function withLineFacts<R extends { readonly id: string }>(db: Reader, requests: readonly R[]): Promise<(R & { styleIds: string[]; pieces: number })[]> {
  if (requests.length === 0) return []
  // pg-fx4: every line kind counts (was: size rows only, so a custom-size line read "0 asked"): a by-person line its people, a
  // described line its total, else its sizes — portal-ordering's piecesOfLine, over the od- lane's own partner selects of the
  // lines and their people (partner-readable tables; read in this same partner scope: the party's own rows only).
  const ids = requests.map((row) => row.id)
  const lines = await readDraftLines(db, ids)
  const people = await readDraftPeople(db, ids)
  return requests.map((request) => {
    const mine = lines.filter((line) => line.requestId === request.id)
    // B-CP-005 (schema wave "customer page 1/1"): the styles its lines name; a described or made-to-measure line may name none.
    return { ...request, styleIds: [...new Set(mine.flatMap((line) => (line.styleId === null ? [] : [line.styleId])))], pieces: mine.reduce((sum, line) => sum + piecesOfLine(line, people), 0) }
  })
}

export const DEPOSIT_SELECT = { id: true, orderId: true, kind: true, status: true, currency: true, amount: true, dueDate: true, paidAt: true } as const satisfies Prisma.DepositRequestSelect
export const readDeposits = (db: Reader, orderId: string) => db.depositRequest.findMany({ where: { orderId }, select: DEPOSIT_SELECT, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] })

/** A made-to-measure line's rider and measurement revision (the party's own profiles). */
export const readProfiles = (db: Reader, profileIds: readonly string[]) =>
  profileIds.length === 0 ? Promise.resolve([]) : db.measurementProfile.findMany({ where: { id: { in: [...profileIds] } }, select: { id: true, riderName: true, revision: true } })

// ---- the tenant's reads (office scope, after the partner read found the order) ------------------------------------------

/** The styles and colourways the lines name: code and name only, a style's name in the reader's language. */
export async function namesOf(db: Reader, styleIds: readonly string[], colourwayIds: readonly string[], locale: ReaderLocale) {
  const styles = styleIds.length > 0 ? await namedFor(db, await db.style.findMany({ where: { id: { in: [...styleIds] } }, select: { id: true, code: true, name: true, sizes: true } }), locale) : []
  const colourways = colourwayIds.length > 0 ? await db.colourway.findMany({ where: { id: { in: [...colourwayIds] } }, select: { id: true, code: true, name: true } }) : []
  return { styles: new Map(styles.map((row) => [row.id, row])), colourways: new Map(colourways.map((row) => [row.id, row])) }
}

/** The party's styles among these whose code or name holds the words searched. */
export async function stylesMatching(db: Reader, styleIds: readonly string[], q: string): Promise<Set<string>> {
  if (styleIds.length === 0) return new Set()
  // Any name it has: the one this reader sees, the other language's, and the factory's (it stands on the papers).
  const rows = await db.style.findMany({ where: { id: { in: [...styleIds] } }, select: { id: true, code: true, name: true, nameI18n: true } })
  const names = await everyNameOf(db, rows)
  const asked = q.toLowerCase()
  return new Set(rows.filter((row) => [row.code, ...(names.get(row.id) ?? [row.name])].some((name) => name.toLowerCase().includes(asked))).map((row) => row.id))
}

interface StatusAudit {
  status?: unknown
  promiseDate?: unknown
  previous?: unknown
  lineIds?: unknown
}

export interface OrderHistory {
  /** The first time the order reached each status (the office's moves and the system's). */
  readonly reached: ReadonlyMap<string, Date>
  /** Its states and the moves of its day, as they came (./store promiseSaidOf: what of them the customer was told). */
  readonly events: readonly PromiseEvent[]
}

interface HistoryRow {
  readonly at: Date
  readonly action: string
  readonly after: unknown
  readonly reason: string | null
}

const eventsOfRow = (row: HistoryRow): PromiseEvent[] => {
  const after = (row.after ?? {}) as StatusAudit
  return [
    ...(typeof after.status === 'string' ? [{ at: row.at, status: after.status }] : []),
    ...(row.action === 'orders.changePromise' && typeof after.promiseDate === 'string'
      ? [{ at: row.at, move: { at: row.at, from: typeof after.previous === 'string' ? after.previous : null, to: after.promiseDate, lineIds: Array.isArray(after.lineIds) ? after.lineIds.filter((id): id is string => typeof id === 'string') : [], reason: row.reason } }]
      : []),
  ]
}

/** The order's audit rows read for the customer: when each status was first reached, and the promise moves. */
export async function orderHistory(db: Pick<Reader, 'auditLog'>, orderId: string): Promise<OrderHistory> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: orderId }, select: { at: true, action: true, after: true, reason: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const events = rows.flatMap(eventsOfRow)
  const reached = new Map<string, Date>()
  for (const event of events) if ('status' in event && !reached.has(event.status)) reached.set(event.status, event.at)
  return { reached, events }
}

type Promised = { readonly status: string; readonly promiseDate: Date | null; readonly originalPromiseDate: Date | null }

/** The first day the customer was told and the changes of a day it had been told (the ONE rule, factory-domain saidPromises); none while the order waits for our yes. */
export const promiseSaidOf = (order: Promised, history: Pick<OrderHistory, 'events'>): SaidPromises =>
  order.status === 'PENDING_APPROVAL' ? { first: null, moves: [] } : saidPromises(history.events, dayOrNull(order.promiseDate), dayOrNull(order.originalPromiseDate))

/** The same for the rows of a list: only the orders whose day ever moved need their history read. */
export async function promisesSaid(db: Reader, orders: readonly (Promised & { readonly id: string })[]): Promise<(order: Promised & { readonly id: string }) => SaidPromises> {
  const ids = orders.filter((order) => order.status !== 'PENDING_APPROVAL').map((order) => order.id)
  const moved = ids.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: { in: ids }, action: 'orders.changePromise' }, distinct: ['recordId'], select: { recordId: true } })
  const rows = moved.length === 0 ? [] : await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: { in: moved.map((row) => row.recordId) } }, select: { recordId: true, at: true, action: true, after: true, reason: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const events = new Map<string, PromiseEvent[]>()
  for (const row of rows) events.set(row.recordId, [...(events.get(row.recordId) ?? []), ...eventsOfRow(row)])
  return (order) => promiseSaidOf(order, { events: events.get(order.id) ?? [] })
}

/** The first work order released for the order's lines (production started), when the audit has no move for it. */
export async function firstRelease(db: Reader, lineIds: readonly string[]): Promise<Date | null> {
  if (lineIds.length === 0) return null
  const cells = await db.workOrderSize.findMany({ where: { salesOrderLineId: { in: [...lineIds] }, workOrder: { kind: { not: 'REPAIR' } } }, select: { workOrderId: true } })
  if (cells.length === 0) return null
  const first = await db.workOrder.findFirst({ where: { id: { in: [...new Set(cells.map((cell) => cell.workOrderId))] }, releasedAt: { not: null } }, select: { releasedAt: true }, orderBy: { releasedAt: 'asc' } })
  return first?.releasedAt ?? null
}

/**
 * What the customer sees of its production (C1; B-PR-14 the level, B-PR-40 the level alone: the old progress switch is dropped):
 * its PortalSettings row's share level, read in the tenant's scope; no row of its own: Status only. Production progress shows
 * from PROGRESS on (production-brand/levels shares(level, 'progress')).
 */
export async function shareLevelOf(db: Reader, partyId: string): Promise<ProductionShareLevel> {
  const settings = await db.portalSettings.findUnique({ where: { id: partyId }, select: { partyId: true, productionLevel: true } })
  return settings?.partyId === partyId ? settings.productionLevel : 'STATUS'
}
