import type { Prisma } from '@nexus/factory-db'
import { saidInOne, ConflictError, ForbiddenError, InvalidStateError, inWords, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { ORDER_STOP_WORDS } from '@nexus/factory-domain/sales/orders/order-stops' // owr-s2-ov3 (BLOCKS A18)
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { serverClock } from '../../../core/time'
import { zoneOf } from '../ddt/store'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { addressUseProblem } from '@nexus/factory-domain/parties/address-approval'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { waitsForCreditOnly } from '@nexus/factory-domain/shipping/holds/holds'
import { carrierNameFor } from '@nexus/factory-domain/shipping/labels/labels'
import { lineProblems, lineQuantityProblems, shipmentMachine, type ShipmentStatus, type TransportBy } from '@nexus/factory-domain/shipping/shipments'
// B-OP-040 (order page N6, lines-derived): several orders of one customer (on since B-OP-047).
import { joinProblems, type JoinShipment } from '@nexus/factory-domain/shipping/shipments'
import { withdrawCreditAsk } from '../../sales/credit/check'
import { ordersTakeShipTo, type FollowingOrders } from '../../sales/orders/takes-ship-to'
import { piecesOf } from '@nexus/factory-domain/shipping/holds/covers'
import { putOnInCommand, takenOffInCommand } from '../holds/more-goods'
import { billedOfWithoutDdt, billedWithoutDdt } from '../../invoicing/from-shipment/without-ddt'
import { joinShipmentFacts } from './joining'
import { joinOrderOf, joinOrdersOf, orderRefsOfShipment, orderRefsOfShipments, ordersChanged, ordersOfShipment, shipmentsOfOrderWhere } from './orders-of'
import { repairCellWords } from '@nexus/factory-domain/shipping/shipments/backorder'
import { transportModeProblems, type TransportMode } from '@nexus/factory-domain/shipping/shipments/transport'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { trackingPageOf } from '@nexus/factory-domain/shipping/labels/tracking'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { assertMay, assertMayPlan, mayOn, mayPlanShipments, officeContextOf } from '../access'
import { draftLabelsDue, settleBoxes } from '../cartons/store'
import { movedLabelsDue, sameKept } from '../mark-values/store'
import { lockCells, mayShipUnreleased, releaseCap, releasedOnLines, tenantOf, type ReleaseCap } from '../cells'
import { leavingFrom } from '../customs/facts'
import { contentsView, headerView, lockedStatus, readShipment, shipmentFacts, type ShipmentHeader } from '../store'
import { assertOrderCaps, capRequestsOf } from './backorder'
import { shipmentBarWhere } from './filters' // N33
import { freightView } from './freight'
// owb- (order workflow, S3 ss1 step 1.2): our warehouse first.
import { legOf, planLegInCommand, refusedLeg, warehouseDestinationOf } from '../warehouse-leg/store'
import { leavingWarningsOf } from '../warehouse-leg/payment' // owr-s3-4: paymentDue on the shipment read
// owr-s3-1 (Deliver directly): an order the brand sends straight to its own customer ships to the delivery copy it put on the order.
import { openDeliveryOfOrder } from '../../brand-book/orders'
import { legStateOf } from '@nexus/factory-domain/shipping/warehouse-leg/rules'
import { newLabelsOf, newLabelView } from '../warehouse-leg/new-labels'
import { shipToOfDelivery } from '../deliver-to'
import { twinNamesOf } from '../twin-names'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The office's shipments (B-W1-46; LOG-001, LOG-002, LOG-039, GAP-002; A2 SCR-066, SCR-067): plan a DRAFT shipment
 * from a sales order's released garments, change its lines (only while a DRAFT) and delivery details, cancel it. Every
 * write is one command() on the Shipment record: its version is the edit-conflict guard and its bump locks the row
 * first, then the cells' shipping locks are taken, sorted (the triggers' order), and what can ship is read under them
 * (cells.ts). Leaving (SHIPPED, with its DDT) is B-W1-47's; labels and tracking B-W1-48's.
 */

// ---- reading ------------------------------------------------------------------------------------------------------

/** The packings before the one that stands: each time it was packed, and opened again after. */
async function openedAgainOf(db: CommandTx, shipmentId: string): Promise<{ packedAt: string | null; at: string }[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: { in: ['shipping.packShipment', 'shipping.unpackShipment'] } }, select: { action: true, at: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  let packedAt: string | null = null
  return rows.flatMap((row) => {
    if (row.action === 'shipping.packShipment') {
      packedAt = toUtcIso(row.at)
      return []
    }
    const before = packedAt
    packedAt = null
    return [{ packedAt: before, at: toUtcIso(row.at) }]
  })
}

/** Each time a leaving was taken back, with the day it had left and why: the page's history says it, the shipment itself shows nothing of it any more. */
async function cameBackOf(db: CommandTx, shipmentId: string): Promise<{ at: string; leftAt: string | null; reason: string | null }[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: 'shipping.shipUndone' }, select: { at: true, before: true, reason: true }, orderBy: { at: 'desc' }, take: 20 })
  return rows.map((row) => ({ at: toUtcIso(row.at), leftAt: (row.before as { shippedAt?: string | null } | null)?.shippedAt ?? null, reason: row.reason }))
}

/** The day a note says, when that is not today at the site; null: it says today. */
function otherDay(noted: Date, zone: string | null): string | null {
  const date = noted.toISOString().slice(0, 10)
  return date === businessDate(serverClock.now(), zone || BUSINESS_TIME_ZONE) ? null : date
}
async function noteDayOf(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'siteId'>): Promise<string | null> {
  const live = await db.ddt.findFirst({ where: { shipmentId: shipment.id, cancellations: { none: {} } }, select: { documentDate: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }] })
  return live ? otherDay(live.documentDate, await zoneOf(db, shipment.siteId)) : null
}

/** The office's shipment record: header, order, party and contents (inside a command or in a scoped client). */
export async function shipmentDetail(db: CommandTx, shipment: ShipmentHeader) {
  // One query after another (B-W2a-48): a transaction's client has one connection.
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { number: true, customerRef: true, status: true } })
  // B-OP-041 (N6): every order it carries (its lines' orders), the first first.
  const orders = await orderRefsOfShipment(db, shipment)
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { code: true, legalName: true } })
  const contents = await contentsView(db, shipment.id)
  // F-OP-121 (lead addition): each line's order, for the office only (contentsView is the floor's too: never there).
  const lineOrders = contents.lines.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: [...new Set(contents.lines.map((line) => line.salesOrderLineId))] } }, select: { id: true, orderId: true } }) : []
  const orderOfLine = new Map(lineOrders.map((row) => [row.id, row.orderId]))
  // B-W2a-48: the freight charged (money.price) and the intra-EU transport evidence's state; office reads only.
  const freight = await freightView(db, shipment)
  // B-OP-032 (order page N5): where it was made (the office reads it; the floor never runs this read) and its paper DDT.
  const evidence = await db.shipment.findUnique({ where: { id: shipment.id }, select: { transportEvidence: true, transportEvidenceAt: true, transportMode: true, origin: true, externalDdtNumber: true, externalDdtDate: true } })
  const leavingAsks = shipment.status === 'DRAFT' || shipment.status === 'PACKED' ? await leavingWarningsOf(db, shipment, { toOurWarehouse: (await legOf(db, shipment.id)) !== null }) : []
  return {
    ...headerView(shipment),
    party: party ?? { code: '', legalName: '' },
    salesOrder: { number: order?.number ?? '', customerRef: order?.customerRef ?? null, status: order?.status ?? '' },
    salesOrders: orders.map((row) => ({ id: row.id, number: row.number, customerRef: row.customerRef, status: row.status })), // B-OP-041
    ...contents,
    lines: contents.lines.map((line) => ({ ...line, salesOrderId: orderOfLine.get(line.salesOrderLineId) ?? shipment.salesOrderId })), // F-OP-121
    typedTrackingNumbers: await typedNumbersOf(db, shipment.id),
    leavesFrom: (await leavingFrom(db, shipment.siteId)).from,
    invoiceTravels: !shipment.ddtRequired && (await billedWithoutDdt(db, shipment.id)),
    noteDay: shipment.status === 'PACKED' ? await noteDayOf(db, shipment) : null,
    cameBack: await cameBackOf(db, shipment.id),
    openedAgain: await openedAgainOf(db, shipment.id),
    ...(shipment.status === 'CANCELLED' ? {} : { releasedGarments: await releasedOnLines(db, contents.lines) }),
    freight,
    transportEvidence: { status: evidence?.transportEvidence ?? 'NOT_NEEDED', completedAt: evidence?.transportEvidenceAt ? toUtcIso(evidence.transportEvidenceAt) : null },
    // B-W2b-19 (Intrastat): the mode of transport the office recorded (null: not recorded).
    transportMode: evidence?.transportMode ?? null,
    // B-OP-032 (N5): NEXUS, or ELSEWHERE (recorded as made outside Nexus) with the paper DDT it left with (null: none, or an
    // immediate invoice travelled instead).
    origin: evidence?.origin ?? 'NEXUS',
    externalDdt: evidence?.externalDdtNumber && evidence.externalDdtDate ? { number: evidence.externalDdtNumber, date: evidence.externalDdtDate.toISOString().slice(0, 10) } : null,
    // owr-s3-4 (W2's ask f): the yellow line of the shipment window before Ship it — the same rule Ship it warns with.
    paymentDue: leavingAsks.includes('PAYMENT_DUE_AT_SHIP'),
    leavingAsks,
  }
}

