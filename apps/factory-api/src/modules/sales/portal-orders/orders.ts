import { wordsSaidFor } from '../../../platform/portal/product-name'
import { countedPrices, linesAsCounted, orderAsCounted, type CountedOrder } from '../order-price/counted'
import type { FastifyInstance, FastifyRequest } from 'fastify'
// B-TH-105: the customer's own numbers.
import type { LineShipTo } from '@nexus/factory-domain/sales/portal-ordering/grid' // s2-grid
import { contentWalledFor } from '../../../platform/files/content-wall' // s2-lines-tabs
import { askedColourwaysOf, lineStateView, readLineStates } from '../orders/line-states' // s2-lines-tabs (plan item 11)
import { readLineFiles } from './store' // s2-lines-tabs
import { layoutView } from '../portal-ordering/grid-schemas' // s2-grid
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { shares } from '@nexus/factory-domain/production-brand/levels'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { orderProgress, type OrderProgress } from '@nexus/factory-domain/sales/orders/orders'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow' // owr-s1-ordwait: S2's ONE rule (A11 / A13)
import { customerPromiseHistory } from '@nexus/factory-domain/sales/portal-orders/promise'
import { customerEtaOf, customerShipmentStatusOf, isOnTheWay, SHIPMENT_STATUS_WORDS, SHOWN_SHIPMENT_STATUSES } from '@nexus/factory-domain/sales/portal-orders/shipments'
import { chipCounts, CUSTOMER_STATUS_WORDS, DATE_MOVED_DAYS, inChip, isStillToShip, milestonesOf, type CustomerOrderStatus, type OrderChip } from '@nexus/factory-domain/sales/portal-orders/status'
import { isOpenForCustomer } from '@nexus/factory-domain/sales/portal-orders/status' // pg-s1: needsYou on open orders only
import { customerStepOf, type HandStep } from '@nexus/factory-domain/sales/orders/step-set' // N16: the step shown to the customer
import { handStepOf, standingStepsOf } from '../orders/step-read' // N16: the ONE read of the step by hand
import { priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import type { TrackingSource, TrackingStatus } from '@nexus/factory-domain/shipping/labels/tracking'
import { isBoxReceiptEvent } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { addressFor } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { lineAddressFor } from '../../brand-privacy/mask'
import { orderPrivacy } from '../../brand-privacy/portal'
import { isDraftKeeper, partnerOrder, portalReader } from './access'
import { keptByBar, portalOrdersAsks, sheetBarRow } from './bar' // N33
// owr-s2-fl3 (plan row 8): a DRAFT row's words, the Sheet's own ("Draft").
import { DRAFT_ROW_WORDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows'
// B-OM-005 (order money tab M3-B6, M1-S4): a part payment shows to the customer; its still to pay by the office's one rule.
import { orderMoneyPartsOf } from '@nexus/factory-domain/sales/orders/later-columns'
import { paidOnDeposits } from '../../payments/paid-on-deposit'
import { orderMoneyFactsOf } from '../orders/later-columns'
import { hasProductionPart } from '../../production/brand/facts' // next round D3: the ONE rule of the production read's 404
import { lineMockupsOf } from './line-mockups' // owr-s4-f2b
import { progressFor } from './progress'
// owb- po1.4 (order workflow): the customer's own columns on its order (the ONE reader).
import { NO_OWN_COLUMNS, ownColumnsOf } from '../own-columns/read'
import { pictureOf } from '../portal-ordering/requests' // owb- po1.5: the chosen picture as the Shape says it
// owb-po-lms1: the lines' small pictures, the portal's own walled read (B-SA-046d's: never an office route).
import { linePictureKey, portalLinePictureFiles, smallAddresses } from '../../product/images/small-pictures'
import { systemCallerOf } from '../../../platform/files/files'
// owb-po-lms1 (web B's ask): the design state, the lines' mockups, the order it remakes, the ship way.
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_APPROVALS_VIEW } from '@nexus/factory-domain/approvals-out/permissions'
import { PORTAL_APPROVE } from '@nexus/factory-domain/auth/partners/permissions'
import { partyReaders } from '../../../platform/portal/tasks/people'
import { atWarehouseOf } from '../../shipping/warehouse-leg/portal' // S3's legs (imported)
import { waitsForLabel } from './sheet-rows' // owr-s1-p3 (FINISH PORTAL H5): the sheet's ONE "waits for your label" rule
import { claimsOf } from './shipments' // owr-s1-p3 (FINISH PORTAL H5): the Shipments read's claims (its own rights)
import { orderIdsOfShipments } from '../../shipping/shipments/orders-of' // B-OP-044: the orders a shipment carries
// owr-s2-1: P4 "Designer helps" (the ONE rule), the remake rule in ONE place, the lines' front + back pair (P11 c).
import { withoutOurEmpty } from '../portal-ordering/empty-drafts'
import { offersFor } from '../portal-ordering/offers'
import { orderFirstPiece } from './first-piece'
import { designApprovedOf, designerHelpsOf } from '../orders/designer-helps'
import { graphicsHelpWaiting } from '../orders/graphics-help'
import { linePairsFor } from './line-pictures'
import { remakesOf } from './remakes'
import { orderLineLeatherNames } from '../../pricing/agreed-or-list' // owr-b-83 (F16, S6): a line's leather, the ONE reader
// owr-s2-23 (S4's ask): the list rows' picture by the ONE order picture rule (POST /portal/sales-orders/pictures).
import { orderPictures } from './pictures'
import { openAboutBefore } from '../../../platform/approvals-out/picture-before'
import { approvedDesignsOf, approvedPagesOf } from './approved-designs'
import { carriedRequestsOf, carriedWhere } from '../orders/design-records' // owr-s1-r5-2
import {
  dayOf,
  dayOrNull,
  promiseSaidOf,
  saidPromise,
  draftRequests,
  firstRelease,
  hasLeft,
  promisesSaid,
  namesOf,
  orderHistory,
  orderSubjects,
  readDeposits,
  readLines,
  readOrders,
  readProfiles,
  readShipments,
  readTracking,
  requestSends,
  sentRequests,
  shareLevelOf,
  shippedPieces,
  stylesMatching,
  type PortalLine,
  type PortalOrderRow,
  type PortalShipmentRow,
} from './store'
import { messageOf, pictureSetOf } from '../orders/message' // s3-page (N9, N32)
import { orderWaitsOf, portalWaitsReader, waitingForTheYes, waitsView } from '../orders/waits' // s3-page (N14); PR-4 fix 4: waitingForTheYes
import { portalTimeZone } from '../../../platform/portal/clock'

/**
 * A customer's orders in the portal (B-W2b-175; SAL-075, SAL-081; design portal.customer.orders "Which orders", "Your
 * orders", the record's Status & progress and Lines tabs; portal.customer.home "Your next deliveries"):
 *
 *   GET /portal/sales-orders              the party's orders in the portal's company and its portal requests waiting for
 *                                         us, their PO first, the status in their words, the promise (moved mark), pieces
 *                                         ordered / shipped / open, the value (price grain), the next shipment; chips with
 *                                         counts; search by their PO, our number or a style; sorted by promise date. pg-s1:
 *                                         no office series in a row (an order's and a request's `number` null, the next
 *                                         shipment named by its order: `parcel`), a row's "Needs your answer" (`needsYou`),
 *                                         and a number alone searches their own number exactly ("12" is "Your order 12").
 *                                         owr-s2-23: an ORDER row's subject (the order record's), and with pictures=true
 *                                         each row's picture (./pictures.ts, the ONE order picture rule)
 *   GET /portal/sales-orders/:orderId    the order: the six steps with their days, the promise and every move in their
 *                                         words, the facts agreed, the deposits, the lines and sizes with what is open
 * Reads only: the partner's rows in its party's scope, then (for its own orders only) the tenant's names, audit rows and
 * settings in the office scope. Never an office person, never a cost, never the office's typed reason.
 */

const PROGRESS_ROWS = 10
// B-SA-055 (Sales page plan R6; review OW-5): the customer's own request answered (accepted, refused) or countered reaches its
// portal live channel at once (portal/notifications/live.ts PARTNER_LIVE_EVENTS): the order and the list read again on it.
const LIVE = { events: ['partner_notification.created', /* N9: the picture, from the other door */ 'sales_order.picture_set', 'portal_order_request.picture_set', /* B-SA-055 */ 'order_change_request.answered', 'order_change_request.countered', /* N14: new lines answered */ 'order_line_ask.answered', /* N16: a step by hand shown to the customer */ 'sales_order.step_set', 'sales_order.step_undone'] }

const text = (value: { toString(): string } | null): string | null => (value === null ? null : priceText(value.toString()))

/**
 * Pieces ordered, shipped and open of each line (a line closed short has nothing open; its pieces not shipped are `closedShort`, as
 * orderProgress counts them on the order page — next round 2026-12-18, PR-2's leftover: the list's PIECES keep only what stays).
 */
function piecesOfLines(lines: readonly PortalLine[], shipped: readonly { lineId: string; quantity: number }[]) {
  const out = new Map<string, number>()
  for (const row of shipped) out.set(row.lineId, (out.get(row.lineId) ?? 0) + row.quantity)
  return new Map(
    lines.map((line) => {
      const left = out.get(line.id) ?? 0
      const closed = line.closedShortQuantity !== null
      return [line.id, { ordered: line.quantity, shipped: left, open: closed ? 0 : Math.max(0, line.quantity - left), closedShort: closed ? Math.max(0, line.quantity - left) : 0 }] as const
    }),
  )
}

const sumPieces = (rows: readonly { ordered: number; shipped: number; open: number; closedShort: number }[]) => ({
  ordered: rows.reduce((sum, row) => sum + row.ordered, 0),
  shipped: rows.reduce((sum, row) => sum + row.shipped, 0),
  open: rows.reduce((sum, row) => sum + row.open, 0),
  closedShort: rows.reduce((sum, row) => sum + row.closedShort, 0),
})

/**
 * The shipment the customer waits for next: one on the way, else one packed. pg-s1 S1.3 (Owner D6): named by its order ("Your order
 * 12 · parcel 1"), never by the office's shipment series (it would tell how much others ship): `number` is null, and `parcel` says
 * which of the order's shipments that left it is (1-based, by the moment it left, then id); a packed one not left yet is the next.
 */
function nextShipmentOf(shipments: readonly PortalShipmentRow[], latest: ReadonlyMap<string, TrackingStatus[]>, zone: string) {
  const onTheWay = shipments.filter((row) => isOnTheWay(row.status)).sort((a, b) => (a.shippedAt?.getTime() ?? 0) - (b.shippedAt?.getTime() ?? 0))[0]
  const packed = shipments.filter((row) => row.status === 'PACKED').sort((a, b) => (a.packedAt?.getTime() ?? 0) - (b.packedAt?.getTime() ?? 0))[0]
  const next = onTheWay ?? packed
  if (!next) return null
  const status = customerShipmentStatusOf(next.status, latest.get(next.id) ?? [])
  const eta = customerEtaOf(next.status, next.expectedDeliveryAt)
  // pg-s1 S1.3 (D6): its place among the order's shipments that left.
  const left = shipments.filter((row) => hasLeft(row.status)).sort((a, b) => (a.shippedAt?.getTime() ?? 0) - (b.shippedAt?.getTime() ?? 0) || a.id.localeCompare(b.id))
  const at = left.findIndex((row) => row.id === next.id)
  const parcel = at === -1 ? left.length + 1 : at + 1
  return { id: next.id, number: null, parcel, status, words: SHIPMENT_STATUS_WORDS[status], date: ((at) => (at ? businessDate(at, zone) : null))(next.shippedAt ?? next.packedAt), carrierName: next.carrierName, expectedDeliveryAt: eta ? toUtcIso(eta) : null }
}

/**
 * Each shipment's parcels' latest tracking statuses, from its events in time order: an event of the whole shipment (no
 * parcel) is news for every parcel tracked so far, or the shipment's only status while no parcel has an event.
 */
export function latestByShipment(events: readonly { shipmentId: string; parcelId: string | null; status: TrackingStatus; carrierStatusCode?: string | null; source?: TrackingSource }[]): Map<string, TrackingStatus[]> {
  const latest = new Map<string, { parcels: Map<string, TrackingStatus>; whole: TrackingStatus | null }>()
  for (const event of events) {
    // One box received by a person says nothing of the others: the shipment's words stay the carrier's until every box came.
    if (event.source && isBoxReceiptEvent({ parcelId: event.parcelId, carrierStatusCode: event.carrierStatusCode ?? null, source: event.source })) continue
    const entry = latest.get(event.shipmentId) ?? { parcels: new Map<string, TrackingStatus>(), whole: null }
    if (event.parcelId === null) {
      entry.whole = event.status
      for (const parcelId of entry.parcels.keys()) entry.parcels.set(parcelId, event.status)
    } else entry.parcels.set(event.parcelId, event.status)
    latest.set(event.shipmentId, entry)
  }
  return new Map([...latest].map(([shipmentId, entry]) => [shipmentId, entry.parcels.size > 0 ? [...entry.parcels.values()] : entry.whole ? [entry.whole] : []]))
}

/**
 * The customer's status of an order from its shipments. N16 (owner round 2026-12-17, D1): or the step the office set by hand and SHOWED
 * the customer, as a plain word (`hand`: ../orders/step-read handStepOf over the rows read with { customer: true }).
 */
export function statusOfOrder(order: Pick<PortalOrderRow, 'status'>, shipments: readonly PortalShipmentRow[], hand: HandStep | null = null): CustomerOrderStatus {
  const left = shipments.filter((row) => hasLeft(row.status))
  return customerStepOf(order.status, hand, { left: left.length, delivered: left.filter((row) => row.status === 'DELIVERED').length })
}

export interface ListQuery {
  readonly chip: OrderChip
  readonly q?: string | undefined
  readonly progress: 'true' | 'false'
  /** owr-s2-23: each row of the page with its picture (absent: no picture asked — the sheet's file, an older web). */
  readonly pictures?: 'true' | 'false' | undefined
  /** owr-s2-fl3: the party's DRAFT orders as rows too, for a reader who keeps drafts (absent: none — the sheet adds its own). */
  readonly drafts?: 'true' | 'false' | undefined
  /** PR-16: the sheet only — the party's withdrawn and refused requests as rows on the first page of ALL (./sheet.ts; absent: none). */
  readonly withdrawn?: 'true' | 'false' | undefined
  /** N33: the filter bar's term (./bar.ts): it keeps the rows before the search, the chips and the page. */
  readonly f?: string | undefined
  readonly limit: number
  readonly offset: number
}

/** owr-s2-23: a list row's picture (contract `row.picture`): the small preview's address and the distinct styles; null: none. */
type RowPicture = { readonly small: { readonly url: string; readonly expiresAt: string } | null; readonly styleCount: number }

/**
 * owr-s2-23 (S4's ask; design prod.js:80 `orderPic(o, 28)` in "Your orders with it"): each row of the page gets its picture from
 * the ONE order picture rule — ./pictures.ts orderPictures, the answer of POST /portal/sales-orders/pictures for the same ids (the
 * partner read finds the party's own rows only; the chosen picture first, else the first goods line's; the content wall; never a
 * file id). A row the rule finds nothing for: null. At most PICTURES_MAX rows (the list's own limit is 200).
 */
async function withPictures(app: FastifyInstance, request: FastifyRequest, rows: readonly { readonly kind: 'ORDER' | 'REQUEST' | 'DRAFT'; readonly id: string; picture?: RowPicture | null | undefined }[], now: Date): Promise<void> {
  if (rows.length === 0) return
  const orderIds = rows.filter((row) => row.kind === 'ORDER').map((row) => row.id)
  // owr-s2-fl3: a DRAFT row is the party's Draft order (the POST's requestIds take Draft and Sent orders alike).
  const requestIds = rows.filter((row) => row.kind !== 'ORDER').map((row) => row.id)
  const { pictures } = await orderPictures(app, request, { orderIds, requestIds }, now)
  const byId = new Map(pictures.map((picture) => [picture.id, picture]))
  for (const row of rows) {
    const picture = byId.get(row.id)
    row.picture = picture ? { small: picture.small, styleCount: picture.styleCount } : null
  }
}

/** GET /portal/sales-orders: the page of the chip and search (see the module's head). */
export async function listOrders(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date): Promise<PortalOrderList['answer']> {
  return (await readList(app, request, query, now)).answer
}

// ---- pg-s1 S1.2 (portal grid Z3, H4): the sheet's band counts every row of the party, read BEFORE the search and the chip ----
/** The list's answer, and every row of the party (its orders and its catalogue requests waiting) before the search and the chip. */
export type PortalOrderList = Awaited<ReturnType<typeof readList>>

/** The list's answer and every row of the party (the partner's own reads only), for the sheet's band. */
export async function listOrdersWithRows(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date): Promise<PortalOrderList> {
  return readList(app, request, query, now)
}
// ---- end pg-s1 S1.2

/** owr-s2-fl3: the chips a DRAFT row is in — the Orders page's "In work" and "All" (the sheet's drafts stand on OPEN and ALL too). */
const DRAFT_CHIPS: readonly OrderChip[] = ['OPEN', 'ALL']
/** owr-s2-fl3: a row in a chip — a draft (no customer status yet) by DRAFT_CHIPS, every other row by the status rule (inChip). */
const inChipOf = (chip: OrderChip, row: { readonly status: CustomerOrderStatus | null; readonly movedLately: boolean }): boolean => (row.status === null ? DRAFT_CHIPS.includes(chip) : inChip(chip, row.status, row.movedLately))

async function readList(app: FastifyInstance, request: FastifyRequest, query: ListQuery, now: Date) {
  const reader = portalReader(app, request)
  // N33: the term first (a field this list does not know: 400 before any read).
  const asks = portalOrdersAsks(reader.actor, query.f)
  const companyId = reader.session.company.id
  const zone = await portalTimeZone(request)
  // owr-s2-fl3 (plan row 8; design prod.js:34 `prodOrders` counts drafts — the product page's list :80 — and ui.js:137 the menu's Orders
  // count): drafts=true makes the party's DRAFT orders rows too, for a reader who keeps drafts (./access isDraftKeeper: the Orders page's
  // own rule); a Viewer, Finance or Quality person reads the list as before.
  const withDrafts = query.drafts === 'true' && isDraftKeeper(reader)
  const read = await request.withClient(async (client) => {
    const orders = await readOrders(client, companyId)
    const ids = orders.map((order) => order.id)
    const lines = await readLines(client, ids)
    const shipments = await readShipments(client, ids)
    const shown = shipments.filter((row) => SHOWN_SHIPMENT_STATUSES.includes(row.status))
    const shipped = await shippedPieces(client, shipments.filter((row) => hasLeft(row.status)).map((row) => row.id))
    const tracking = await readTracking(client, shown.filter((row) => isOnTheWay(row.status)).map((row) => row.id))
    const requests = await sentRequests(client, companyId, offersFor(reader))
    // owr-s2-23 (S4's ask): each order's subject, the order record's ONE rule (the partner scope: the party's own requests only).
    const subjects = await orderSubjects(client, ids)
    // owr-s2-fl3: the party's drafts (the partner read, the party named), only when asked by a draft keeper.
    const drafts = withDrafts ? await withoutOurEmpty({ inTenant: (work) => reader.inTenant(work), partyId: reader.session.partyId }, await draftRequests(client, { companyId, partyId: reader.session.partyId })) : []
    // N16 (D1): the steps set by hand the office showed this customer (the partner role reads only those).
    const standing = await standingStepsOf(client, ids, { customer: true })
    return { orders, lines, shipments: shown, shipped, tracking, requests, subjects, drafts, standing }
  })
  const since = new Date(now.getTime() - DATE_MOVED_DAYS * 86_400_000)
  const q = query.q?.trim() ?? ''
  // pg-s1 S1.3 (G1-B2): a number alone — "12", or "#12" — is the customer's own number, matched EXACTLY (a part of a number never:
  // 112 is not 12): "Your order 12", or (without the "#") their PO holding it (a PO is often all digits); never the office's hidden
  // number, never a style. Words as before: their PO, our order number (printed on its confirmation), a style's code or name.
  const ownNumber = /^#?\d{1,9}$/.test(q) ? Number(q.replace(/^#/, '')) : null
  const styleIds = [...new Set([...read.lines.map((line) => line.styleId), ...read.requests.flatMap((request) => request.styleIds), ...read.drafts.flatMap((draft) => draft.styleIds)])]
  const tenant = await reader.inTenant(async (client) => {
    // Next round 2026-12-18 (PR-4 fix 4): "Needs your answer" is the order page's own ACCEPT row for this person (orderWaitsOf, the
    // page's read): an OPEN ask of the customer — after its no it is the factory's turn —, told only to a person who may answer it and
    // sees its prices (end check T5/T17). Read for the orders with such an ask only (waitingForTheYes: the same rule, by customer).
    const asked = await waitingForTheYes(client, read.orders)
    const waits = await orderWaitsOf(client, portalWaitsReader({ ...reader, partyId: reader.session.partyId }), { orderIds: [...asked] })
    // A sent order answered with our offer: its yes or no waits, told by the same rule.
    const offered = read.requests.flatMap((row) => (row.offer?.state === 'SENT' ? [row.id] : []))
    const offerWaits = offered.length > 0 ? await orderWaitsOf(client, portalWaitsReader({ ...reader, partyId: reader.session.partyId }), { orderIds: [], requestIds: offered }) : null
    return {
      yourOffer: new Set(offered.filter((id) => offerWaits?.get(id)?.forYou.some((row) => row.kind === 'OFFER') ?? false)),
      said: await promisesSaid(client, read.orders),
      matching: q === '' || ownNumber !== null /* pg-s1 S1.3 */ ? new Set<string>() : await stylesMatching(client, styleIds, q),
      // B-PR-40: the customer's share level (the old progress switch dropped): progress from PROGRESS on.
      shared: shares(await shareLevelOf(client, reader.session.partyId), 'progress'),
      yourYes: new Set([...asked].filter((id) => waits.get(id)?.forYou.some((row) => row.kind === 'ACCEPT') ?? false)),
      // A price our own second person has not said yes to is not shown: the sum is made of the prices they know.
      counted: reader.seesPrices ? await countedPrices(client, read.orders.map((order) => order.id)) : new Map<string, CountedOrder>(),
    }
  })
  const latest = latestByShipment(read.tracking)
  const pieces = piecesOfLines(read.lines, read.shipped)
  // fix-portal-numbers-1: the office's number is matched (never answered); pg-s1 S1.3: a number alone is the customer's own (above).
  // pg-fx4: words find a request by its subject too (the party's own rows only: the partner read above).
  const found = (entry: { readonly row: { readonly customerRef: string | null; readonly subject: string | null; readonly yourNumber: { readonly seq: number } | null }; readonly officeNumber: string | null; readonly styles: readonly string[] }): boolean => {
    if (q === '') return true
    if (ownNumber !== null) return entry.row.yourNumber?.seq === ownNumber || (!q.startsWith('#') && (entry.row.customerRef ?? '').includes(q))
    const words = q.toLowerCase()
    return [entry.row.customerRef, entry.officeNumber, entry.row.subject].some((value) => value !== null && value.toLowerCase().includes(words)) || entry.styles.some((styleId) => tenant.matching.has(styleId))
  }

  const orderRows = read.orders.map((order) => {
    const lines = read.lines.filter((line) => line.orderId === order.id)
    // B-OP-044 (order page N6): a shared shipment is on every order it carries.
    const shipments = read.shipments.filter((row) => row.salesOrderIds.includes(order.id))
    const status = statusOfOrder(order, shipments, handStepOf(order.status, read.standing.get(order.id))) // N16
    const promiseDate = saidPromise(order.status, order.promiseDate)
    const said = tenant.said(order)
    const originalPromiseDate = said.first
    return {
      sortKey: dayOrNull(order.promiseDate) ?? '9999-12-31',
      styles: lines.map((line) => line.styleId),
      // fix-portal-numbers-1 (B-TH-303, plan §0.5): the office's number is only matched (it is printed on the order confirmation)
      // and sorts; the row answers the customer's own number (`yourNumber`) and never the office's series (as the sheet, B-TH-061).
      officeNumber: order.number as string | null,
      row: {
        kind: 'ORDER' as const,
        id: order.id,
        customerRef: order.customerRef,
        subject: read.subjects.get(order.id)?.subject ?? null, // owr-s2-23: the order's own subject (pg-fx4: was a request's only)
        number: null,
        yourNumber: customerNumberOf('ORDER', order.customerSeq),
        orderedOn: dayOf(order.orderDate),
        status,
        words: CUSTOMER_STATUS_WORDS[status],
        promiseDate,
        originalPromiseDate,
        promiseMoved: originalPromiseDate !== null && promiseDate !== originalPromiseDate,
        movedLately: said.moves.some((move) => move.at >= since),
        requestedDate: dayOrNull(order.requestedDate),
        // Next round 2026-12-18 (PR-2's leftover): the goods only — a fee line is no piece (the order page's totals: orderProgress `fees`).
        pieces: sumPieces(lines.filter((line) => line.kind !== 'FEE').map((line) => pieces.get(line.id)!)),
        netAmount: asMoney('price', orderAsCounted(order, tenant.counted.get(order.id)).netAmount),
        currency: order.currency,
        nextShipment: nextShipmentOf(shipments, latest, zone),
        progressPercent: null as number | null,
        // pg-s1 S1.2/S1.3 (Z4): the row's one mark, "Needs your answer": a revised order waits for the customer's re-confirmation —
        // an OPEN one only (the lead's rule): a cancelled or delivered order with a stale wait never needs them. PR-4 fix 4: the wait is
        // the order page's own ACCEPT row for this person (tenant.yourYes), never the mark alone: not after the customer's own no.
        needsYou: isOpenForCustomer(status) && tenant.yourYes.has(order.id),
      },
    }
  })
  const requestRows = read.requests.map((request) => ({
    sortKey: dayOrNull(request.requestedDate) ?? '9999-12-31',
    styles: request.styleIds,
    officeNumber: request.number as string | null, // fix-portal-numbers-1
    row: {
      kind: 'REQUEST' as const,
      id: request.id,
      customerRef: request.customerRef,
      // pg-fx4 (Z5): the sent draft's subject (its title) names the row; null: none (the PO, else the kind's words, name it).
      subject: request.subject,
      // pg-s1 S1.3 (G3-B1): never the office's request series (RQ-…: it would tell how much the others ask); it is only matched.
      number: null,
      // owr-s2-22 (design core.js:352 `portalNo`): the sent request's own "Your order 7" (the customer's ONE series with its orders; the
      // order made from it says the same). A number alone ("7", "#7") finds it, as an order's (`found`).
      yourNumber: customerNumberOf('ORDER', request.customerSeq),
      orderedOn: request.sentAt ? businessDate(request.sentAt, zone) : null,
      status: 'REQUESTED' as CustomerOrderStatus,
      words: CUSTOMER_STATUS_WORDS.REQUESTED,
      promiseDate: null,
      originalPromiseDate: null,
      promiseMoved: false,
      movedLately: false,
      requestedDate: dayOrNull(request.requestedDate),
      pieces: { ordered: request.pieces, shipped: 0, open: request.pieces, closedShort: 0 },
      netAmount: asMoney('price', null as number | null),
      currency: request.currency,
      nextShipment: null,
      progressPercent: null as number | null,
      needsYou: tenant.yourOffer.has(request.id), // pg-s1 S1.3 (P3): a request's own state chip already says it; only our offer asks
    },
  }))
  // owr-s2-fl3: each draft a row — kind DRAFT, no customer status yet (status null), the Sheet's word "Draft", no number (D7: none before
  // its Send), no price — first in the order, as the Orders page shows the drafts; found as every row (`found`: its subject, its PO, or a
  // product of its lines). A row of OPEN and ALL only (DRAFT_CHIPS), counted in `count` and those chips; never in the sheet's band.
  const draftRows = read.drafts.map((draft) => ({
    sortKey: '',
    styles: draft.styleIds,
    officeNumber: null as string | null,
    row: {
      kind: 'DRAFT' as const,
      id: draft.id,
      customerRef: draft.customerRef,
      subject: draft.subject,
      number: null,
      yourNumber: null,
      orderedOn: null,
      status: null,
      words: { ...DRAFT_ROW_WORDS },
      promiseDate: null,
      originalPromiseDate: null,
      promiseMoved: false,
      movedLately: false,
      requestedDate: dayOrNull(draft.requestedDate),
      pieces: { ordered: draft.pieces, shipped: 0, open: draft.pieces, closedShort: 0 },
      netAmount: asMoney('price', null as number | null),
      currency: draft.currency,
      nextShipment: null,
      progressPercent: null as number | null,
      needsYou: false,
    },
  }))
  // N33: the bar keeps its rows first; the search, the chips, the page and the band stand under it (./bar.ts).
  const kept = await keptByBar(reader, asks, businessDate(now, zone), [...orderRows, ...requestRows, ...draftRows], (entry) => sheetBarRow(entry.row, entry.styles))
  const searched = kept.filter(found)
  const inChipRows = searched.filter((entry) => inChipOf(query.chip, entry.row))
  inChipRows.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || (a.officeNumber ?? '').localeCompare(b.officeNumber ?? ''))
  // owr-s2-23: a row of the page may carry its picture (pictures=true, below); a draft row of the sheet never asks for one.
  const page: ((typeof inChipRows)[number]['row'] & { picture?: RowPicture | null })[] = inChipRows.slice(query.offset, query.offset + query.limit).map((entry) => entry.row)
  if (query.progress === 'true' && tenant.shared) {
    for (const row of page.slice(0, PROGRESS_ROWS)) {
      if (row.kind !== 'ORDER' || !isStillToShip(row.status)) continue
      const lines = read.lines.filter((line) => line.orderId === row.id)
      row.progressPercent = (await progressFor(reader, row.id, lines, now)).shown.percent
    }
  }
  // owr-s2-23 (S4's ask; design prod.js:80): each row of the page with its picture, by the ONE order picture rule (./pictures.ts).
  if (query.pictures === 'true') await withPictures(app, request, page, now)
  return {
    answer: {
      asOf: toUtcIso(now),
      seesPrices: reader.seesPrices,
      chip: query.chip,
      // owr-s2-fl3: the drafts found count in OPEN and ALL (DRAFT_CHIPS) beside the status rule's counts.
      chips: chipCounts(searched.flatMap((entry) => (entry.row.status === null ? [] : [{ status: entry.row.status, movedLately: entry.row.movedLately }]))).map((chip) => ({ ...chip, count: chip.count + searched.filter((entry) => entry.row.status === null && inChipOf(chip.chip, entry.row)).length })),
      count: inChipRows.length,
      items: page,
      live: LIVE,
    },
    // pg-s1 S1.2: every row of the party, before the search and the chip (the sheet's band: a search never moves it).
    // N33: under the bar's term (a draft is never in the band).
    everyRow: kept.flatMap((entry) => (entry.row.kind === 'DRAFT' ? [] : [entry.row])),
  }
}

// ---- one order ------------------------------------------------------------------------------------------------------------------

/** Each line's pieces per size: ordered, shipped, open, closed short (sales/orders orderProgress over the partner's rows). */
export function progressOfLines(lines: readonly PortalLine[], shipped: readonly { lineId: string; size: string; quantity: number }[]): OrderProgress {
  return orderProgress({
    lines: lines.map((line) => ({ id: line.id, seq: line.seq, quantity: line.quantity, sizes: line.sizes.map(({ size, quantity }) => ({ size, quantity })) })),
    inWorkOrders: [],
    released: [],
    shipped,
    invoiced: [],
    closedShort: new Set(lines.filter((line) => line.closedShortQuantity !== null).map((line) => line.id)),
    takenOut: new Set(lines.filter((line) => line.takenOut).map((line) => line.id)), // s2-lines-tabs (R6): in no total
    fees: new Set(lines.filter((line) => line.kind === 'FEE').map((line) => line.id)), // next round 2026-12-18: a fee is no piece (the office's store.ts reads it so)
  })
}

// ── B-OM-005 (order money tab M3-B6, M1-S4) ──────────────────────────────────────────────────────────────────────────────────
/**
 * The money of the customer's own order: what its payments placed on each of its deposit requests (allocations less their
 * reversals: a part payment shows), and its still to pay by the office's one rule (sales/orders later-columns orderMoneyFactsOf,
 * factory-domain orderMoneyPartsOf: the order's gross less what is never billed, its credit notes' share and what is paid; a
 * cancelled order owes 0). Read in the tenant's scope for this one order only: never another customer's figure.
 */