/** The numbers a person typed to follow it by: the shipment's, then its boxes' (the first three). */
async function typedNumbersOf(db: CommandTx, shipmentId: string): Promise<string[]> {
  const row = await db.shipment.findUnique({ where: { id: shipmentId }, select: { manualTrackingNumber: true, parcels: { select: { manualTrackingNumber: true }, orderBy: { seq: 'asc' } } } })
  return [row?.manualTrackingNumber, ...(row?.parcels ?? []).map((parcel) => parcel.manualTrackingNumber)].filter((number): number is string => Boolean(number)).slice(0, 3)
}

export type ShipmentDetail = Awaited<ReturnType<typeof shipmentDetail>>

/** The shipment the office may see (else 404) and act on with `permission` (else 403). */
export async function officeShipment(caller: CommandCaller, shipmentId: string, permission: Permission = SHIPPING_VIEW): Promise<ShipmentHeader> {
  const context = officeContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_VIEW, permission, shipment)
  return shipment!
}

/**
 * owb- (order workflow, S3 ss1 step 1.1; settle L3): the shipment the office may see (else 404) and PLAN (shipping.plan or
 * shipping.manage: ../access.ts mayPlanShipments; else 403) — its lines, delivery details, cancelling, move, merge, take off, split.
 */
export async function shipmentToPlan(caller: CommandCaller, shipmentId: string): Promise<ShipmentHeader> {
  const context = officeContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMayPlan(context, shipment)
  return shipment
}

export async function getShipment(caller: CommandCaller, shipmentId: string): Promise<{ shipment: ShipmentDetail }> {
  const shipment = await officeShipment(caller, shipmentId)
  return { shipment: await caller.withClient((client) => shipmentDetail(client, shipment)) }
}