async function portalMoneyOf(client: Parameters<typeof orderMoneyFactsOf>[0], order: { readonly id: string; readonly grossAmount: number; readonly status: string }, requestIds: readonly string[], counted: CountedOrder | null) {
  const lines = linesAsCounted(await client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, orderId: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true, vatAmount: true } }), counted)
  const facts = await orderMoneyFactsOf(client, [order.id], lines)
  const parts = orderMoneyPartsOf({ ...facts.factsOf({ id: order.id, grossAmount: order.grossAmount }), ...(order.status === 'CANCELLED' ? { status: 'CANCELLED' as const } : {}) })
  // Next round 2026-12-18 (A4): + `paid` — the ONE rule's own figure (the Money tab's), for the Overview's "paid". Next round (Q1 = A): +
  // `neverBilled` — the Money tab's NEVER_BILLED row (pieces closed short and credited charges; the page names each part by its lines), and
  // the charges the factory credited (the same lines the rule read), so each line can say so (`feeCredited`).
  const creditedFees = new Set(lines.filter((line) => line.kind === 'FEE' && line.feeCreditedAt !== null).map((line) => line.id))
  return { paidOn: await paidOnDeposits(client, requestIds), stillToPay: parts.balance, paid: parts.paid, neverBilled: parts.neverBilled, creditedFees, vat: facts.vatOf(order.id), charged: facts.chargedOf(order.id) }
}
// ── end B-OM-005 ──