export interface ListShipmentsQuery {
  readonly status?: ShipmentStatus | undefined
  readonly open?: 'true' | 'false' | undefined
  readonly q?: string | undefined
  readonly siteId?: string | undefined
  readonly salesOrderId?: string | undefined
  readonly partyId?: string | undefined
  /** B-W2a-48 (LOG-090): the transport evidence's state; `open` = AWAITED or PARTIAL (what is still to collect). */
  readonly evidence?: 'NOT_NEEDED' | 'AWAITED' | 'PARTIAL' | 'COMPLETE' | 'open' | undefined
  /** N33: the filter bar. */
  readonly f?: string | undefined
  /** N33, the Export file: the shipments with an open tracking problem; the shipments of a queue worked out in code. */
  readonly problem?: boolean | undefined
  readonly ids?: readonly string[] | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/** The shipments the caller may see (its companies, sites and parties), newest first, with SCR-066's filters. */
export async function listShipments(caller: CommandCaller, query: ListShipmentsQuery) {
  const context = officeContextOf(caller)
  const where: Prisma.ShipmentWhereInput = {
    AND: [
      scopeWhere(actorOf(context), SHIPPING_VIEW, { company: 'companyId', site: 'siteId', party: 'partyId' }) as Prisma.ShipmentWhereInput,
      await shipmentBarWhere(caller, query.f),
      query.problem ? { trackingExceptions: { some: { resolvedAt: null } } } : {},
      query.ids ? { id: { in: [...query.ids] } } : {},
      query.status ? { status: query.status } : {},
      query.open === 'true' ? { status: { in: ['DRAFT', 'PACKED'] } } : query.open === 'false' ? { status: { notIn: ['DRAFT', 'PACKED'] } } : {},
      query.q
        ? {
            OR: [
              { number: { contains: query.q, mode: 'insensitive' } },
              { salesOrder: { number: { contains: query.q, mode: 'insensitive' } } },
              { salesOrder: { customerRef: { contains: query.q, mode: 'insensitive' } } },
              { salesOrder: { party: { legalName: { contains: query.q, mode: 'insensitive' } } } },
              { parcels: { some: { trackingNumber: { contains: query.q, mode: 'insensitive' } } } },
              // B-OP-041 (N6): the number or PO of any order it carries (its lines' orders; the customer is the shipment's).
              { lines: { some: { salesOrderLine: { order: { number: { contains: query.q, mode: 'insensitive' } } } } } },
              { lines: { some: { salesOrderLine: { order: { customerRef: { contains: query.q, mode: 'insensitive' } } } } } },
            ],
          }
        : {},
      query.siteId ? { siteId: query.siteId } : {},
      // B-OP-041: an order's shipments are those made for it and those that carry its garments.
      query.salesOrderId ? shipmentsOfOrderWhere(query.salesOrderId) : {},
      query.partyId ? { partyId: query.partyId } : {},
      query.evidence === 'open' ? { transportEvidence: { in: ['AWAITED', 'PARTIAL'] } } : query.evidence ? { transportEvidence: query.evidence } : {},
      query.cursor ? { id: { lt: query.cursor } } : {},
    ],
  }
  const rows = await caller.withClient((client) =>
    client.shipment.findMany({
      where,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      select: {
        id: true,
        number: true,
        status: true,
        version: true,
        companyId: true,
        siteId: true,
        partyId: true,
        salesOrderId: true,
        transportBy: true,
        carrierCode: true,
        carrierName: true,
        serviceCode: true,
        shipTo: true,
        packedAt: true,
        shippedAt: true,
        cancelledAt: true,
        createdAt: true,
        // B-W2a-48: the freight charged (money.price in the answer) and the transport evidence's state.
        freightCharge: true,
        transportEvidence: true,
        manualTrackingNumber: true, // B-OS-023 (an office list)
        manualTrackingUrl: true,
        // The package a customer asked for that it carries, and whether a delivery note travels with it (the Shipping page's rows).
        ddtRequired: true,
        package: { select: { id: true, customerSeq: true } },
        salesOrder: { select: { number: true, currency: true, party: { select: { legalName: true, tradeName: true } } } },
        // owr-s3-fin2 (finish audit rows 24, 25; prototype ship.js:136-140 shRow): a hold in force, where it goes, its dates
        holds: { where: { releasedAt: null }, select: { reason: true, placedById: true } },
        warehouseLeg: { select: { arrivedAt: true, forwardedAt: true, warehouse: { select: { name: true } } } },
        warehouseParts: { where: { takenBackAt: null }, select: { id: true }, take: 1 },
        shipToAddressId: true,
        deliveredAt: true,
        expectedDeliveryAt: true,
        lines: { select: { quantity: true } },
        parcels: { select: { seq: true, grossWeightKg: true, trackingNumber: true, trackingUrl: true, labelledAt: true, /* B-OS-023 */ manualTrackingNumber: true }, orderBy: { seq: 'asc' } },
        ddts: { where: { cancellations: { none: {} } }, select: { id: true, number: true, documentDate: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], take: 1 },
        site: { select: { timezone: true } },
      },
    }),
  )
  const page = rows.slice(0, query.limit)
  // B-OP-041: every order each shipment carries, the first first (one query for the page).
  const ordersOf = await caller.withClient((client) => orderRefsOfShipments(client, page))
  const twins = await caller.withClient((client) => twinNamesOf(client, page.map((row) => row.partyId)))
  // owr-s3-fin2 (finish audit row 25; ship.js:56 destWord "Directly to X"): a shipment that goes straight to the brand's own customer —
  // no warehouse leg, no address named by the office, and its order carries an open delivery address (the create's own rule).
  const directOrders = await caller.withClient(async (client) => {
    const asked = [...new Set(page.filter((row) => row.warehouseLeg === null && row.shipToAddressId === null).map((row) => row.salesOrderId))]
    if (asked.length === 0) return new Set<string>()
    const own = await client.orderDeliverTo.findMany({ where: { recordType: 'SalesOrder', recordId: { in: asked }, endedAt: null }, select: { recordId: true } })
    const requests = await client.portalOrderRequest.findMany({ where: { salesOrderId: { in: asked } }, select: { id: true, salesOrderId: true } })
    const viaRequest = requests.length === 0 ? [] : await client.orderDeliverTo.findMany({ where: { recordType: 'PortalOrderRequest', recordId: { in: requests.map((row) => row.id) }, endedAt: null }, select: { recordId: true } })
    const orderOfRequest = new Map(requests.map((row) => [row.id, row.salesOrderId]))
    return new Set([...own.map((row) => row.recordId), ...viaRequest.map((row) => orderOfRequest.get(row.recordId) ?? '')])
  })
  // The country each site's boxes leave from: whether a shipment crosses a customs border is asked of it, never of Italy.
  const from = new Map<string, string>()
  await caller.withClient(async (client) => {
    for (const siteId of new Set(page.map((row) => row.siteId))) from.set(siteId, (await leavingFrom(client, siteId)).from)
  })
  // Sent on from our warehouse to the customer: the boxes whose new label did not come out.
  const newLabels = await caller.withClient((client) => newLabelsOf(client, page.filter((row) => row.status === 'SHIPPED' && row.warehouseLeg?.forwardedAt)))
  // Goods that travel with their invoice instead of a note: once they left, the invoice keeps them out.
  const billed = await caller.withClient((client) => billedOfWithoutDdt(client, page.flatMap((row) => (!row.ddtRequired && (row.status === 'PACKED' || row.status === 'SHIPPED') ? [row.id] : []))))
  const at = (value: Date | null) => (value ? toUtcIso(value) : null)
  const place = (shipTo: unknown) => {
    const value = shipTo && typeof shipTo === 'object' ? (shipTo as Record<string, unknown>) : {}
    // B-W2b-GF2: the postal code too (with the town it tells a special fiscal territory apart: the Export column).
    return { city: typeof value.city === 'string' && value.city !== '' ? value.city : null, country: typeof value.country === 'string' && value.country !== '' ? value.country : null, postalCode: typeof value.postalCode === 'string' && value.postalCode !== '' ? value.postalCode : null, /* owr-s3-fin2 */ name: typeof value.name === 'string' && value.name !== '' ? value.name : null }
  }
  // Decimal arithmetic (factory-db exports Prisma's types, not its runtime Decimal: the first weight starts the sum).
  const weight = (parcels: readonly { grossWeightKg: Prisma.Decimal | null }[]) => {
    const weights = parcels.flatMap((parcel) => (parcel.grossWeightKg === null ? [] : [parcel.grossWeightKg]))
    const [first, ...rest] = weights
    if (!first || weights.length < parcels.length) return null
    return rest.reduce((sum, value) => sum.plus(value), first).toFixed(4)
  }
  return {
    shipments: page.map((row) => ({
      id: row.id,
      number: row.number,
      status: row.status,
      version: row.version,
      companyId: row.companyId,
      siteId: row.siteId,
      partyId: row.partyId,
      partyName: row.salesOrder.party.legalName,
      partyTradeName: twins.get(row.partyId) ?? row.salesOrder.party.tradeName, // owr-s3-fin2 (ship.js:56 "To Seed Racing": the customer's short name)
      salesOrderId: row.salesOrderId,
      salesOrderNumber: row.salesOrder.number,
      // B-OP-041: every order it carries (partyName and currency stay the first order's: one customer, one currency).
      salesOrders: (ordersOf.get(row.id) ?? []).map((ref) => ({ id: ref.id, number: ref.number, customerRef: ref.customerRef })),
      transportBy: row.transportBy,
      carrierCode: row.carrierCode,
      carrierName: row.carrierName,
      serviceCode: row.serviceCode,
      shipTo: place(row.shipTo),
      leavesFrom: from.get(row.siteId)!,
      lines: row.lines.length,
      garments: row.lines.reduce((garments, line) => garments + line.quantity, 0),
      parcels: row.parcels.length,
      grossWeightKg: weight(row.parcels),
      labelled: row.parcels.filter((parcel) => parcel.trackingNumber !== null && parcel.labelledAt !== null).length,
      trackingNumbers: row.parcels.flatMap((parcel) => (parcel.trackingNumber ? [parcel.trackingNumber] : [])).slice(0, 3),
      // B-OS-023 (order shipments 1/1): the numbers typed by hand — the shipment's, then its parcels' (the first three).
      // The courier's own page of it: a label's, else the one typed with the number.
      trackingLink: trackingPageOf(row.parcels.find((parcel) => parcel.trackingUrl !== null)?.trackingUrl ?? row.manualTrackingUrl),
      typedTrackingNumbers: [...(row.manualTrackingNumber ? [row.manualTrackingNumber] : []), ...row.parcels.flatMap((parcel) => (parcel.manualTrackingNumber ? [parcel.manualTrackingNumber] : []))].slice(0, 3),
      ddt: row.ddts[0] ? { id: row.ddts[0].id, number: row.ddts[0].number } : null,
      ddtRequired: row.ddtRequired,
      invoiceTravels: billed.has(row.id),
      noteDay: row.status === 'PACKED' && row.ddts[0] ? otherDay(row.ddts[0].documentDate, row.site.timezone) : null,
      package: row.package ? { id: row.package.id, seq: row.package.customerSeq } : null,
      packedAt: at(row.packedAt),
      shippedAt: at(row.shippedAt),
      cancelledAt: at(row.cancelledAt),
      createdAt: toUtcIso(row.createdAt),
      freightCharge: asMoney('price', row.freightCharge),
      currency: row.salesOrder.currency,
      transportEvidence: row.transportEvidence,
      // owr-s3-fin2 (finish audit rows 24, 25; ship.js:136-140): a hold in force, the dates, the leg to our warehouse, straight to the brand's customer
      held: row.holds.length > 0,
      waitsForCredit: waitsForCreditOnly(row.holds.map((hold) => ({ reason: hold.reason, bySystem: hold.placedById === null }))),
      deliveredAt: at(row.deliveredAt),
      expectedDeliveryAt: at(row.expectedDeliveryAt),
      leg: row.warehouseLeg ? { warehouseName: row.warehouseLeg.warehouse.name, state: legStateOf(row.warehouseLeg), apart: row.warehouseParts.length > 0, arrivedAt: at(row.warehouseLeg.arrivedAt), forwardedAt: at(row.warehouseLeg.forwardedAt) } : null,
      newLabelsMissing: newLabelView(newLabels.get(row.id) ?? []).missing.map((box) => box.seq),
      deliverDirectly: row.warehouseLeg === null && row.shipToAddressId === null && directOrders.has(row.salesOrderId),
    })),
    nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
  }
}

// ---- the cells a request names ------------------------------------------------------------------------------------

const CELL_SELECT = {
  id: true,
  siteId: true,
  partyId: true,
  size: true,
  salesOrderLineId: true,
  salesOrderLine: { select: { orderId: true } },
  workOrder: { select: { id: true, number: true, kind: true } },
  colourway: { select: { code: true } },
} as const satisfies Prisma.WorkOrderSizeSelect

type CellRow = Prisma.WorkOrderSizeGetPayload<{ select: typeof CELL_SELECT }>
/** B-W2b-275: a cell that ships names its order line (a SAMPLE cell of an internal or uncharged round names none). */
type ShippableCell = CellRow & { readonly salesOrderLineId: string; readonly partyId: string; readonly salesOrderLine: { readonly orderId: string } }

const cellLabel = (cell: CellRow): string => `${cell.workOrder.number} ${cell.colourway.code} ${sizeShown(cell.size)}`

/** The requested garments per cell (a cell named twice adds up), in request order. */
function garmentsByCell(lines: readonly { readonly workOrderSizeId: string; readonly quantity: number }[]): Map<string, { quantity: number; index: number }> {
  const byCell = new Map<string, { quantity: number; index: number }>()
  lines.forEach((line, index) => {
    const entry = byCell.get(line.workOrderSizeId)
    byCell.set(line.workOrderSizeId, { quantity: (entry?.quantity ?? 0) + line.quantity, index: entry?.index ?? index })
  })
  return byCell
}

/**
 * Reads the cells and checks each against the shipment (party, order, site, DRAFT): 400 with every problem. B-OP-040: a
 * cell of another customer reads as an unknown one; a cell of another order of the customer joins only as joinProblems
 * allows against `join` (the shipment's first order; B-OP-047: the real join rules only).
 */
async function cellsFor(
  db: CommandTx,
  shipment: { siteId: string; partyId: string; salesOrderId: string; status: ShipmentStatus; /* B-OP-040 */ salesOrderIds?: readonly string[]; join?: JoinShipment | null },
  byCell: ReadonlyMap<string, { quantity: number; index: number }>,
  path: string,
): Promise<Map<string, ShippableCell>> {
  const rows = await db.workOrderSize.findMany({ where: { id: { in: [...byCell.keys()] } }, select: CELL_SELECT })
  const cells = new Map(rows.map((row) => [row.id, row]))
  // B-OP-040: the join words of each order of the customer that is not on the shipment yet (read once per order).
  const on = new Set(shipment.salesOrderIds && shipment.salesOrderIds.length > 0 ? shipment.salesOrderIds : [shipment.salesOrderId])
  const newOrders = [...new Set(rows.flatMap((row) => (row.partyId === shipment.partyId && row.salesOrderLine && !on.has(row.salesOrderLine.orderId) ? [row.salesOrderLine.orderId] : [])))]
  const joinRows = newOrders.length > 0 && shipment.join ? await joinOrdersOf(db, newOrders) : new Map()
  const joining = (orderId: string): string[] | undefined => {
    if (on.has(orderId)) return undefined
    const row = joinRows.get(orderId)
    return row && shipment.join ? joinProblems(shipment.join, joinOrderOf(row)).map((problem) => problem.message) : undefined
  }
  const shippable = new Map<string, ShippableCell>()
  const problems: Issue[] = []
  for (const [cellId, { quantity, index }] of byCell) {
    const cell = cells.get(cellId)
    const at = `${path}/${index}`
    if (!cell) {
      problems.push({ path: `${at}/workOrderSizeId`, ...inWords('Not a work order cell.', 'Non è una riga di un ordine di lavoro.') })
      continue
    }
    // B-W2a-12 / B-W2a-48: a repaired garment goes back with its repair's DDT (B-W2a-17), never on a shipment of the order.
    if (cell.workOrder.kind === 'REPAIR') {
      problems.push({ path: `${at}/workOrderSizeId`, message: repairCellWords(cell.workOrder.number) })
      continue
    }
    // B-W2b-275: a SAMPLE cell of an internal or uncharged round names no order line: it never ships on an order's shipment.
    if (cell.salesOrderLineId === null || cell.partyId === null || cell.salesOrderLine === null) {
      problems.push({ path: `${at}/workOrderSizeId`, ...inWords(`Work order ${cell.workOrder.number} makes samples for no order line: they do not ship on an order's shipment.`, `L’ordine di lavoro ${cell.workOrder.number} fa campioni senza una riga d’ordine: non partono con la spedizione di un ordine.`) })
      continue
    }
    const ofLine: ShippableCell = { ...cell, salesOrderLineId: cell.salesOrderLineId, partyId: cell.partyId, salesOrderLine: cell.salesOrderLine }
    problems.push(...lineProblems(shipment, { siteId: ofLine.siteId, partyId: ofLine.partyId, salesOrderId: ofLine.salesOrderLine.orderId }, quantity, at, /* B-OP-040 */ joining(ofLine.salesOrderLine.orderId)))
    shippable.set(cellId, ofLine)
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These lines cannot ship on this shipment.', problems, problems.length === 1 ? undefined : 'Queste righe non possono partire con questa spedizione.')
  return shippable
}

/**
 * owr-ov-d (BLOCKS D22, D45): quality is told of garments that went on a shipment beyond their releases (passed with a reason).
 */
function unreleasedShipped(tools: CommandTools, shipment: { id: string; number: string; companyId: string; siteId: string; partyId: string }, cap: ReleaseCap, workOrderOf: (cellId: string) => string): void {
  if (cap.beyond.length === 0) return
  tools.emit({
    type: 'quality.unreleased_shipped',
    subject: shipment.id,
    companyId: shipment.companyId,
    siteId: shipment.siteId,
    payload: { shipmentId: shipment.id, number: shipment.number, partyId: shipment.partyId, cells: cap.beyond.map((entry) => ({ workOrderId: workOrderOf(entry.cellId), workOrderSizeId: entry.cellId, garments: entry.garments })) },
  })
}

/**
 * Adds garments to the shipment's lines: each cell's unpacked line grows, or a new line is made. Under the cells'
 * shipping locks, before any write: a cell without that many released garments left is a 409 (owr-ov-d BLOCKS D22: a batch
 * style's garments pass with a reason for who holds shipping.unreleased.override, in one window with the overs of D23).
 */
async function addGarments(tools: CommandTools, shipment: { id: string; number: string; siteId: string; partyId: string; companyId: string }, byCell: ReadonlyMap<string, { quantity: number }>, cells: ReadonlyMap<string, ShippableCell>, override?: OverrideInput /* owr-ov-d2 (BLOCKS D23) */) {
  const { tx, context } = tools
  const more = new Map([...byCell].map(([cellId, entry]) => [cellId, entry.quantity]))
  const cap = await releaseCap(tx, tenantOf(context), more, new Map([...cells].map(([cellId, cell]) => [cellId, cellLabel(cell)])), mayShipUnreleased(context, shipment))
  // B-W2a-48 (LOG-004 with SAL-210): nothing of a line closed short; more than the order line ordered of a size — owr-ov-d2
  // (BLOCKS D23): overs, a warning passed with a reason; owr-ov-d (D22): with the release cap's checks, one window.
  await assertOrderCaps(tools, tenantOf(context), [...more].map(([cellId, garments]) => ({ salesOrderLineId: cells.get(cellId)!.salesOrderLineId, size: cells.get(cellId)!.size, more: garments })), override, cap.checks)
  const unpacked = new Map(
    (await tx.shipmentLine.findMany({ where: { shipmentId: shipment.id, workOrderSizeId: { in: [...more.keys()] }, parcelId: null }, select: { id: true, workOrderSizeId: true, quantity: true } })).map((line) => [line.workOrderSizeId, line]),
  )
  const added: { lineId: string; workOrderSizeId: string; quantity: number }[] = []
  for (const [cellId, garments] of [...more].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const cell = cells.get(cellId)!
    const existing = unpacked.get(cellId)
    if (existing) {
      await tx.shipmentLine.update({ where: { id: existing.id }, data: { quantity: existing.quantity + garments, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'shipping.changeLine', recordType: 'ShipmentLine', recordId: existing.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { quantity: existing.quantity }, after: { quantity: existing.quantity + garments } })
      added.push({ lineId: existing.id, workOrderSizeId: cellId, quantity: garments })
    } else {
      const lineId = newId()
      await tx.shipmentLine.create({
        data: {
          id: lineId,
          siteId: shipment.siteId,
          partyId: shipment.partyId,
          shipmentId: shipment.id,
          workOrderId: cell.workOrder.id,
          workOrderSizeId: cellId,
          salesOrderLineId: cell.salesOrderLineId,
          size: cell.size,
          quantity: garments,
          createdById: actorIdOf(tools),
        },
        select: { id: true },
      })
      tools.audit({ action: 'shipping.addLine', recordType: 'ShipmentLine', recordId: lineId, companyId: shipment.companyId, siteId: shipment.siteId, after: { shipmentId: shipment.id, workOrderSizeId: cellId, quantity: garments } })
      added.push({ lineId, workOrderSizeId: cellId, quantity: garments })
    }
  }
  unreleasedShipped(tools, shipment, cap, (cellId) => cells.get(cellId)!.workOrder.id)
  return added
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' || tools.context.audience === 'floor' ? tools.context.actorId : null)

/** The ship-to snapshot of a party's delivery address (the shape of SalesOrder.shipTo). */
const SHIP_TO_SELECT = { partyId: true, kinds: true, status: true, approvalStatus: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } as const

async function shipToOf(db: CommandTx, partyId: string, addressId: string, path: string): Promise<Record<string, string>> {
  const address = isUuid(addressId) ? await db.partyAddress.findUnique({ where: { id: addressId }, select: SHIP_TO_SELECT }) : null
  if (!address || address.partyId !== partyId || address.status !== 'ACTIVE' || !address.kinds.includes('SHIP_TO')) {
    throw new ValidationError('Not a delivery address of this customer.', [{ path, ...inWords("Expected an active delivery (SHIP_TO) address of the order's party.", 'Scegli un indirizzo di consegna attivo del cliente dell’ordine.') }], 'Non è un indirizzo di consegna di questo cliente.')
  }
  // B-W2b-F13b: an address the customer added in the portal ships once we approved it (the database refuses it too).
  const unchecked = addressUseProblem(address.approvalStatus)
  if (unchecked) throw new ValidationError(unchecked, [{ path, message: unchecked }])
  const { partyId: _party, kinds: _kinds, status: _status, approvalStatus: _approval, ...fields } = address
  return Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''))
}

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/**
 * B-OP-040: the other orders of a new shipment (salesOrderIds less the first), each checked against the first: an order
 * the caller may not see, or another customer's, 404 as an unknown one; any other join problem 409 in words
 * (B-OP-047: the real join rules only). The answer: the other orders that may join.
 */
async function otherOrdersOf(db: CommandTx, context: ReturnType<typeof officeContextOf>, body: CreateShipmentInput, firstId: string, join: JoinShipment | null): Promise<string[]> {
  const asked = body.salesOrderIds ?? []
  if (asked.length === 0) return []
  if (asked[0] !== firstId) throw new ValidationError('The first order of a shipment is its salesOrderId.', [{ path: 'body/salesOrderIds/0', ...inWords('Expected the salesOrderId first.', 'Il primo ordine va per primo.') }], 'Il primo ordine della spedizione deve essere il primo della lista.')
  const others = [...new Set(asked.slice(1))].filter((id) => id !== firstId)
  if (others.length === 0) return []
  const rows = await joinOrdersOf(db, others)
  for (const id of others) {
    const row = rows.get(id)
    if (!row || !join || !mayOn(context, SHIPPING_VIEW, { companyId: row.companyId, partyId: row.partyId })) throw new NotFoundError('Sales order not found.')
    const problems = joinProblems(join, joinOrderOf(row))
    if (problems.some((problem) => problem.code === 'CUSTOMER')) throw new NotFoundError('Sales order not found.')
    if (problems.length > 0) throw new InvalidStateError(problems[0]!.message)
  }
  return others
}

/**
 * Of these orders, those whose delivery address is still to follow take `theirs`: where the customer wants the goods. Null: nobody can say it (the goods go
 * straight to somebody the customer named for another order, or a package has an address of its own): then such an order goes by itself.
 */
export async function followingOf(db: CommandTx, orderIds: readonly string[], theirs: Omit<FollowingOrders, 'orderIds'> | null, first?: string): Promise<FollowingOrders | null> {
  const orders = [...(await joinOrdersOf(db, orderIds)).values()]
  // One that goes straight to somebody the customer named has its address already, and it is nobody else's: it travels with no other order. Only of
  // the `first` one of a shipment may the office name another address.
  for (const { id, number } of orders) if (id !== first && (await openDeliveryOfOrder(db, id))) throw new InvalidStateError(GOES_STRAIGHT.en(number), GOES_STRAIGHT.it(number))
  const following = orders.filter((row) => row.shipTo === null)
  if (following.length === 0) return null
  if (theirs === null) throw new InvalidStateError(ADDRESS_FOLLOWS.en(following[0]!.number), ADDRESS_FOLLOWS.it(following[0]!.number))
  return { ...theirs, orderIds: following.map((row) => row.id) }
}
const GOES_STRAIGHT = {
  en: (number: string) => `${number} goes straight to the person the customer named: send it by itself.`,
  it: (number: string) => `${number} va direttamente alla persona indicata dal cliente: spediscilo da solo.`,
}
const ADDRESS_FOLLOWS = {
  en: (number: string) => `${number} has no delivery address yet: send it by itself, and say where it goes.`,
  it: (number: string) => `${number} non ha ancora un indirizzo di consegna: spediscilo da solo e di’ dove va.`,
}

// B-SA-004: `shipment` is a row read on the server (or the new shipment's own scope); its partyId names the customer.
const changed = (tools: CommandTools, shipment: { id: string; number: string; companyId: string; siteId: string; partyId: string }, status: ShipmentStatus, change: 'lines' | 'parcels' | 'serials' | 'details' | 'status') =>
  tools.emit({ type: 'shipment.packing_changed', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, number: shipment.number, status, change, partyId: shipment.partyId /* B-SA-004 */ } })

// ---- create ---------------------------------------------------------------------------------------------------------

export interface CreateShipmentInput {
  readonly salesOrderId: string
  /** B-OP-040: every order of the new shipment, the first = salesOrderId (each checked against it; B-OP-047: N6 on). */
  readonly salesOrderIds?: readonly string[] | undefined
  readonly siteId?: string | undefined
  readonly shipToAddressId?: string | undefined
  readonly transportBy?: TransportBy | undefined
  readonly carrierCode?: string | null | undefined
  readonly serviceCode?: string | null | undefined
  readonly internalNote?: string | null | undefined
  readonly lines?: readonly { readonly workOrderSizeId: string; readonly quantity: number }[] | undefined
  /** owb- (S3 ss1 step 1.2): the customer (default) or one of our warehouses first (its leg is planned in the same command). */
  readonly destination?: { readonly kind: 'CUSTOMER' } | { readonly kind: 'OUR_WAREHOUSE'; readonly siteId: string } | undefined
  /** owr-ov-d2 (BLOCKS D23): overs — more of a size than its order line ordered — with the reason (the override kit). */
  readonly override?: OverrideInput | undefined
}

/**
 * shipping.plan or shipping.manage (owb-): a DRAFT shipment of a sales order from one site (LOG-001), numbered from the company's SHIPMENT
 * series, to the order's ship-to (or another delivery address of its party), with the site's default carrier and
 * service (LOG-117), and optionally its first lines (released garments only).
 */
// owb- (S3 ss1 step 1.2; settles L4, L5): `destination` OUR_WAREHOUSE — the ship-to is the warehouse site's address snapshot (no
// shipToAddressId; refused while the order has no customer address to send the goods on to) and the leg (warehouse-leg/) is made in
// the same command; the answer names it (`leg`). The quick "Ship the whole order…" uses this route as it is (salesOrderIds for
// "together"): the DRAFT is then packed and sent in Warehouse as today — weights, the DDT, the holds; nothing legal is skipped.
export async function createShipment(caller: CommandCaller, body: CreateShipmentInput, idempotencyKey?: string): Promise<{ shipment: ShipmentDetail; leg: { warehouseSiteId: string } | null }> {
  const plan = await planNewShipment(caller, body)
  const { result } = await command(caller, { name: 'shipping.create', idempotencyKey, input: body }, async (tools) => {
    // owr-s2-21 (the Owner, 2026-11-30: a customer hold stops only new orders): a running order of a held customer is planned and
    // ships; B-W2b-290's refusal of a new shipment under a hold is gone.
    const { id } = await draftInCommand(tools, plan.draft, plan.byCell, plan.cells, body.override)
    return { shipment: await shipmentDetail(tools.tx, (await readShipment(tools.tx, id))!), leg: plan.draft.warehouseSiteId ? { warehouseSiteId: plan.draft.warehouseSiteId } : null }
  })
  return result
}

/** Before the command of a new shipment: every check that needs no lock, and every choice taken (also ../finish, which packs it in the same command). */
export async function planNewShipment(caller: CommandCaller, body: CreateShipmentInput): Promise<{ readonly draft: DraftInput; readonly byCell: ReadonlyMap<string, { quantity: number }>; readonly cells: ReadonlyMap<string, ShippableCell> }> {
  const context = officeContextOf(caller)
  const byCell = garmentsByCell(body.lines ?? [])
  const plan = await caller.withClient(async (client) => {
    const order = await client.salesOrder.findUnique({ where: { id: body.salesOrderId }, select: { id: true, companyId: true, partyId: true, status: true, shipTo: true } })
    if (!order || !mayOn(context, SHIPPING_VIEW, { companyId: order.companyId, partyId: order.partyId })) throw new NotFoundError('Sales order not found.')
    // owb-ss-f1a: the route asks shipping.view (the rights split), so one who may plan at no site of the order's company is
    // refused (403) before the body is checked — as the old shipping.manage manifest did; the site's own check follows below.
    if (!mayPlanShipments(context, { companyId: order.companyId, partyId: order.partyId })) throw new ForbiddenError()
    const cellRows = await client.workOrderSize.findMany({ where: { id: { in: [...byCell.keys()] } }, select: { siteId: true } })
    const sites = new Set(cellRows.map((cell) => cell.siteId))
    const siteId = body.siteId ?? (sites.size === 1 ? [...sites][0]! : null)
    if (!siteId) throw new ValidationError('Name the site the goods leave from.', [{ path: 'body/siteId', ...inWords('Required when the lines do not name one site.', 'Serve quando le righe non indicano un solo stabilimento.') }], 'Indica lo stabilimento da cui parte la merce.')
    const site = await client.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } })
    if (!site || site.companyId !== order.companyId) throw new ValidationError("Not a site of the order's company.", [{ path: 'body/siteId', ...inWords("Expected a site of the order's company.", 'Scegli uno stabilimento della società dell’ordine.') }], 'Non è uno stabilimento della società dell’ordine.')
    assertMayPlan(context, { companyId: order.companyId, siteId, partyId: order.partyId }, 'Sales order') // owb- (S3 ss1): plan OR manage
    if (order.status === 'CANCELLED' || order.status === 'CLOSED') throw new InvalidStateError(`The sales order is ${order.status}; nothing more ships for it.`, 'L’ordine è chiuso o annullato: non si spedisce più nulla.')
    // W2b-5 (B-W2b-281): the database refuses a shipment of an order that waits for a yes; say it in words first.
    if (order.status === 'PENDING_APPROVAL') throw new InvalidStateError('The sales order waits for a yes; nothing ships for it until it is confirmed.', 'L’ordine aspetta un sì: non si spedisce nulla finché non è confermato.')
    // owr-s3-1 (Deliver directly, design § 5h, walk 32): the brand put its own customer's delivery name and address on the order
    // (OrderDeliverTo; the only thing of its book the factory reads): the goods go there, unless the office names another address.
    const direct = body.shipToAddressId ? null : await openDeliveryOfOrder(client, order.id)
    const customerShipTo = direct ? shipToOfDelivery(direct) : order.shipTo
    // owr-s2-ov3 (BLOCKS A18): the order was made with its delivery address to follow (shipTo JSON null) and the shipment names none:
    // refused in words, the address chosen here; also when they go to our warehouse first, for from there they go on to the customer.
    if (customerShipTo === null && !body.shipToAddressId) throw new ValidationError(ORDER_STOP_WORDS.shipToFollows, [{ path: 'body/shipToAddressId', ...inWords(ORDER_STOP_WORDS.shipToFollows, ORDER_STOP_WORDS.shipToFollowsIt) }])
    const given = body.shipToAddressId ? await shipToOf(client, order.partyId, body.shipToAddressId, 'body/shipToAddressId') : null
    // The address named is the order's own from now on: then it says where they go on to. One that has its address names none here.
    const givesOrder = given !== null && order.shipTo === null
    // owb- (S3 ss1): to our warehouse first — its address, after the warehouse and the customer's address are checked.
    const toWarehouse = body.destination?.kind === 'OUR_WAREHOUSE'
      ? await warehouseDestinationOf(client, { warehouseSiteId: body.destination.siteId, companyId: order.companyId, fromSiteId: siteId, customerShipTo: givesOrder ? given : customerShipTo, shipToAddressId: givesOrder ? undefined : body.shipToAddressId })
      : null
    const shipTo = toWarehouse
      ? (toWarehouse.shipTo as Prisma.InputJsonValue)
      : (given ?? (customerShipTo as Prisma.InputJsonValue))
    // B-OP-040 (N6): the other orders asked, each checked against the first (409 in words; an order the caller may not
    // see, or another customer's, as an unknown one).
    // To our warehouse first: they go on to the customer together, so that address is held against the other orders'.
    const join = await joinShipmentFacts(client, { number: null, status: 'DRAFT', siteId, salesOrderId: order.id, shipTo: toWarehouse ? (given ?? customerShipTo) : shipTo })
    const others = await otherOrdersOf(client, context, body, order.id, join)
    const following = await followingOf(client, direct ? others : [order.id, ...others], direct ? null : { shipTo: given ?? (order.shipTo as Prisma.InputJsonValue), addressId: body.shipToAddressId ?? null }, order.id)
    const shipment = { siteId, partyId: order.partyId, salesOrderId: order.id, status: 'DRAFT' as const, salesOrderIds: [order.id, ...others], join }
    const cells = byCell.size > 0 ? await cellsFor(client, shipment, byCell, 'body/lines') : new Map<string, ShippableCell>()
    const settings = await client.shippingSettings.findUnique({ where: { id: siteId }, select: { defaultTransportBy: true, defaultCarrierCode: true, defaultServiceCode: true, integrationAccountId: true } })
    return { order, siteId, cells, shipTo, settings, others, warehouseSiteId: toWarehouse?.warehouseSiteId ?? null, deliverDirectly: direct !== null && !toWarehouse, following }
  })
  const { order, siteId, cells, shipTo, settings, others, warehouseSiteId, deliverDirectly, following } = plan
  const carrierCode = body.carrierCode !== undefined ? blankToNull(body.carrierCode) : (settings?.defaultCarrierCode ?? null)
  const serviceCode = body.serviceCode !== undefined ? blankToNull(body.serviceCode) : carrierCode === settings?.defaultCarrierCode ? (settings?.defaultServiceCode ?? null) : null
  const transportBy = body.transportBy ?? settings?.defaultTransportBy ?? 'CARRIER'
  // The carrier's name follows the carrier chosen (B-W1-48): the DDT's default carrier.
  const carrierName = carrierNameFor(transportBy, carrierCode)

  return {
    draft: {
      order,
      siteId,
      // A shipment to our warehouse has the warehouse's address: the one named is the order's.
      shipToAddressId: warehouseSiteId === null ? (body.shipToAddressId ?? null) : null,
      shipTo,
      transportBy,
      carrierCode,
      carrierName,
      serviceCode,
      integrationAccountId: transportBy === 'CARRIER' ? (settings?.integrationAccountId ?? null) : null,
      internalNote: blankToNull(body.internalNote),
      warehouseSiteId,
      deliverDirectly,
      following,
      severalOrders: others.length > 0,
    },
    byCell,
    cells,
  }
}