export async function orderRecord(app: FastifyInstance, request: FastifyRequest, orderId: string, now: Date) {
  const reader = portalReader(app, request)
  const found = await partnerOrder(request, reader, orderId)
  const zone = await portalTimeZone(request)
  // N22 (session 6): what a designer sees of this order; prices the brand's Admin shared on it show in this answer only.
  const { sees, seesPrices } = await orderPrivacy(request, reader, { salesOrderId: found.id })
  // A price our own second person has not said yes to is not on the page: each line and every sum stand at the prices the customer knows.
  const counted = seesPrices ? ((await reader.inTenant((client) => countedPrices(client, [found.id]))).get(found.id) ?? null) : null
  const order = orderAsCounted(found, counted)
  const read = await request.withClient(async (client) => {
    const lines = linesAsCounted(await readLines(client, [order.id], { takenOut: true }), counted) // s2-lines-tabs (R6): the Lines tab shows them, closed
    const states = await readLineStates(client, order.id, lines) // s2-lines-tabs: the Status column
    const lineFiles = await readLineFiles(client, lines.map((line) => line.id), reader.seesPrices)
    const shipments = (await readShipments(client, [order.id])).filter((row) => SHOWN_SHIPMENT_STATUSES.includes(row.status))
    // B-OP-044: this order's own pieces only (a shared shipment carries another order's too).
    const shipped = await shippedPieces(client, shipments.filter((row) => hasLeft(row.status)).map((row) => row.id), [order.id])
    const deposits = await readDeposits(client, order.id)
    const profiles = await readProfiles(client, [...new Set(lines.flatMap((line) => (line.measurementProfileId ? [line.measurementProfileId] : [])))])
    const sent = (await requestSends(client, [order.id])).get(order.id) ?? null
    // owb- po1.4: its own columns and their values (the partner scope: the party's rows only).
    const ownColumns = (await ownColumnsOf(client, { orderIds: [order.id] })).get(order.id) ?? NO_OWN_COLUMNS
    // owb- po2 (S1 lead add): the subject of the request it was confirmed from (partner-readable; none: null).
    // owr-s2-2 (web C's ask): + its id — the customer's own Draft/Sent order it was confirmed from (the partner read: the party's own).
    // owr-s2-23: the ONE rule the list's ORDER rows say too (store.ts orderSubjects).
    const fromRequest = (await orderSubjects(client, [order.id])).get(order.id)
    // N16 (D1): the step set by hand the office showed this customer, if one stands (the partner role reads only those).
    const standing = (await standingStepsOf(client, [order.id], { customer: true })).get(order.id) ?? null
    // Next round 2026-12-18 (D3): its production row, if one stands (the partner's scope: its own rows only) — for `hasProduction`.
    const productionRow = await client.brandOrderProduction.findFirst({ where: { salesOrderId: order.id }, select: { salesOrderId: true } })
    return { lines, states, lineFiles, shipments, shipped, deposits, profiles, sent, ownColumns, subject: fromRequest?.subject ?? null, requestId: fromRequest?.requestId ?? null, standing, productionRow }
  })
  // owb- po1.5: its chosen picture (a file shared with the party: its type; none chosen: the first line's design).
  const picture = await pictureOf((work) => request.withClient(work), order.pictureFileId, order.pictureSetAt)
  const tenant = await reader.inTenant(async (client) => ({
    history: await orderHistory(client, order.id),
    names: await namesOf(client, [...new Set(read.lines.map((line) => line.styleId))], [...new Set([...read.lines.map((line) => line.colourwayId), ...askedColourwaysOf(read.states)])], reader.locale),
    said: await wordsSaidFor(client, read.lines, reader.locale),
    walledFiles: await contentWalledFor(client, reader.session.partyId, read.lineFiles.map((file) => file.id)), // s2-lines-tabs
    released: await firstRelease(client, read.lines.map((line) => line.id)),
    // B-PR-40: the customer's share level, in the answer (the old progress switch dropped).
    level: await shareLevelOf(client, reader.session.partyId),
    // ── B-OM-005: what is paid on each of its deposit requests, and the order's still to pay — the customer's own order (the
    // partner read found it), read in the tenant's scope, with the price grain only ──
    money: seesPrices ? await portalMoneyOf(client, order, read.deposits.map((row) => row.id), counted) : null,
    // owr-b-83 (F16, S6; prototype rec.js:118 / :372 / :378): each goods line's LEATHER by name — the ONE reader the office's order page and
    // the price read (pricing/agreed-or-list orderLineLeatherNames). The partner role cannot read option values: read here, in the tenant's
    // scope, for the order's own lines only (the partner read above found them). The name only, never its id; never a price.
    leathers: await orderLineLeatherNames(client, read.lines.filter((line) => line.kind !== 'FEE').map((line) => line.id), reader.locale),
  }))
  // owb-po-lms1: each goods line's small picture — read in the tenant's scope after the partner read found the order, through the
  // content wall (portalLinePictureFiles); the small previews presigned as the system (the change rules' way, B-SA-046d).
  const goods = read.lines.filter((line) => line.kind !== 'FEE')
  const pictureFiles = await reader.inTenant((client) => portalLinePictureFiles(client, reader.session.partyId, goods))
  const pictureAddresses = pictureFiles.size > 0 ? await smallAddresses(systemCallerOf(request)(reader.session.tenantId), [...pictureFiles.values()]) : new Map<string, { url: string; expiresAt: string }>()
  const linePicture = (line: { readonly kind: string; readonly styleId: string; readonly colourwayId: string }) => {
    const file = line.kind === 'FEE' ? undefined : pictureFiles.get(linePictureKey(line))
    return file ? { small: pictureAddresses.get(file.id) ?? null } : null
  }
  // owr-s2-1 P11 c (D3 a): each goods line's front + back pair in its colour (the same walls, ./line-pictures.ts).
  const pairs = await linePairsFor(reader.inTenant, systemCallerOf(request)(reader.session.tenantId), reader.session.partyId, goods)
  // s3-page (owner round 2026-12-17, Session 3 PR 2): who chose the picture (N9: its own people by name, else "The factory"), what it wrote
  // when it sent the order (N32), what waits and for whom (N14: its own asks; money only with the price right) — the party's own order.
  const page = await reader.inTenant(async (client) => ({
    ...(await pictureSetOf(client, 'portal', { type: 'SalesOrder', id: order.id, partyId: reader.session.partyId })),
    message: await messageOf(client, { door: 'portal', preview: reader.session.preview, actor: reader.actor }, { orderId: order.id, partyId: reader.session.partyId }),
    waits: waitsView((await orderWaitsOf(client, portalWaitsReader({ ...reader, partyId: reader.session.partyId }), { orderIds: [order.id] })).get(order.id)),
  }))
  const more = await recordMoreOf(reader, order, read.lines.map((line) => line.id), read.shipments, now)
  // owr-s1-p3 (FINISH PORTAL H5; P/rec.js waitingOf): the open returns and complaints of this order, by kind (who may read them).
  const openClaims = ((await claimsOf(reader, order)) ?? []).filter((claim) => claim.state === 'OPEN').map((claim) => claim.kind)
  // N16 (D1): the step shown — a hand step the office showed, as a plain word; its day on "Where your order is" is when it was set.
  const hand = handStepOf(order.status, read.standing)
  const handOn = (key: HandStep): BusinessDate | null => (hand === key && read.standing ? businessDate(read.standing.setAt, zone) : null)
  const status = statusOfOrder(order, read.shipments, hand)
  const left = read.shipments.filter((row) => hasLeft(row.status))
  const firstShipped = left.reduce<Date | null>((first, row) => (row.shippedAt && (first === null || row.shippedAt < first) ? row.shippedAt : first), null)
  const lastShipped = left.reduce<Date | null>((last, row) => (row.shippedAt && (last === null || row.shippedAt > last) ? row.shippedAt : last), null)
  const lastDelivered = left.reduce<Date | null>((last, row) => (row.deliveredAt && (last === null || row.deliveredAt > last) ? row.deliveredAt : last), null)
  const reachedOn = (key: string): BusinessDate | null => {
    const at = tenant.history.reached.get(key)
    return at ? businessDate(at, zone) : null
  }
  const promiseDate = saidPromise(order.status, order.promiseDate)
  const said = promiseSaidOf(order, tenant.history)
  const originalPromiseDate = said.first
  const milestones = milestonesOf({
    status,
    requestedOn: read.sent ? businessDate(read.sent, zone) : dayOf(order.orderDate),
    // B-TH-006 (L2-G06): an order that waited for our yes was confirmed on the day of the yes (none while it waits, none
    // when it was cancelled waiting), never on its order date.
    confirmedOn: tenant.history.reached.has('PENDING_APPROVAL') ? reachedOn('CONFIRMED') : dayOf(order.orderDate),
    productionOn: handOn('IN_PRODUCTION') ?? reachedOn('IN_PRODUCTION') ?? (tenant.released ? businessDate(tenant.released, zone) : null),
    readyOn: handOn('READY') ?? reachedOn('READY'),
    firstShippedOn: handOn('SHIPPED') ?? (firstShipped ? businessDate(firstShipped, zone) : null),
    allShippedOn: handOn('SHIPPED') ?? reachedOn('SHIPPED') ?? (status === 'SHIPPED' || status === 'DELIVERED' ? (lastShipped ? businessDate(lastShipped, zone) : null) : null),
    deliveredOn: handOn('DELIVERED') ?? (status === 'DELIVERED' && lastDelivered ? businessDate(lastDelivered, zone) : null),
    promiseDate,
  })
  const seqOf = new Map(read.lines.map((line) => [line.id, line.seq]))
  /** owr-b-83 (F16, S6): a goods line's leather by name only (its option id stays with the office). */
  const materialOf = (lineId: string): { name: string } | null => {
    const leather = tenant.leathers.get(lineId)
    return leather ? { name: leather.name } : null
  }
  const progress = progressOfLines(read.lines, read.shipped)
  const profiles = new Map(read.profiles.map((row) => [row.id, row]))
  const lines = read.lines.map((line) => {
    const style = tenant.names.styles.get(line.styleId)
    const colourway = tenant.names.colourways.get(line.colourwayId)
    const range = style?.sizes ?? []
    const place = (size: string | null) => (size === null || range.indexOf(size) === -1 ? range.length : range.indexOf(size))
    const rows = progress.rows.filter((row) => row.lineId === line.id).sort((a, b) => place(a.size) - place(b.size) || (a.size ?? '').localeCompare(b.size ?? ''))
    const priceOf = (size: string | null) => text(line.sizes.find((entry) => entry.size === size)?.unitPrice ?? null)
    const profile = line.measurementProfileId ? profiles.get(line.measurementProfileId) : undefined
    const totals = progress.lines.find((entry) => entry.lineId === line.id)!
    return {
      // s2-grid (D8): the line's own delivery address and its address-book entry (null: as the order); N22: masked below for a designer
      // (brand-privacy/mask.ts); never on a print paper or the floor.
      shipTo: (line.shipTo ?? null) as LineShipTo | null,
      shipToAddressId: line.shipToAddressId,
      // s2-lines-tabs: the Status column with the values asked (its address asked is masked with the line's own), the customer's own words.
      status: lineStateView(read.states.get(line.id), 'customer', tenant.names.colourways),
      customerNote: line.customerNote,
      materialText: line.materialText,
      sizeText: line.sizeText,
      filesCount: read.lineFiles.filter((file) => file.recordId === line.id && !tenant.walledFiles.has(file.id)).length,
      id: line.id,
      seq: line.seq,
      kind: line.kind,
      // Session 2 PR 4: + the product's id, as the customer's own choice of products names it (the Lines grid finds its colours and sizes by it).
      style: style ? { id: line.styleId, code: style.code, name: style.name } : null,
      colourway: colourway ? { code: colourway.code, name: colourway.name } : null,
      material: materialOf(line.id), // owr-b-83 (F16, S6): null = not decided yet
      description: tenant.said(line),
      measurement: profile ? { riderName: profile.riderName, revision: profile.revision } : null,
      baseSize: line.baseSize,
      quantity: line.quantity,
      unitPrice: asMoney('price', text(line.unitPrice)!),
      netAmount: asMoney('price', line.netAmount),
      vatAmount: asMoney('price', line.vatAmount),
      requestedDate: dayOrNull(line.requestedDate),
      promiseDate: saidPromise(order.status, line.promiseDate),
      closedShort: line.closedShortQuantity === null ? null : { quantity: line.closedShortQuantity, on: line.closedShortAt ? businessDate(line.closedShortAt, zone) : null },
      takenOut: line.takenOut, // s2-lines-tabs (R6)
      sizes: rows.map((row) => ({ size: row.size, ordered: row.ordered, shipped: row.shipped, open: row.toShip, closedShort: row.closedShort, unitPrice: asMoney('price', priceOf(row.size)) })),
      pieces: { ordered: totals.ordered, shipped: totals.shipped, open: totals.toShip },
      // owr-s1-ordwait (FINISH PORTAL H5 + H6 on the ORDER; P rec.js:508, :521, files.js:31): the pieces whose sizes come later (S2's ONE
      // rule: the count less the size rows) — counts, not money; and S4's "price to follow" mark, ONLY for a reader who sees prices.
      piecesToFollow: piecesToFollow({ kind: line.kind, quantity: line.quantity, sizes: line.sizes }),
      priceToFollow: asMoney('price', line.priceToFollow), // owr-s1-fx17: the price grain — the money filter drops it without prices
      feeCredited: asMoney('price', tenant.money?.creditedFees.has(line.id) ?? false), // next round Q1 = A: "Cancelled charges", price grain
      picture: linePicture(line), // owb-po-lms1
      mockup: more.mockupOf.get(line.id) ?? null, // owb-po-lms1; owr-s2-9c: + fileId
      pictures: line.kind === 'FEE' ? null : (pairs.get(line.id) ?? null), // owr-s2-1 P11 c
    }
  }).map((line) => lineAddressFor(line, sees)) // N22
  return {
    asOf: toUtcIso(now),
    seesPrices,
    order: {
      lineLayout: layoutView(order.lineLayout), // s2-grid (D4): the lines grid's layout of the order
      id: order.id,
      customerRef: order.customerRef,
      subject: read.subject, // owb- po2 (S1 lead add)
      requestId: read.requestId, // owr-s2-2 (web C's ask, P3)
      designApproval: more.designApproval, // owr-s2-2 (web C's ask, P5)
      designApproved: more.designApproved,
      approvedDesigns: more.approvedDesigns,
      firstPiece: more.firstPiece,
      designWaitsFor: more.designWaitsFor,
      // owb-po-lms1 (web B's ask): the design waiting for the customer, the order it remakes, the ship way.
      design: more.design,
      remakeOf: more.remakeOf,
      delivery: more.delivery,
      labelWaits: more.labelWaits, // owr-s1-p3 (FINISH PORTAL H5)
      openClaims, // owr-s1-p3 (FINISH PORTAL H5)
      // pp-s s.1 (O3-W1, plan §0.5 "counts do not leak"): no office series — the customer reads its own number only.
      yourNumber: customerNumberOf('ORDER', order.customerSeq),
      status,
      words: CUSTOMER_STATUS_WORDS[status],
      orderDate: dayOf(order.orderDate),
      requestedDate: dayOrNull(order.requestedDate),
      promiseDate,
      originalPromiseDate,
      promiseMoved: originalPromiseDate !== null && promiseDate !== originalPromiseDate,
      currency: order.currency,
      language: order.language,
      shipTo: addressFor(order.shipTo as Record<string, unknown> | null, sees) as Record<string, unknown> | null, // owr-s2-ov3 (BLOCKS A18): null — the delivery address is to follow; N22: the marker for a designer
      paymentTerms: order.paymentTerms,
      noWithdrawal: order.noWithdrawal,
      depositRequired: order.depositRequired,
      // What its invoices ask beside its lines (transport, a change's fee) is in the total, as on the Money tab.
      netAmount: asMoney('price', order.netAmount + (tenant.money?.charged.net ?? 0)),
      // An order without tax details: its invoices add the VAT.
      vatAmount: asMoney('price', order.vatAmount + (tenant.money ? tenant.money.vat.invoiced + tenant.money.charged.gross - tenant.money.charged.net : 0)),
      grossAmount: asMoney('price', order.grossAmount + (tenant.money ? tenant.money.vat.invoiced + tenant.money.charged.gross : 0)),
      vatLater: tenant.money ? tenant.money.vat.later : order.taxMode === null,
      reconfirmNeeded: order.reapprovalNeededAt !== null,
      cancelledOn: order.status === 'CANCELLED' && order.closedAt ? businessDate(order.closedAt, zone) : null,
      version: order.version,
      stillToPay: asMoney('price', tenant.money?.stillToPay ?? null), // B-OM-005
      paid: asMoney('price', tenant.money?.paid ?? null), // next round A4: what was paid (never total − still to pay)
      neverBilled: asMoney('price', tenant.money?.neverBilled ?? null), // next round Q1 = A: what was cancelled (pieces, credited charges), under the agreed total
    },
    milestones,
    promiseHistory: customerPromiseHistory(said.moves, (lineId) => seqOf.get(lineId), zone).map((move) => ({ ...move, lines: [...move.lines] })),
    deposits: read.deposits.map((row) => ({ id: row.id, kind: row.kind, status: row.status, amount: asMoney('price', row.amount), currency: row.currency, dueDate: dayOf(row.dueDate), paidAt: row.paidAt ? toUtcIso(row.paidAt) : null, /* B-OM-005 */ paidAmount: asMoney('price', tenant.money?.paidOn.get(row.id) ?? 0) })),
    lines,
    pieces: { ordered: progress.totals.ordered, shipped: progress.totals.shipped, open: progress.totals.toShip, closedShort: progress.totals.closedShort },
    productionLevel: tenant.level,
    // Next round 2026-12-18 (D3): whether GET /portal/production/:orderId answers this order (the ONE rule of its 404), after the partner read.
    hasProduction: hasProductionPart(order.status, read.productionRow),
    shipments: { shown: read.shipments.length, onTheWay: read.shipments.filter((row) => isOnTheWay(row.status)).length },
    ownColumns: read.ownColumns, // owb- po1.4
    picture, // owb- po1.5
    ...page, // s3-page (N9, N32, N14)
    live: LIVE,
  }
}