/** A DRAFT shipment as it is made: every choice taken, nothing of it checked again (cellsFor and the caller did). */
export interface DraftInput {
  readonly order: { readonly id: string; readonly companyId: string; readonly partyId: string }
  readonly siteId: string
  readonly shipToAddressId: string | null
  readonly shipTo: Prisma.InputJsonValue
  readonly transportBy: TransportBy
  readonly carrierCode: string | null
  readonly carrierName: string | null
  readonly serviceCode: string | null
  readonly integrationAccountId: string | null
  readonly internalNote: string | null
  /** Our warehouse first: its leg is planned with the DRAFT. */
  readonly warehouseSiteId?: string | null
  readonly deliverDirectly?: boolean
  /** Its orders that had no delivery address yet, and the one that is theirs from now on. */
  readonly following?: FollowingOrders | null
  /** It is made with lines of several orders of the customer. */
  readonly severalOrders: boolean
  /** The package a customer asked for that it carries (../packages), and what that package charges for the transport. */
  readonly packageId?: string
  readonly freightCharge?: number
}

/**
 * Inside a command: a new DRAFT shipment with its number, its lines, its leg, its audit row and its events. POST /shipping/shipments and
 * the yes to a customer's package (../packages) both write through here.
 */
export async function draftInCommand(tools: CommandTools, draft: DraftInput, byCell: ReadonlyMap<string, { quantity: number }>, cells: ReadonlyMap<string, ShippableCell>, override?: OverrideInput): Promise<{ id: string; number: string; companyId: string; siteId: string; partyId: string }> {
  const { order, siteId, transportBy, carrierCode, carrierName, serviceCode } = draft
  await ordersTakeShipTo(tools, order.companyId, draft.following)
  const id = newId()
  const number = await allocateNumber(tools, { companyId: order.companyId, kind: 'SHIPMENT' }, { type: 'Shipment', id })
  await tools.tx.shipment.create({
    data: {
      id,
      companyId: order.companyId,
      siteId,
      partyId: order.partyId,
      salesOrderId: order.id,
      number: number.formatted,
      shipToAddressId: draft.shipToAddressId,
      shipTo: draft.shipTo,
      transportBy,
      carrierCode,
      carrierName,
      serviceCode,
      integrationAccountId: draft.integrationAccountId,
      internalNote: draft.internalNote,
      createdById: actorIdOf(tools),
      ...(draft.packageId ? { packageId: draft.packageId } : {}),
      ...(draft.freightCharge === undefined ? {} : { freightCharge: draft.freightCharge, freightBasis: 'MANUAL' as const }),
    },
    select: { id: true },
  })
  const scope = { id, number: number.formatted, companyId: order.companyId, siteId, partyId: order.partyId }
  // owb- (S3 ss1): the leg through our warehouse, with its DRAFT (the leg's guard: a shipment of its customer and site).
  if (draft.warehouseSiteId) await planLegInCommand(tools, scope, draft.warehouseSiteId)
  const added = byCell.size > 0 ? await addGarments(tools, scope, byCell, cells, override) : []
  const garments = added.reduce((sum, line) => sum + line.quantity, 0)
  tools.audit({
    recordType: 'Shipment',
    recordId: id,
    companyId: order.companyId,
    siteId,
    after: { number: number.formatted, status: 'DRAFT', salesOrderId: order.id, siteId, transportBy, carrierCode, carrierName, serviceCode, shipToAddressId: draft.shipToAddressId, lines: added, /* owb- */ ...(draft.warehouseSiteId ? { destination: { kind: 'OUR_WAREHOUSE', siteId: draft.warehouseSiteId } } : {}), /* owr-s3-1 */ ...(draft.deliverDirectly ? { deliverDirectly: true } : {}), ...(draft.packageId ? { packageId: draft.packageId } : {}), ...(draft.freightCharge === undefined ? {} : { freightCharge: markMoney('price', draft.freightCharge) }) },
  })
  tools.emit({ type: 'shipment.created', subject: id, companyId: order.companyId, siteId, payload: { shipmentId: id, number: number.formatted, salesOrderId: order.id, siteId, lines: added.length, garments, partyId: order.partyId /* B-SA-004: the order row's customer, the shipment's */ } })
  changed(tools, scope, 'DRAFT', 'lines')
  // B-OP-040: made with lines of other orders of the customer (only after the switch): their orders joined it.
  if (draft.severalOrders) ordersChanged(tools, scope, [order.id], await ordersOfShipment(tools.tx, { id, salesOrderId: order.id }), { atCreation: true } /* B-CW-040 */)
  return scope
}