// ---- owb-po-lms1 (LOOK MATCH, web B's ask for the order page) -----------------------------------------------------------------
type ShipWay = 'ALONE' | 'TOGETHER' | 'WAREHOUSE'

/**
 * What the order page draws beside the record, read in the tenant's scope for THIS party's order only (the partner read found it);
 * never an office person, series or note, no price:
 *   design     WAITING_YOU while an ARTWORK or PROOF approval (approvals-out, owb-b8's design kinds) on the order or one of its
 *              lines is OPEN and the person reads approvals (portal.approvals.view); else (owr-s2-1 P4) HELP while the customer's
 *              Factory designer (or backup) follows the order or the request it came from and its newest design approval is not
 *              approved (../orders/designer-helps.ts, the office sheet's "With the designer"; a yes/no, never a name); else null.
 *   mockupOf   per line: its newest artwork file the customer may open (ARTWORK, shared with the party, available, the content
 *              wall, a priced one only with prices): its name and pages — no page count is stored, so 1. owr-s2-9c: + its fileId
 *              ("Open big": the portal opens it through the files' own routes and walls).
 *   remakeOf   the past order a reorder copied (its Draft/Sent order of source REORDER: its lines' sourceOrderLineId → their order,
 *              the party's own, the most named), else the order a return's remake replaces (the office sheet's own rule:
 *              ReturnAuthorisation.replacementOrderId), by the customer's own number; null: none. owr-s2-1: the ONE rule is
 *              ./remakes.ts (the sheet's rows read it too).
 *   delivery   the ship way of its shipments shown to the customer (design § 7 "three ways"): WAREHOUSE when one goes through our
 *              warehouse (S3's legs, atWarehouseOf), TOGETHER when one carries another order of the customer (B-OP-044), else
 *              ALONE; no shipment yet: null.
 */