/** Where the customer wants the goods of a shipment, as an address its orders may take; null: it is not theirs (see followingOf). */
export async function customersPlaceOf(db: CommandTx, shipment: ShipmentHeader): Promise<Omit<FollowingOrders, 'orderIds'> | null> {
  if (shipment.packageId) return null
  if (shipment.shipToAddressId === null && (await openDeliveryOfOrder(db, shipment.salesOrderId))) return null
  if (await legOf(db, shipment.id)) {
    const order = await db.salesOrder.findUniqueOrThrow({ where: { id: shipment.salesOrderId }, select: { shipTo: true } })
    return order.shipTo === null ? null : { shipTo: order.shipTo as Prisma.InputJsonValue, addressId: null }
  }
  return { shipTo: shipment.shipTo as Prisma.InputJsonValue, addressId: shipment.shipToAddressId }
}

// ---- lines (only while a DRAFT) -------------------------------------------------------------------------------------

/** A command on the shipment: its version guards it and locks its row; the work sees it as it is now. */
async function onShipment<Result>(
  caller: CommandCaller,
  shipment: ShipmentHeader,
  spec: { name: `shipping.${string}`; idempotencyKey: string | undefined; input: unknown; version: number | undefined },
  work: (tools: CommandTools) => Promise<Result>,
): Promise<Result> {
  const { result } = await command(caller, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input, record: { type: 'Shipment', id: shipment.id, expectedVersion: spec.version } }, work)
  return result
}

export async function addLines(caller: CommandCaller, shipmentId: string, body: { version?: number | undefined; lines: readonly { workOrderSizeId: string; quantity: number }[]; /* owr-ov-d2 (BLOCKS D23) */ override?: OverrideInput | undefined }, idempotencyKey?: string) {
  const shipment = await shipmentToPlan(caller, shipmentId) // owb- (S3 ss1): plan OR manage
  const byCell = garmentsByCell(body.lines)
  // B-OP-040: the orders it carries now, and what another order of the customer would join (B-OP-047: N6 on).
  const cells = await caller.withClient(async (client) =>
    cellsFor(client, { ...shipment, status: 'DRAFT', salesOrderIds: await ordersOfShipment(client, shipment), join: await joinShipmentFacts(client, { ...shipment, status: 'DRAFT' }) }, byCell, 'body/lines'),
  )
  return onShipment(caller, shipment, { name: 'shipping.addLines', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools) => {
    const current = await lockedStatus(tools, shipment.id, ['DRAFT'], 'its lines change')
    const before = await ordersOfShipment(tools.tx, current) // B-OP-040
    await ordersTakeShipTo(tools, current.companyId, await followingOf(tools.tx, [...new Set([...cells.values()].map((cell) => cell.salesOrderLine.orderId))].filter((id) => !before.includes(id)), await customersPlaceOf(tools.tx, current)))
    const added = await addGarments(tools, current, byCell, cells, body.override)
    tools.audit({ recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { lines: added } })
    await putOnInCommand(tools, current.id, piecesOf(added.map((line) => ({ ...cells.get(line.workOrderSizeId)!, quantity: line.quantity }))))
    changed(tools, current, current.status, 'lines')
    ordersChanged(tools, current, before, await ordersOfShipment(tools.tx, current)) // B-OP-040
    return { shipment: await shipmentDetail(tools.tx, (await readShipment(tools.tx, current.id))!) }
  })
}