async function recordMoreOf(reader: ReturnType<typeof portalReader>, order: { readonly id: string; readonly companyId: string }, lineIds: readonly string[], shipments: readonly { readonly id: string; readonly salesOrderId: string }[], now: Date) {
  const partyId = reader.session.partyId
  const readsApprovals = can(reader.actor, PORTAL_APPROVALS_VIEW, { companyId: order.companyId, partyId })
  return reader.inTenant(async (client) => {
    const onLines = lineIds.length > 0 ? [{ recordType: 'SalesOrderLine', recordId: { in: [...lineIds] } }] : []
    // owr-s1-r5-2: + the artwork asked on the Draft / Sent order it was confirmed from (../orders/design-records.ts, read through).
    const fromRequest = readsApprovals ? carriedWhere(await carriedRequestsOf(client, [order.id])) : null
    // owr-s2-2 (web C's ask, P5): the oldest design approval that waits for this person — its id for the design window (this party's).
    const designAsks = readsApprovals ? await client.approvalRequest.findMany({ where: { partyId, status: 'OPEN', answerHolds: { none: { state: 'WAITING' } }, kind: { in: ['ARTWORK', 'PROOF'] }, OR: [{ recordType: 'SalesOrder', recordId: order.id }, ...onLines, ...(fromRequest ? [fromRequest] : [])] }, select: { id: true, kind: true, status: true, createdAt: true, recordType: true, recordId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : []
    const changed = await openAboutBefore(client, designAsks)
    const waitingApproval = designAsks.find((ask) => !changed.has(ask.id)) ?? null
    const waiting = waitingApproval ? 1 : 0
    // Their yes is given and still in its seconds of Undo, or it stands: nobody works on the design, and no help with it is offered.
    const answered = readsApprovals && waiting === 0 && (await client.approvalRequest.count({ where: { partyId, status: 'OPEN', answerHolds: { some: { state: 'WAITING', decision: { in: ['APPROVED', 'APPROVED_WITH_CHANGES'] } } }, kind: { in: ['ARTWORK', 'PROOF'] }, OR: [{ recordType: 'SalesOrder', recordId: order.id }, ...onLines, ...(fromRequest ? [fromRequest] : [])] } })) > 0
    const designApproved = waiting === 0 && (answered || (await designApprovedOf(client, [order.id])).has(order.id))
    // What they said yes to, for a line without a design of its own (./approved-designs.ts).
    const approvedDesigns = designApproved && readsApprovals ? await approvedPagesOf(client, partyId, order.id, await approvedDesignsOf(client, partyId, order.id), reader.seesPrices) : []
    // Who may only look reads whose yes it waits for, never "your approval".
    const place = { companyId: order.companyId, partyId }
    const designWaitsFor = waiting === 0 || can(reader.actor, PORTAL_APPROVE, place) ? null : (await partyReaders(client, reader.session.tenantId, partyId, order.companyId, now)).filter((person) => can(person.actor, PORTAL_APPROVE, place)).map((person) => person.displayName)
    const mockupOf = await lineMockupsOf(client, partyId, lineIds, reader.seesPrices) // owr-s4-f2b: the ONE rule (./line-mockups.ts)
    // owr-s2-1: the remake rule in ONE place (./remakes.ts; the sheet's rows read it too).
    const remake = (await remakesOf(client, partyId, { orderIds: [order.id], requestIds: [] })).get(order.id) ?? null
    // owr-s2-1 P4: the customer's Factory designer helps (the office sheet's rule) — only when no design waits for the person.
    const fromRequests = waiting > 0 ? [] : await client.portalOrderRequest.findMany({ where: { salesOrderId: order.id, partyId }, select: { id: true } })
    const own = { id: order.id, partyId, orderId: order.id, requestIds: fromRequests.map((row) => row.id) }
    const helps = waiting > 0 || designApproved ? false : (await designerHelpsOf(client, [own])).has(order.id)
    const asked = waiting === 0 && !helps && (await graphicsHelpWaiting(client, [own])).has(order.id) // the customer asked: the office has it
    const legs = shipments.length > 0 ? await atWarehouseOf(client, { partyId, shipmentIds: shipments.map((row) => row.id) }) : new Map()
    const carried = shipments.length > 0 ? await orderIdsOfShipments(client, shipments.map((row) => ({ id: row.id, salesOrderId: row.salesOrderId }))) : new Map<string, string[]>()
    const delivery: ShipWay | null = shipments.length === 0 ? null : legs.size > 0 ? 'WAREHOUSE' : [...carried.values()].some((ids) => ids.some((id) => id !== order.id)) ? 'TOGETHER' : 'ALONE'
    // owr-s1-p3 (FINISH PORTAL H5; P/rec.js waitingOf 'Send us the shipping label'): its shipments at the warehouse that wait for the label.
    const labelWaits = [...legs.values()].filter((leg) => waitsForLabel(leg)).length
    return {
      design: waiting > 0 ? ('WAITING_YOU' as const) : helps ? ('HELP' as const) : asked ? ('ASKED' as const) : null,
      designApproval: waitingApproval ? { requestId: waitingApproval.id } : null, // owr-s2-2
      designApproved,
      approvedDesigns,
      firstPiece: await orderFirstPiece(client, order.id),
      designWaitsFor,
      mockupOf,
      remakeOf: remake,
      delivery,
      labelWaits, // owr-s1-p3
    }
  })
}
// ---- end owb-po-lms1