async function lineOf(tx: CommandTx, shipmentId: string, lineId: string) {
  const line = isUuid(lineId)
    ? await tx.shipmentLine.findFirst({ where: { id: lineId, shipmentId }, select: { id: true, quantity: true, workOrderSizeId: true, salesOrderLineId: true, size: true, parcelId: true, serials: { select: { id: true, serial: true } }, workOrderSize: { select: { size: true, workOrder: { select: { id: true, number: true, kind: true } }, colourway: { select: { code: true } } } } } })
    : null
  if (!line) throw new NotFoundError('Shipment line not found.')
  return line
}

/** shipping.plan or shipping.manage (owb-): a line's garments, more (released ones only) or fewer (never below the serials it holds). */
export async function changeLine(caller: CommandCaller, shipmentId: string, lineId: string, body: { version?: number | undefined; quantity: number; /* owr-ov-d2 (BLOCKS D23) */ override?: OverrideInput | undefined }, idempotencyKey?: string) {
  const shipment = await shipmentToPlan(caller, shipmentId) // owb- (S3 ss1): plan OR manage
  return onShipment(caller, shipment, { name: 'shipping.changeLine', idempotencyKey, input: { shipmentId, lineId, ...body }, version: body.version }, async (tools) => {
    const current = await lockedStatus(tools, shipment.id, ['DRAFT'], 'its lines change')
    const line = await lineOf(tools.tx, current.id, lineId)
    const problems = lineQuantityProblems({ id: line.id, workOrderSizeId: line.workOrderSizeId, parcelId: line.parcelId, quantity: line.quantity, serials: line.serials.length, serialTracked: false }, body.quantity)
    if (problems.length > 0) throw new ConflictError(saidInOne(problems))
    const label = `${line.workOrderSize.workOrder.number} ${line.workOrderSize.colourway.code} ${sizeShown(line.workOrderSize.size)}`
    // B-W2b-19: a repair cell's line (made before the rule) never grows; it can only come off.
    if (body.quantity > line.quantity && line.workOrderSize.workOrder.kind === 'REPAIR') throw new InvalidStateError(repairCellWords(line.workOrderSize.workOrder.number))
    let cap: ReleaseCap | null = null
    if (body.quantity > line.quantity) {
      cap = await releaseCap(tools.tx, tenantOf(tools.context), new Map([[line.workOrderSizeId, body.quantity - line.quantity]]), new Map([[line.workOrderSizeId, label]]), mayShipUnreleased(tools.context, current))
      // B-W2a-48: the order line's size and its short close hold too (owr-ov-d2 (BLOCKS D23): overs with a reason; owr-ov-d (D22):
      // garments beyond their releases, one window).
      await assertOrderCaps(tools, tenantOf(tools.context), await capRequestsOf(tools.tx, new Map([[line.workOrderSizeId, body.quantity - line.quantity]])), body.override, cap.checks)
    } else await lockCells(tools.tx, tenantOf(tools.context), [line.workOrderSizeId])
    let boxes: Awaited<ReturnType<typeof settleBoxes>> | null = null
    if (body.quantity !== line.quantity) {
      await tools.tx.shipmentLine.update({ where: { id: line.id }, data: { quantity: body.quantity, version: { increment: 1 } }, select: { id: true } })
      // Box labels (2026-12-22): in a closed box, its scans and its printed label follow.
      if (line.parcelId !== null) boxes = await settleBoxes(tools, current.id, [line.parcelId])
      const change = piecesOf([{ salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: Math.abs(body.quantity - line.quantity) }])
      await (body.quantity > line.quantity ? putOnInCommand : takenOffInCommand)(tools, current.id, change)
    }
    if (cap) unreleasedShipped(tools, current, cap, () => line.workOrderSize.workOrder.id)
    tools.audit({ recordType: 'ShipmentLine', recordId: line.id, companyId: current.companyId, siteId: current.siteId, before: { quantity: line.quantity }, after: { quantity: body.quantity, ...(boxes?.labelsDue.length ? { boxesLabelDue: boxes.labelsDue } : {}), ...(boxes?.reopened.length ? { boxesReopened: boxes.reopened } : {}) } })
    changed(tools, current, current.status, 'lines')
    return { shipment: await shipmentDetail(tools.tx, (await readShipment(tools.tx, current.id))!) }
  })
}

/** Unpacks the serials of these lines (allowed only while the shipment is a DRAFT), one audit row each. */
export async function unpackSerialsOf(tools: CommandTools, shipment: { companyId: string; siteId: string }, serials: readonly { id: string; serial: string; lineId: string }[]): Promise<void> {
  for (const serial of serials) {
    await tools.tx.garmentSerial.update({ where: { id: serial.id }, data: { shipmentLineId: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'shipping.unpackSerial', recordType: 'GarmentSerial', recordId: serial.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { shipmentLineId: serial.lineId }, after: { shipmentLineId: null } })
  }
}

/** shipping.plan or shipping.manage (owb-): removes a line (its serials are unpacked first, in the same command). */
export async function removeLine(caller: CommandCaller, shipmentId: string, lineId: string, query: { version?: number | undefined }, idempotencyKey?: string) {
  const shipment = await shipmentToPlan(caller, shipmentId) // owb- (S3 ss1): plan OR manage
  return onShipment(caller, shipment, { name: 'shipping.removeLine', idempotencyKey, input: { shipmentId, lineId, ...query }, version: query.version }, async (tools) => {
    const current = await lockedStatus(tools, shipment.id, ['DRAFT'], 'its lines change')
    const line = await lineOf(tools.tx, current.id, lineId)
    const before = await ordersOfShipment(tools.tx, current) // B-OP-040
    await lockCells(tools.tx, tenantOf(tools.context), [line.workOrderSizeId])
    await unpackSerialsOf(tools, current, line.serials.map((serial) => ({ ...serial, lineId: line.id })))
    await tools.tx.shipmentLine.delete({ where: { id: line.id }, select: { id: true } })
    if (line.parcelId !== null) await draftLabelsDue(tools.tx, { shipmentId: current.id, parcelIds: [line.parcelId] })
    await takenOffInCommand(tools, current.id, piecesOf([line]))
    tools.audit({ recordType: 'ShipmentLine', recordId: line.id, companyId: current.companyId, siteId: current.siteId, before: { shipmentId: current.id, workOrderSizeId: line.workOrderSizeId, quantity: line.quantity, parcelId: line.parcelId } })
    changed(tools, current, current.status, 'lines')
    // B-OP-040: an order leaves with its last line (the first order stays the shipment's).
    ordersChanged(tools, current, before, await ordersOfShipment(tools.tx, current))
    return { shipment: await shipmentDetail(tools.tx, (await readShipment(tools.tx, current.id))!) }
  })
}

// ---- details and cancelling ---------------------------------------------------------------------------------------

export interface UpdateShipmentInput {
  readonly version?: number | undefined
  readonly shipToAddressId?: string | undefined
  readonly transportBy?: TransportBy | undefined
  readonly carrierCode?: string | null | undefined
  readonly serviceCode?: string | null | undefined
  readonly internalNote?: string | null | undefined
  /** B-W2b-19 (Intrastat): the mode of transport; null clears it. */
  readonly transportMode?: TransportMode | null | undefined
}

/**
 * shipping.plan or shipping.manage (owb-): the delivery details (address, who carries, carrier and service) while the goods are planned or
 * packed and nothing was declared yet (no carrier label, no live DDT); the internal note at any time; the mode of
 * transport (B-W2b-19, Intrastat) until the shipment is cancelled, also after the goods left (a DDT keeps the one it was
 * issued with).
 */
export async function updateShipment(caller: CommandCaller, shipmentId: string, body: UpdateShipmentInput, idempotencyKey?: string) {
  const shipment = await shipmentToPlan(caller, shipmentId) // owb- (S3 ss1): plan OR manage
  const delivery = body.shipToAddressId !== undefined || body.transportBy !== undefined || body.carrierCode !== undefined || body.serviceCode !== undefined
  const shipTo = body.shipToAddressId ? await caller.withClient((client) => shipToOf(client, shipment.partyId, body.shipToAddressId!, 'body/shipToAddressId')) : undefined
  return onShipment(caller, shipment, { name: 'shipping.update', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    // owb- (S3 ss1): a shipment to our warehouse first keeps the warehouse's address (its leg names that warehouse).
    if (body.shipToAddressId && (await legOf(tools.tx, current.id))) refusedLeg('LEG_ADDRESS')
    if (delivery) {
      if (current.status !== 'DRAFT' && current.status !== 'PACKED') throw new InvalidStateError(`The shipment is ${current.status}; its delivery details change only until it leaves.`, 'I dati di consegna si cambiano solo finché la spedizione non è partita.')
      const facts = await shipmentFacts(tools.tx, current.id)
      if (facts.parcels.some((parcel) => parcel.labelled) || facts.liveDdts > 0) throw new InvalidStateError('A carrier label or a DDT names these delivery details: void the labels and cancel the DDT first.', 'Un’etichetta del corriere o un DDT riporta questi dati di consegna: prima annulla le etichette e il DDT.')
    }
    const mode = body.transportMode !== undefined ? transportModeProblems(current.status) : []
    if (mode.length > 0) throw new InvalidStateError(saidInOne(mode))
    const modeBefore = body.transportMode !== undefined ? ((await tools.tx.shipment.findUnique({ where: { id: current.id }, select: { transportMode: true } }))?.transportMode ?? null) : null
    const data: Prisma.ShipmentUncheckedUpdateInput = {
      ...(body.shipToAddressId ? { shipToAddressId: body.shipToAddressId, shipTo } : {}),
      ...(body.transportBy ? { transportBy: body.transportBy } : {}),
      ...(body.carrierCode !== undefined ? { carrierCode: blankToNull(body.carrierCode) } : {}),
      // A new carrier (or who carries) gives the carrier's name again: the DDT's default carrier (B-W1-48).
      ...(body.carrierCode !== undefined || body.transportBy !== undefined
        ? { carrierName: carrierNameFor(body.transportBy ?? current.transportBy, body.carrierCode !== undefined ? blankToNull(body.carrierCode) : current.carrierCode) }
        : {}),
      ...(body.serviceCode !== undefined ? { serviceCode: blankToNull(body.serviceCode) } : {}),
      ...(body.internalNote !== undefined ? { internalNote: blankToNull(body.internalNote) } : {}),
      ...(body.transportMode !== undefined ? { transportMode: body.transportMode } : {}),
    }
    const before = { shipToAddressId: current.shipToAddressId, transportBy: current.transportBy, carrierCode: current.carrierCode, carrierName: current.carrierName, serviceCode: current.serviceCode, internalNote: current.internalNote, ...(body.transportMode !== undefined ? { transportMode: modeBefore } : {}) }
    await tools.tx.shipment.update({ where: { id: current.id }, data, select: { id: true } })
    if (shipTo && !sameKept(current.shipTo, shipTo)) await movedLabelsDue(tools.tx, { id: current.id }, 'SHIP_TO') // the label says where it goes
    const after = (await readShipment(tools.tx, current.id))!
    tools.audit({
      recordType: 'Shipment',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before,
      after: { shipToAddressId: after.shipToAddressId, transportBy: after.transportBy, carrierCode: after.carrierCode, carrierName: after.carrierName, serviceCode: after.serviceCode, internalNote: after.internalNote, ...(body.transportMode !== undefined ? { transportMode: body.transportMode } : {}) },
    })
    changed(tools, current, current.status, 'details')
    return { shipment: await shipmentDetail(tools.tx, after) }
  })
}

/**
 * shipping.plan or shipping.manage (owb-): cancels a DRAFT or PACKED shipment with its reason, when no carrier label and no live DDT name it.
 * Its serials are unpacked in the same command (a serial leaves a line only while the shipment is a DRAFT, so a PACKED
 * one is unpacked first): they can go on another shipment, or be taken back by a reversal. The office only; never the
 * floor. Its lines stay as they were and no longer count against the cells' released garments.
 */
export async function cancelShipment(caller: CommandCaller, shipmentId: string, body: { version?: number | undefined; reason: string }, idempotencyKey?: string) {
  const shipment = await shipmentToPlan(caller, shipmentId) // owb- (S3 ss1): plan OR manage
  return onShipment(caller, shipment, { name: 'shipping.cancel', idempotencyKey, input: { shipmentId, ...body }, version: body.version }, async (tools) => {
    const current = await cancelInCommand(tools, shipment.id, body.reason)
    return { shipment: await shipmentDetail(tools.tx, (await readShipment(tools.tx, current.id))!) }
  })
}

/**
 * Inside a command that holds the shipment's row: it is cancelled as above. Taking back the yes to a customer's package (../packages)
 * cancels its shipments through here too.
 */
export async function cancelInCommand(tools: CommandTools, shipmentId: string, reason: string): Promise<ShipmentHeader> {
  const current = await lockedStatus(tools, shipmentId, ['DRAFT', 'PACKED'], 'it is cancelled')
  const facts = await shipmentFacts(tools.tx, current.id)
  assertTransition(shipmentMachine, current.status, 'CANCELLED', facts)
  const serials = await tools.tx.garmentSerial.findMany({ where: { shipmentLine: { shipmentId: current.id } }, select: { id: true, serial: true, shipmentLineId: true } })
  if (serials.length > 0) {
    if (current.status === 'PACKED') await tools.tx.shipment.update({ where: { id: current.id }, data: { status: 'DRAFT', packedAt: null }, select: { id: true } })
    await unpackSerialsOf(tools, current, serials.map((serial) => ({ id: serial.id, serial: serial.serial, lineId: serial.shipmentLineId! })))
  }
  await tools.tx.shipment.update({ where: { id: current.id }, data: { status: 'CANCELLED', cancelledAt: tools.now, cancelReason: reason }, select: { id: true } })
  tools.audit({ recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { status: current.status }, after: { status: 'CANCELLED', unpackedSerials: serials.map((serial) => serial.serial) }, reason })
  tools.emit({ type: 'shipment.status_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, from: current.status, to: 'CANCELLED', partyId: current.partyId /* B-SA-004 */ } })
  // Nobody has to say yes to goods that do not go.
  await withdrawCreditAsk(tools, { step: 'SHIPMENT', recordType: 'Shipment', recordId: current.id, partyIds: [current.partyId] }, 'The shipment is cancelled.')
  changed(tools, current, 'CANCELLED', 'status')
  return current
}

// ---- B-OP-032 (order page N5): "Record a shipment made elsewhere" (../elsewhere) plans its lines as a shipment made here does --
export { addGarments, cellLabel, cellsFor, changed as packingChanged, garmentsByCell, otherOrdersOf, shipToOf }
export type { ShippableCell }
// ---- end B-OP-032
