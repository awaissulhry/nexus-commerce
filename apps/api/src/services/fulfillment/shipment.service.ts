/**
 * MCP full control 07 O8 — the Outbound page's shipment writes, moved out of routes/fulfillment.routes.ts so the page
 * and Claude's shipping tools write one way: create (one, bulk), print (buy) the label, hold, release, carrier/service,
 * void the label. The code is the routes' own, moved unchanged: the routes answer exactly as before
 * (routes/shipment-write-parity.vitest.test.ts, snapshots written by the route code before the move). Each function
 * answers what its route answered: a status code and a body (RouteAnswer).
 *
 * Every write runs in the caller's business (row-level security). An order Amazon ships never gets a shipment or a
 * label (07 O1, amazon-fulfilled-order.ts). Labels cost money: Sendcloud is a dry run unless
 * NEXUS_ENABLE_SENDCLOUD_REAL=true, Amazon Buy Shipping unless NEXUS_ENABLE_AMAZON_BUY_SHIPPING is set.
 */

import prisma from '../../db.js'
import { amazonFulfilledRefusal } from './amazon-fulfilled-order.js'
import { waitRefusal } from './order-wait.js'
import { recordRoutingDecision, resolveWarehouseForOrder, type RouteOrderResult } from '../order-routing.service.js'
import { trackingCarrierFrom } from './tracking-carrier.js'
import { shipToCountryOf, shipToOf } from '../orders/ship-to.js'
import {
  OTHER_CARRIER_KEY,
  isTrackingChannel,
  resolveTrackingCarrierKey,
  trackingCarrierByKey,
  trackingCarrierOptions,
  trackingUrlFor,
} from '@nexus/shared/tracking-carriers'
import { AnswerReply, answered, RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { BEFORE_LABEL_WHERE, SHIPMENT_IN_TRASH, UNLABELLED_STATUSES, moveShipment, releaseHeld, printLabelRefusal, shipmentStateRefusal } from './shipment-state.js'
import { personNow } from '../../lib/auth/person-now.js'
import { LEFT_STATUSES, shipShipment, type ShipSource } from './ship-shipment.service.js'
import { enqueueTrackingUpload } from './tracking-upload.service.js'
import { amazonLabelOptions, extrasOfRule, type LabelExtras } from './label-extras.js'
import { SERVICE_CHOSEN_ACTION, chosenService } from './service-by-hand.js'
import { VOID_CHECKED_ACTION, VOID_UNKNOWN_ACTION, isVoidUnconfirmed, labelStamp, voidUnconfirmedRefusal } from './void-unconfirmed.js'
import {
  claimLabelAttempt,
  isDefiniteBuyShippingRefusal,
  inProgress as labelInProgress,
  isDefiniteSendcloudRefusal,
  recordLabel,
  releaseLabelAttempt,
  sendcloudLabelData,
} from './label-attempt.js'
import { sendcloudCostEstimate, sendcloudMethodsForEstimate, type ShipmentCostSource } from './shipment-cost.js'
import { parcelLines } from './parcel-lines.js'
import { chosenServiceRate } from './shipment-read.service.js'
import { labelBoughtStateChanged, money as formatMoney, parsePickedRate, pickedRateRefusal, rateGone, sameService, sourceRefusal, voidedStateChanged } from './picked-rate.js'
import { pickBuyShippingService, type BuyShippingPick } from './buy-shipping-pick.js'
import { publishEvent } from '../../lib/events/publish.js'
import { worthOfPieces } from '../orders/line-money.js'
import { paymentOf, payOnDeliveryNames } from '../orders/unpaid.js'
import { lockWhoShips } from './order-lock.js'
import { CUSTOMS_PRODUCT, customsGaps, customsPieces, customsWords, leavesTheEu } from './customs-goods.js'
import { parcelWeightGrams } from './parcel-weight.js'
import { isStillPaid, stillPaidWhere } from './label-still-paid.js'
import { addressMovedWhere } from '../orders/address-moved.js'

// ── Outbound K4 (G5) — one way to create a shipment ─────────────────────────────────────────────────────────────
//
// Every shipment row is born in createOrderShipmentInTx: the Outbound single create, bulk create (page, Orders page,
// Claude), Amazon Buy Shipping and the split. Under a per-order advisory lock it refuses a second ROOT shipment (a
// shipment that is not a split child, not CANCELLED, not deleted), an order that is closed (cancelled, shipped,
// delivered, refunded, returned), an order whose parcel waits (order-wait.ts) and an order Amazon ships (07 O1). The partial unique index
// "Shipment_one_root_per_order" (migration 20261209k_shipment_one_root) holds the same rule in the database.

/** Order statuses that never get a new shipment. */
export const CLOSED_ORDER_STATUSES = ['CANCELLED', 'SHIPPED', 'DELIVERED', 'REFUNDED', 'RETURNED'] as const

/** Orders that are over: no label is bought any more. A shipped one may still have a second parcel. */
const NO_LABEL_FOR: readonly string[] = ['CANCELLED', 'REFUNDED']

/** Which path created a shipment (the `source` of `shipment.created`). */
export type ShipmentCreateSource = 'outbound' | 'bulk' | 'buy-shipping' | 'split' | 'ship' | 'part-ship'

export type ShipmentCreateRefusalCode = 'ORDER_NOT_FOUND' | 'AMAZON_FULFILLED' | 'ORDER_CLOSED' | 'ORDER_WAITS' | 'CANCEL_OPEN' | 'CHANGE_OPEN' | 'BUYER_BLOCKED' | 'SHIPMENT_EXISTS'
export interface ShipmentCreateRefusal {
  status: number
  body: { error: string; code: ShipmentCreateRefusalCode; orderStatus?: string; shipmentId?: string; until?: string | null }
}

export type ShipmentWarehouseSource = 'EXPLICIT_OVERRIDE' | 'HOLD_WAREHOUSE' | 'SHARED_STOCK' | 'RULE_MATCH' | 'DEFAULT' | string
/** The choice and its evidence (`ruleId`, `scoreSummary` from the engine; null otherwise), written to RoutingDecision. */
export interface ShipmentWarehouseChoice {
  warehouseId: string | null
  source: ShipmentWarehouseSource
  ruleName: string | null
  ruleId: string | null
  scoreSummary: RouteOrderResult['scoreSummary'] | null
}

type Db = any // the request's prisma or a transaction client (apps/api is not strict)

/**
 * D2 — the warehouse a new shipment ships from: the caller's choice > the warehouse of the location holding the
 * order's open own-warehouse hold (the most units; a tie goes to the oldest hold) > the routing engine (shared
 * stock, rules, scored fallback) > the default warehouse.
 */
export async function resolveShipmentWarehouse(
  db: Db,
  order: { id: string; channel: string; marketplace: string | null; customerName?: string | null; shippingAddress: unknown; shippingAddressOverride?: unknown },
  explicitWarehouseId?: string | null,
): Promise<ShipmentWarehouseChoice> {
  if (explicitWarehouseId) return { warehouseId: explicitWarehouseId, source: 'EXPLICIT_OVERRIDE', ruleName: null, ruleId: null, scoreSummary: null }
  const holds: Array<{ quantity: number; stockLevel: { location: { warehouseId: string | null } | null } | null }> = await db.stockReservation.findMany({
    where: { orderId: order.id, releasedAt: null, consumedAt: null, stockLevel: { location: { type: 'WAREHOUSE', warehouseId: { not: null } } } },
    select: { quantity: true, stockLevel: { select: { location: { select: { warehouseId: true } } } } },
    orderBy: { createdAt: 'asc' },
  })
  const units = new Map<string, number>()
  for (const hold of holds) {
    const wh = hold.stockLevel?.location?.warehouseId
    if (wh) units.set(wh, (units.get(wh) ?? 0) + hold.quantity)
  }
  let held: string | null = null
  for (const [wh, n] of units) if (held === null || n > units.get(held)!) held = wh
  if (held) return { warehouseId: held, source: 'HOLD_WAREHOUSE', ruleName: null, ruleId: null, scoreSummary: null }

  const routing = await resolveWarehouseForOrder({
    channel: order.channel as any,
    marketplace: order.marketplace as any,
    shippingCountry: shipToCountryOf(order),
    orderId: order.id, // shared stock step 4: pool units ship from the lender's address
  })
  if (routing.warehouseId) {
    return { warehouseId: routing.warehouseId, source: routing.source, ruleName: routing.ruleName, ruleId: routing.ruleId, scoreSummary: routing.scoreSummary ?? null }
  }
  const fallback = await db.warehouse.findFirst({ where: { isDefault: true }, select: { id: true } })
  return { warehouseId: fallback?.id ?? null, source: 'DEFAULT', ruleName: null, ruleId: null, scoreSummary: null }
}

/**
 * The one creator of a Shipment row. Run it inside `prisma.$transaction`: it takes the per-order lock first, so two
 * creates for one order are serialised and the second sees the first's root. Returns the refusal instead of
 * throwing; nothing was written then.
 *
 * - `splitFrom`: a split creates a CHILD of that shipment (splitFromShipmentId = the parcel set's root) with `items`;
 *   the root, order-status and Amazon checks do not apply (the parent already passed them).
 * - `warehouseId`: resolve it before the transaction with resolveShipmentWarehouse (the routing engine reads through
 *   the request's client); missing, it is resolved here.
 * - `source`: which path creates it, carried on the event (default: split / buy-shipping / outbound from the args).
 * Outbound T7 — writes `shipment.created` to the outbox in the caller's transaction (publishEvent): it is relayed
 * only once the create commits, and a rolled-back create publishes nothing.
 */
export async function createOrderShipmentInTx(tx: Db, args: {
  order: { id: string }
  warehouseId?: string | null
  carrierCode?: string | null
  status?: 'DRAFT' | 'ON_HOLD' | 'LABEL_PRINTED'
  serviceCode?: string | null
  held?: { reason: string | null } | null
  label?: { trackingNumber: string | null; labelUrl: string | null; labelPrintedAt: Date; costCents: number | null; currencyCode: string | null; costSource?: ShipmentCostSource | null }
  splitFrom?: { id: string; splitFromShipmentId: string | null }
  items?: Array<{ orderItemId: string | null; productId: string | null; sku: string; quantity: number }>
  source?: ShipmentCreateSource
  /** What the shipping rule also asks for (label-extras.ts). */
  extras?: LabelExtras | null
}): Promise<{ ok: true; shipment: any; refusal?: undefined } | { ok: false; shipment?: undefined; refusal: ShipmentCreateRefusal }> {
  await lockWhoShips(tx, args.order.id)

  // The order row is locked (FOR KEY SHARE) until the create commits, so it cannot be deleted under the insert: without
  // the lock a delete that commits in between (an order purge; the local stack's reseed) made the insert's foreign-key
  // check fail (P2003 Shipment_orderId_fkey → 500). A delete that wins the race returns no row here: ORDER_NOT_FOUND.
  // Decide on THIS row: a later plain read could already see an order written again with the same id.
  const locked = await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${args.order.id} FOR KEY SHARE` as Array<{ id: string }>
  const order = locked.length ? await tx.order.findUnique({ where: { id: args.order.id }, include: { items: true } }) : null
  if (!order) return { ok: false, refusal: { status: 404, body: { error: 'Order not found', code: 'ORDER_NOT_FOUND' } } }

  if (!args.splitFrom) {
    // 07 O1 — never a parcel for an order Amazon ships (FBA, MCF; fail closed).
    const amazonShips = await amazonFulfilledRefusal(tx, order)
    if (amazonShips) return { ok: false, refusal: { status: 400, body: amazonShips } }
    if ((CLOSED_ORDER_STATUSES as readonly string[]).includes(order.status)) {
      return { ok: false, refusal: { status: 409, body: { error: `This order is ${order.status}: it gets no new shipment.`, code: 'ORDER_CLOSED', orderStatus: order.status } } }
    }
    // The buyer was asked, or somebody holds it: no parcel until the wait ends (by itself, by the time).
    const waits = waitRefusal(order)
    if (waits) return { ok: false, refusal: waits }
    const root = await tx.shipment.findFirst({
      where: { orderId: order.id, splitFromShipmentId: null, status: { not: 'CANCELLED' }, deletedAt: null },
      select: { id: true },
    })
    if (root) {
      return { ok: false, refusal: { status: 409, body: { error: 'This order already has a shipment.', code: 'SHIPMENT_EXISTS', shipmentId: root.id } } }
    }
  }

  const warehouseId = args.warehouseId !== undefined ? args.warehouseId : (await resolveShipmentWarehouse(tx, order)).warehouseId
  const items = args.items ?? order.items.map((it: any) => ({ orderItemId: it.id, productId: it.productId, sku: it.sku, quantity: it.quantity }))
  const status = args.status ?? 'DRAFT'
  const shipment = await tx.shipment.create({
    data: {
      orderId: order.id,
      warehouseId,
      carrierCode: (args.carrierCode as any) ?? 'SENDCLOUD',
      serviceCode: args.serviceCode ?? null,
      status: status as any,
      splitFromShipmentId: args.splitFrom ? (args.splitFrom.splitFromShipmentId ?? args.splitFrom.id) : null,
      ...(args.held ? { heldAt: new Date(), heldReason: args.held.reason } : {}),
      ...(args.label ?? {}),
      ...(args.extras ? { labelExtras: args.extras } : {}),
      items: { create: items },
    },
    include: { items: true },
  })
  await publishEvent(tx, 'shipment.created', {
    shipmentId: shipment.id,
    orderId: order.id,
    warehouseId: shipment.warehouseId ?? null,
    carrierCode: String(shipment.carrierCode),
    splitFromShipmentId: shipment.splitFromShipmentId ?? null,
    source: args.source ?? (args.splitFrom ? 'split' : args.carrierCode === 'AMAZON_BUY_SHIPPING' ? 'buy-shipping' : 'outbound'),
  })
  return { ok: true, shipment }
}

/** True when a write hit "Shipment_one_root_per_order" (a create the lock did not see; answered as SHIPMENT_EXISTS). */
export function isOneRootViolation(error: unknown): boolean {
  const e = error as { code?: string; message?: string; meta?: { target?: unknown } } | null
  const text = `${e?.message ?? ''} ${JSON.stringify(e?.meta ?? {})}`
  return (e?.code === 'P2002' || e?.code === '23505' || /unique/i.test(text)) && text.includes('Shipment_one_root_per_order')
}

const SHIPMENT_EXISTS_REFUSAL: ShipmentCreateRefusal = { status: 409, body: { error: 'This order already has a shipment.', code: 'SHIPMENT_EXISTS' } }

/** POST /fulfillment/shipments — one DRAFT shipment for an order (07 O1: never for an order Amazon ships). */
export async function createShipmentForOrder(body: { orderId: string; warehouseId?: string; carrierCode?: string }, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    if (!body.orderId) return reply.code(400).send({ error: 'orderId is required' })

    const order = await prisma.order.findUnique({ where: { id: body.orderId } })
    if (!order) return reply.code(404).send({ error: 'Order not found' })
    const warehouse = await resolveShipmentWarehouse(prisma, order, body.warehouseId)

    let made: Awaited<ReturnType<typeof createOrderShipmentInTx>>
    try {
      made = await prisma.$transaction((tx) => createOrderShipmentInTx(tx, { order, warehouseId: warehouse.warehouseId, carrierCode: body.carrierCode }))
    } catch (error) {
      if (!isOneRootViolation(error)) throw error
      made = { ok: false, refusal: SHIPMENT_EXISTS_REFUSAL }
    }
    if (!made.ok) return reply.code(made.refusal.status).send(made.refusal.body)
    await recordRoutingDecision(order.id, warehouse) // after the commit; never throws
    if (body.carrierCode) await serviceChosenByHand(made.shipment.id, made.shipment)
    return made.shipment
  })())
}

/**
 * POST /fulfillment/shipments/:id/print-label — buys the label (MANUAL: none; Sendcloud; Amazon Buy Shipping). Money.
 *
 * Outbound v2 — `body` may carry the rate the person picked (picked-rate.ts): the server quotes again and buys that
 * service at no more than the price seen, or nothing (409 RATE_GONE / PRICE_CHANGED). No body = the old choice.
 */
export async function printShipmentLabel(id: string, log: RouteLog, body?: unknown): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const parsed = parsePickedRate(body)
    if (parsed.ok === false) return reply.code(400).send(parsed.body)
    const picked = parsed.picked
    const shipment = await prisma.shipment.findUnique({
      where: { id },
      include: {
        warehouse: true,
        items: { select: { orderItemId: true, quantity: true } },
        order: {
          include: {
            fiscalInvoice: { select: { invoiceNumber: true } },
            items: {
              include: {
                product: { select: CUSTOMS_PRODUCT },
              },
            },
          },
        },
      },
    })
    if (!shipment) return reply.code(404).send({ error: 'Shipment not found' })
    if (shipment.deletedAt) return reply.code(409).send(SHIPMENT_IN_TRASH)
    // Outbound T1 (N5) — never a second label: refused before any carrier call.
    const labelRefused = printLabelRefusal(shipment)
    if (labelRefused) return reply.code(409).send(labelRefused)
    if (!shipment.order) {
      return reply.code(400).send({ error: 'Shipment has no order; cannot print label.' })
    }

    const order = shipment.order
    // Part shipments — the label is for THIS parcel's lines (weight, Buy Shipping itemList, Sendcloud parcel_items and
    // declared value), not the whole order: a parcel with no items, or with every line in full, is the whole order.
    const parcelSet = parcelLines(order.items, shipment.items)
    const parcelItemsOfOrder = parcelSet.lines
    // 07 O1 — no carrier label for an order Amazon ships (FBA, MCF; fail closed), before any carrier call.
    const amazonShips = await amazonFulfilledRefusal(prisma, order)
    if (amazonShips) return reply.code(400).send(amazonShips)
    // The parcel waits: no label on any carrier, MANUAL too. The claim below asks again under the order's lock.
    const waits = waitRefusal(order)
    if (waits) return reply.code(waits.status).send(waits.body)
    // An order that is over gets no label: before, only "Mark shipped" said no, and the label was paid by then.
    if (NO_LABEL_FOR.includes(order.status)) {
      return reply.code(409).send({ error: `This order is ${order.status === 'REFUNDED' ? 'paid back' : 'cancelled'}: no label is bought for it.`, code: 'NO_LABEL_ORDER_OVER', orderStatus: order.status })
    }
    // Not paid yet, and nobody said that it goes all the same (`notPaidOk`): asked once, never a block.
    if ((body as { notPaidOk?: unknown } | null | undefined)?.notPaidOk !== true && paymentOf(order, await payOnDeliveryNames()) === 'NOT_PAID') {
      return reply.code(409).send({ error: 'This order is not paid yet: the channel says so. Nothing was bought.', code: 'NOT_PAID' })
    }

    // CR.4: shared inputs that every carrier branch needs. Pulled
    // out of the Sendcloud-specific path so AMAZON_BUY_SHIPPING +
    // MANUAL can reuse the address normalization + weight resolver
    // + customs item map without duplication.

    // O.17: address preflight, per carrier (an Amazon order has no street in Nexus: Buy Shipping and MANUAL go on,
    // Sendcloud is refused in plain words). Errors block; warnings are logged but don't block.
    const carrierCode = shipment.carrierCode ?? 'SENDCLOUD'
    // A picked rate is only bought where this parcel's label is bought (MANUAL has no rates).
    if (picked) {
      const wrongSource = sourceRefusal(picked, carrierCode)
      if (wrongSource) return reply.code(409).send(wrongSource)
    }
    {
      const { checkLabelAddress } = await import('../address-validation/index.js')
      const check = checkLabelAddress(order, carrierCode)
      if ('body' in check) return reply.code(400).send(check.body)
      if (check.warnings.length > 0) {
        log.warn({ shipmentId: id, warnings: check.warnings }, '[print-label] address warnings')
      }
    }

    // The effective ship-to (the Nexus override, else the channel address in any channel's spelling). The claim
    // below is taken against the shipment version read here, so an address edit after this read refuses the buy.
    const shipTo = shipToOf(order)
    const addr = {
      name: shipTo.name || 'Customer',
      address: shipTo.line1 ?? '',
      address_2: shipTo.line2 ?? undefined,
      city: shipTo.city ?? '',
      postal_code: shipTo.postalCode ?? '',
      country: shipTo.countryCode ?? 'IT',
      country_state: shipTo.state ?? undefined,
      telephone: shipTo.phone ?? undefined,
      email: order.customerEmail || undefined,
    }

    // One rule for the weight, the same as in the price list (parcel-weight.ts).
    const weightKg = parcelWeightGrams(shipment.weightGrams, parcelItemsOfOrder) / 1000

    // CR.4 — branch on carrierCode (read above). Default fall-through is SENDCLOUD
    // for backward compat with the O.8 contract.

    // ── MANUAL ──────────────────────────────────────────────────
    // No live carrier integration; operator pastes a tracking number
    // separately. Mark LABEL_PRINTED so the rest of the pipeline
    // (pack/ship transitions, channel pushback once a tracking
    // number is set manually) treats this shipment as ready to ship.
    // No Sendcloud / Amazon round-trip; no labelUrl set.
    if (carrierCode === 'MANUAL') {
      const moved = await moveShipment({
        id,
        from: shipment.status,
        to: 'LABEL_PRINTED',
        where: { labelUrl: null, sendcloudParcelId: null },
        data: { labelPrintedAt: new Date(), version: { increment: 1 } },
      })
      if (!moved.ok) return reply.code(409).send(moved.refusal)
      const updated = moved.row
      await prisma.trackingEvent.create({
        data: {
          shipmentId: id,
          occurredAt: new Date(),
          code: 'ANNOUNCED',
          description: 'Manual carrier — operator will paste tracking number',
          source: 'MANUAL',
        },
      })
      return {
        ...updated,
        _hint: 'No label generated. Open the shipment drawer and paste the carrier-issued tracking number to push it to the channel.',
      }
    }

    // ── AMAZON_BUY_SHIPPING ────────────────────────────────────
    // Only valid for AMAZON-channel orders. Pulls the operator's
    // ship-from address from the bound Warehouse (was hardcoded
    // Riccione before CR.4 — broken for any other warehouse).
    // amazonOrderId from order.channelOrderId; itemList from the
    // order items, mapping our internal id → Amazon's OrderItemId
    // which lives in amazonMetadata.OrderItemId.
    if (carrierCode === 'AMAZON_BUY_SHIPPING') {
      if (order.channel !== 'AMAZON') {
        return reply.code(400).send({
          error: 'Amazon Buy Shipping is only valid for Amazon-channel orders.',
          code: 'BUY_SHIPPING_WRONG_CHANNEL',
        })
      }
      const wh = shipment.warehouse
      if (!wh || !wh.addressLine1 || !wh.city || !wh.postalCode || !wh.country) {
        return reply.code(400).send({
          error: 'Bound warehouse has no address. Set ship-from in /fulfillment/stock.',
          code: 'WAREHOUSE_ADDRESS_MISSING',
        })
      }

      const itemList = parcelItemsOfOrder.map((it) => {
        const meta = it.amazonMetadata as any
        // Prefer Amazon's OrderItemId from the metadata; fall back to
        // our internal id only if missing (rare — pre-O.x rows).
        return {
          orderItemId: meta?.OrderItemId ?? meta?.orderItemId ?? it.id,
          quantity: it.quantity,
        }
      })

      const buyShipping = await import('../amazon-pushback/buy-shipping.js')
      // Asked for with the prices and with the purchase alike (label-extras.ts), as the rate shop did for the price on the button.
      const wishes = await prisma.carrier.findFirst({ where: { code: 'AMAZON_BUY_SHIPPING' }, select: { preferences: true } })
      const shippingServiceOptions = amazonLabelOptions(shipment.labelExtras, wishes?.preferences)
      // T11 (G12) — claim the shipment and write the awaited audit row before any carrier call.
      const claim = await claimLabelAttempt(id, 'AMAZON_BUY_SHIPPING', log, shipment.version)
      if (!claim.ok) return reply.code(409).send(claim.refusal)
      const attemptId = claim.attemptId
      let chosen
      try {
        // The service bound by the rate pick (PATCH /service) or a rule; the cheapest-eligible one when none is bound.
        const eligibility = await buyShipping.getEligibleShippingServices({
          amazonOrderId: order.channelOrderId,
          itemList,
          shipFromAddress: {
            name: wh.name,
            addressLine1: wh.addressLine1,
            addressLine2: wh.addressLine2 ?? undefined,
            city: wh.city,
            postalCode: wh.postalCode,
            countryCode: wh.country,
          },
          weightGrams: Math.round(weightKg * 1000),
          shippingServiceOptions,
        })
        if (eligibility.length === 0) {
          await releaseLabelAttempt(id, attemptId)
          return reply.code(400).send({
            error: 'No eligible Amazon Buy Shipping services for this order.',
            code: 'NO_ELIGIBLE_SERVICES',
          })
        }
        // The picked service (offer id → ShippingServiceId → name), else the cheapest when none was picked. A pick
        // Amazon no longer offers buys nothing: never another service in its place.
        // Outbound v2 — a picked rate in the body decides: the offers of that service (its name, within the picked
        // carrier), the cheapest of them; none → RATE_GONE. Its price is checked against the body below.
        let pick: BuyShippingPick
        if (picked) {
          const same = eligibility.filter((s) => sameService(picked, { carrier: s.carrierName, serviceName: s.shippingServiceName }))
          pick = same.length ? pickBuyShippingService(same, { serviceCode: null, serviceName: null }) : { kind: 'gone' }
          if (pick.kind === 'gone') {
            await releaseLabelAttempt(id, attemptId)
            return reply.code(409).send(rateGone(picked))
          }
        } else {
          pick = pickBuyShippingService(eligibility, { serviceCode: shipment.serviceCode, serviceName: shipment.serviceName })
        }
        if (pick.kind === 'gone') {
          await releaseLabelAttempt(id, attemptId)
          return reply.code(409).send({
            error: `Amazon no longer offers the picked service (${shipment.serviceName ?? shipment.serviceCode}) for this order. Nothing was bought: compare the rates again and pick a service.`,
            code: 'RATE_GONE',
          })
        }
        chosen = pick.service
      } catch (e: any) {
        // The rate lookup buys nothing: whatever went wrong, the claim is released.
        await releaseLabelAttempt(id, attemptId)
        log.warn({ err: e, shipmentId: id }, '[print-label] Buy Shipping rejected')
        return reply.code(502).send({
          error: `Amazon Buy Shipping: ${e?.message ?? String(e)}`,
          code: 'BUY_SHIPPING_FAILED',
        })
      }
      // Outbound v2 — the picked rate: never a service other than the one picked, never above the price seen. Nothing is
      // bought on a refusal; the claim is released.
      if (picked) {
        const refusal = pickedRateRefusal(picked, chosen
          ? { carrier: chosen.carrierName, serviceName: chosen.shippingServiceName, priceCents: Math.round(chosen.rate.amount * 100), currencyCode: chosen.rate.currencyCode }
          : null)
        if (refusal) {
          await releaseLabelAttempt(id, attemptId)
          return reply.code(409).send(refusal)
        }
      }
      let purchased
      try {
        // Merchant Fulfillment v0 createShipment takes no client reference / idempotency key (T11): the claim above
        // is what keeps a second purchase out.
        purchased = await buyShipping.createShipment(
          {
            amazonOrderId: order.channelOrderId,
            itemList,
            shipFromAddress: {
              name: wh.name,
              addressLine1: wh.addressLine1,
              addressLine2: wh.addressLine2 ?? undefined,
              city: wh.city,
              postalCode: wh.postalCode,
              countryCode: wh.country,
            },
            weightGrams: Math.round(weightKg * 1000),
            shippingServiceOptions,
          },
          { shippingServiceId: chosen.shippingServiceId, shippingServiceOfferId: chosen.shippingServiceOfferId },
        )
      } catch (e: any) {
        if (isDefiniteBuyShippingRefusal(e)) {
          await releaseLabelAttempt(id, attemptId)
          log.warn({ err: e, shipmentId: id }, '[print-label] Buy Shipping rejected')
          return reply.code(502).send({
            error: `Amazon Buy Shipping: ${e?.message ?? String(e)}`,
            code: 'BUY_SHIPPING_FAILED',
          })
        }
        // No answer / timeout: Amazon may have bought the label. The claim stays (a retry is refused for 15 minutes);
        // the reconcile job then raises a "check Seller Central" notice.
        log.error({ err: e, shipmentId: id, attemptId }, '[print-label] Buy Shipping outcome unknown; claim kept')
        void (await import('../audit-log.service.js')).auditLogService.write({
          entityType: 'Shipment', entityId: id, userId: personNow(), action: 'label-purchase-unknown',
          metadata: { attemptId, carrier: 'AMAZON_BUY_SHIPPING', error: String(e?.message ?? e).slice(0, 300) },
        })
        return reply.code(502).send({
          error: 'Amazon Buy Shipping did not answer. The label may have been bought: check Seller Central before printing again.',
          code: 'LABEL_STATE_UNKNOWN',
        })
      }

      const recorded = await recordLabel(id, attemptId, {
        trackingNumber: purchased.trackingId,
        // Amazon doesn't expose a public tracking URL for Buy
        // Shipping pre-pickup; the tracking page on Seller Central
        // requires auth. Leave trackingUrl null until carrier
        // status returns a public deeplink.
        trackingUrl: null,
        // Buy Shipping returns base64 PDF, not a hosted URL. We
        // store a data: URL so the existing print flow can stream
        // it; CR.16 will move this to S3 with a presigned URL.
        labelUrl: purchased.labelData
          ? `data:application/pdf;base64,${purchased.labelData}`
          : null,
        serviceCode: purchased.shippingServiceId,
        // The service bought (e.g. "UPS Standard"), not the carrier: the carrier goes in trackingCarrier below.
        serviceName: chosen.shippingServiceName || purchased.carrierName,
        // T8 (N2) — the real carrier, for the channel's tracking upload.
        trackingCarrier: trackingCarrierFrom('buy-shipping', id, purchased.carrierName),
        // T11 (N6) — Amazon's ShipmentId of the label, needed to void it.
        carrierShipmentId: purchased.amazonShipmentId ?? null,
        costCents: Math.round(purchased.rate.amount * 100),
        currencyCode: purchased.rate.currencyCode,
        // T3 (S3) — the charge Amazon returned at purchase.
        costSource: 'BUY_SHIPPING_QUOTE' satisfies ShipmentCostSource,
        labelPrintedAt: new Date(),
      })
      if (!recorded.ok) {
        // buy-shipping.ts answers 'Unknown' / 0 when Amazon named no carrier / no rate: never shown as a fact.
        const amount = Number(purchased.rate?.amount)
        const outcome = await handleUnrecordedLabel(id, {
          attemptId, carrier: 'AMAZON_BUY_SHIPPING', labelCarrier: purchased.carrierName && purchased.carrierName !== 'Unknown' ? purchased.carrierName : null,
          carrierShipmentId: purchased.amazonShipmentId ?? null, trackingNumber: purchased.trackingId ?? null,
          costCents: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null, currencyCode: purchased.rate?.currencyCode ?? null, priceIsEstimate: false,
        }, log)
        if (outcome.recorded) return outcome.row
        return reply.code(409).send({
          ...labelBoughtStateChanged({
            from: shipment.status, carrier: 'AMAZON_BUY_SHIPPING', carrierShipmentId: purchased.amazonShipmentId ?? null, trackingNumber: purchased.trackingId ?? null,
            error: outcome.error,
          }),
          held: outcome.held,
        })
      }
      const updated = recorded.row

      await prisma.trackingEvent.create({
        data: {
          shipmentId: id,
          occurredAt: new Date(),
          code: 'ANNOUNCED',
          description: `Buy Shipping label purchased (${purchased.carrierName})`,
          source: 'AMAZON_BUY_SHIPPING',
        },
      })

      const { auditLogService } = await import('../audit-log.service.js')
      void auditLogService.write({
        entityType: 'Shipment',
        entityId: id,
        userId: personNow(),
        action: 'print-label',
        before: { status: shipment.status },
        after: {
          status: 'LABEL_PRINTED',
          trackingNumber: purchased.trackingId,
          carrierCode: 'AMAZON_BUY_SHIPPING',
        },
        metadata: {
          dryRun: purchased.dryRun ?? false,
          carrier: purchased.carrierName,
          costCents: Math.round(purchased.rate.amount * 100),
          weightKg,
          country: addr.country,
        },
      })

      return updated
    }

    // ── SENDCLOUD (default) ─────────────────────────────────────
    // O.8: real Sendcloud call (replaces the B.4 stub). The
    // sendcloud module returns mock data when
    // NEXUS_ENABLE_SENDCLOUD_REAL=false (the default), so this path
    // works end-to-end in dryRun mode without ever touching
    // Sendcloud. resolveCredentials() throws SendcloudError with a
    // clean 400 message if the carrier isn't connected.
    // CR.10: pass the shipment's warehouseId so the resolver picks
    // up the warehouse-bound CarrierAccount when set; null/undefined
    // falls through to the primary Carrier credentials.
    const sendcloud = await import('../sendcloud/index.js')
    let creds
    try {
      creds = await sendcloud.resolveCredentials(shipment.warehouseId)
    } catch (e: any) {
      if (e instanceof sendcloud.SendcloudError) {
        return reply.code(e.status).send({ error: e.message, code: e.code })
      }
      throw e
    }

    // Parcel items for customs declaration. Sendcloud uses these for
    // international shipments + ignores for domestic. HS code +
    // country-of-origin live on Product (per schema comment 1746).
    // The value of one piece is what the buyer paid for it (orders/line-money.ts).
    const worth = worthOfPieces(order, parcelItemsOfOrder)
    // Outside the EU nothing is guessed: a piece without words, weight or customs number stops the purchase (customs-goods.ts).
    const abroad = leavesTheEu(addr.country)
    const goods = await customsPieces(parcelItemsOfOrder)
    const gaps = abroad ? customsGaps(goods) : []
    if (gaps.length > 0) return reply.code(409).send({ error: customsWords(addr.country, gaps), code: 'CUSTOMS_DATA', gaps })
    const parcelItems = parcelItemsOfOrder.map((it, i) => ({
      description: goods[i].words ?? it.product?.sku ?? it.sku,
      quantity: it.quantity,
      weight: ((goods[i].grams ?? 100) / 1000).toFixed(3), // inside the EU nobody reads it
      value: worth[i].each.toFixed(2),
      hs_code: goods[i].hsCode ?? undefined,
      origin_country: goods[i].originCountry ?? undefined,
      sku: it.sku,
    }))

    // Service map lookup: which Sendcloud shipping_method to use for
    // this (channel, marketplace). Returns null when no rule maps —
    // Sendcloud auto-picks based on dimensions + destination.
    // CR.22: pass destinationCountry so resolveServiceMap can
    // auto-fallback to a tier-matched service (DOMESTIC/EU →
    // STANDARD, INTL → EXPRESS) when no exact mapping exists.
    const serviceId = await sendcloud.resolveServiceMap(
      order.channel,
      order.marketplace,
      shipment.warehouseId,
      addr.country,
    )

    // CR.11: sender_address from the bound Warehouse. Sendcloud
    // uses the integration default when omitted; passing an explicit
    // ID lets multi-warehouse operators ship from the right origin.
    const senderId = shipment.warehouse?.sendcloudSenderId ?? undefined

    // T3 (S3 / D6) — the method prices for the label's cost estimate. Read before the claim (it buys nothing); a
    // failure or a slow answer only leaves the cost unknown.
    const methods = await sendcloudMethodsForEstimate(() => sendcloud.listShippingMethods(creds, { weightKg, toCountry: addr.country }))

    // Outbound v2 — the picked rate: the method of that service (by name, within the picked carrier) at no more than the
    // price seen, else nothing is bought. The same read is the quote (a failed read quotes nothing → RATE_GONE).
    let pickedMethodId: number | null = null
    if (picked) {
      const quoted = methods.map((m) => ({ source: 'SENDCLOUD', carrier: m.carrier, serviceName: m.name, serviceCode: String(m.id), id: m.id, price: m.price }))
      const match = chosenServiceRate(quoted, { carrierCode: 'SENDCLOUD', trackingCarrier: picked.carrier || null, serviceCode: null, serviceName: picked.serviceName })
      const refusal = pickedRateRefusal(picked, match && Number.isFinite(match.price) && match.price > 0
        ? { carrier: match.carrier, serviceName: match.serviceName, priceCents: Math.round(match.price * 100), currencyCode: 'EUR' } // Sendcloud prices are EUR (shipment-cost.ts)
        : null)
      if (refusal) return reply.code(409).send(refusal)
      pickedMethodId = Number(match!.id)
    }

    // T11 (G12) — claim the shipment and write the awaited audit row before the charge.
    const claim = await claimLabelAttempt(id, 'SENDCLOUD', log, shipment.version)
    if (!claim.ok) return reply.code(409).send(claim.refusal)
    const attemptId = claim.attemptId

    const input = {
      ...addr,
      weight: weightKg.toFixed(3),
      order_number: order.channelOrderId,
      total_order_value: (parcelSet.whole ? Number(order.totalPrice) : worth.reduce((sum, w) => sum + w.all, 0)).toFixed(2),
      total_order_value_currency: order.currencyCode ?? 'EUR',
      shipment: pickedMethodId != null ? { id: pickedMethodId } : serviceId ? { id: serviceId } : undefined,
      sender_address: senderId,
      parcel_items: parcelItems.length > 0 ? parcelItems : undefined,
      // Outside the EU: a sale of goods, and the number of its paper (the invoice, else the order).
      ...(abroad ? { customs_shipment_type: 2, customs_invoice_nr: order.fiscalInvoice?.invoiceNumber ?? order.channelOrderId } : {}),
      // T11 — the attempt id: Sendcloud keeps external_reference unique, so this attempt makes one parcel at most, and
      // the reconcile job finds it by this id after a lost answer.
      external_reference: attemptId,
      request_label: true,
    }

    let parcel
    try {
      parcel = await sendcloud.createParcel(creds, input)
    } catch (e: any) {
      if (isDefiniteSendcloudRefusal(e)) {
        await releaseLabelAttempt(id, attemptId)
        log.warn({ err: e, shipmentId: id }, '[print-label] Sendcloud rejected')
        return reply.code(502).send({
          error: `Sendcloud: ${e.message}`,
          code: e.code,
        })
      }
      // 5xx, no answer, timeout: Sendcloud may have made the parcel. The claim stays (a retry is refused for 15
      // minutes); the reconcile job then looks the parcel up by the attempt id.
      log.error({ err: e, shipmentId: id, attemptId }, '[print-label] Sendcloud outcome unknown; claim kept')
      void (await import('../audit-log.service.js')).auditLogService.write({
        entityType: 'Shipment', entityId: id, userId: personNow(), action: 'label-purchase-unknown',
        metadata: { attemptId, carrier: 'SENDCLOUD', error: String(e?.message ?? e).slice(0, 300) },
      })
      return reply.code(502).send({
        error: 'Sendcloud did not answer. The label may have been made; Nexus checks with Sendcloud within 25 minutes. Do not print again before then.',
        code: 'LABEL_STATE_UNKNOWN',
      })
    }

    const estimate = sendcloudCostEstimate(methods, parcel)
    const recorded = await recordLabel(id, attemptId, { ...sendcloudLabelData(id, parcel), ...(estimate ?? {}) })
    if (!recorded.ok) {
      const outcome = await handleUnrecordedLabel(id, {
        attemptId, carrier: 'SENDCLOUD', labelCarrier: parcel.carrier?.code ?? null,
        carrierShipmentId: String(parcel.id), trackingNumber: parcel.tracking_number ?? null,
        costCents: estimate?.costCents ?? null, currencyCode: estimate?.currencyCode ?? null, priceIsEstimate: true,
      }, log)
      if (outcome.recorded) return outcome.row
      return reply.code(409).send({
        ...labelBoughtStateChanged({
          from: shipment.status, carrier: 'SENDCLOUD', carrierShipmentId: String(parcel.id), trackingNumber: parcel.tracking_number ?? null,
          error: outcome.error,
        }),
        held: outcome.held,
      })
    }
    const updated = recorded.row

    // CR.3: bump Carrier.lastUsedAt so the marketplace UI's "active"
    // sort surfaces recently-used carriers first. Fire-and-forget;
    // a counter blip shouldn't fail label-print.
    void prisma.carrier
      .updateMany({
        where: { code: 'SENDCLOUD' },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => { /* */ })

    // Seed the timeline with the initial ANNOUNCED event so the
    // drawer / branded tracking page have something to render before
    // the first carrier scan webhook arrives.
    await prisma.trackingEvent.create({
      data: {
        shipmentId: id,
        occurredAt: new Date(),
        code: 'ANNOUNCED',
        description: 'Label generated, awaiting carrier pickup',
        source: 'SENDCLOUD',
        carrierRawCode: String(parcel.status?.id ?? ''),
      },
    })

    // O.39: audit. Includes mode (real vs dryRun) so post-incident
    // forensics can distinguish "we sent this to Sendcloud" from
    // "we mocked this in dryRun".
    const { auditLogService } = await import('../audit-log.service.js')
    const mode = sendcloud.getSendcloudMode()
    void auditLogService.write({
      entityType: 'Shipment',
      entityId: id,
      userId: personNow(),
      action: 'print-label',
      before: { status: shipment.status },
      after: {
        status: 'LABEL_PRINTED',
        sendcloudParcelId: String(parcel.id),
        trackingNumber: parcel.tracking_number,
      },
      metadata: { dryRun: mode.dryRun, env: mode.env, weightKg, country: addr.country, carrierCode: 'SENDCLOUD' },
    })

    return updated
  })())
}

/** A label bought at the carrier whose claim was lost before `recordLabel` could write it (LABEL_BOUGHT_STATE_CHANGED). */
interface UnrecordedLabel {
  attemptId: string
  /** Where it was bought: SENDCLOUD, AMAZON_BUY_SHIPPING. */
  carrier: string
  /** The carrier that moves the parcel (DPD, brt …), when known. */
  labelCarrier: string | null
  carrierShipmentId: string | null
  trackingNumber: string | null
  /** null = not known (Amazon answered no rate / 0; no Sendcloud estimate). */
  costCents: number | null
  currencyCode: string | null
  /** Sendcloud's price is the method estimate, not the charge. */
  priceIsEstimate: boolean
}

/** "Amazon Buy Shipping (DPD), Amazon shipment …, tracking …, €6.40" — the paid label, in the words every answer uses. */
export function unrecordedLabelWords(label: UnrecordedLabel): string {
  const where = `${carrierName(label.carrier)}${label.labelCarrier ? ` (${label.labelCarrier})` : ''}`
  const shipmentWord = label.carrier === 'SENDCLOUD' ? 'Sendcloud parcel' : label.carrier === 'AMAZON_BUY_SHIPPING' ? 'Amazon shipment' : 'carrier shipment'
  const ids = [
    label.carrierShipmentId ? `${shipmentWord} ${label.carrierShipmentId}` : null,
    label.trackingNumber ? `tracking ${label.trackingNumber}` : null,
  ].filter(Boolean).join(', ') || 'ids not returned'
  const known = label.costCents != null && label.costCents > 0 && !!label.currencyCode
  const price = !known ? 'price unknown'
    : label.priceIsEstimate ? `about ${formatMoney(label.costCents!, label.currencyCode!.toUpperCase())} (estimate)`
    : formatMoney(label.costCents!, label.currencyCode!.toUpperCase())
  return `${where}, ${ids}, ${price}`
}

/** The heldReason: "Label bought at the carrier but not recorded: <label>. Void it at the carrier or record it before buying again." */
export function unrecordedLabelReason(label: UnrecordedLabel): string {
  return `Label bought at the carrier but not recorded: ${unrecordedLabelWords(label)}. Void it at the carrier or record it before buying again.`
}

/** Is this held for a paid label that is not recorded (unrecordedLabelReason)? Claude never releases it: a second label could be bought. */
export const holdsUnrecordedLabel = (heldReason: string | null | undefined): boolean => !!heldReason?.startsWith('Label bought at the carrier but not recorded')

/** Release of such a parcel, without a person's word that the paid label is settled. */
export const PAID_LABEL_FIRST = 'A label was paid for this parcel, and it is not in Nexus. Void it at the carrier, then release the parcel under Ship queue › On hold: Nexus asks you there.'

/** The 409's `error` (web and Claude's tool read only code + error): the paid label and whether the shipment is held. */
export function unrecordedLabelError(label: UnrecordedLabel, held: boolean, whyNotHeld?: string): string {
  const bought = `A label was bought at the carrier (${unrecordedLabelWords(label)}) but not recorded.`
  if (held) return `${bought} The shipment is now on hold: void it at the carrier or record it before buying again.`
  return `${bought} It could NOT be put on hold${whyNotHeld ? ` (${whyNotHeld})` : ''}, so another label could still be bought: void it at the carrier now.`
}

const CLAIM_RUNNING = 'another label purchase is running for this parcel; check it before buying again'

export type UnrecordedOutcome =
  | { recorded: true; row: any; held?: undefined; error?: undefined }
  | { recorded: false; row?: undefined; held: boolean; error: string }

/**
 * ov2/api-label-not-recorded — the label was bought and paid, but the shipment's claim was lost before it could be
 * recorded (e.g. the reconcile cleared a slow Buy Shipping claim), so the shipment would stay printable with no label and
 * anyone could buy a second one.
 *
 *   - the row already carries THIS label (the Sendcloud reconcile found the parcel by its attempt id, or its tracking
 *     was entered by hand) → it is recorded: `recorded: true` with the row, no hold, no alarm (print-label answers 200);
 *   - another purchase holds a claim on the row → no hold (it may be recording its own label), `held: false`;
 *   - else ON_HOLD through the hold route's own path (heldAt, heldReason naming the paid label), only while no claim
 *     runs (a conditional write).
 * Not recorded → an audit row keeps the label's ids (and an earlier heldReason it replaced) so a person can void it.
 * Never throws: a failed read, hold or audit write is logged loudly and the 409 still goes out.
 */
async function handleUnrecordedLabel(id: string, label: UnrecordedLabel, log: RouteLog): Promise<UnrecordedOutcome> {
  let before: { status: string; heldReason: string | null; labelAttemptId: string | null; sendcloudParcelId: string | null; carrierShipmentId: string | null; trackingNumber: string | null } | null = null
  try {
    before = await prisma.shipment.findUnique({
      where: { id },
      select: { status: true, heldReason: true, labelAttemptId: true, sendcloudParcelId: true, carrierShipmentId: true, trackingNumber: true },
    }) as typeof before
  } catch (error) {
    log.error({ err: error, shipmentId: id, label }, '[print-label] PAID LABEL NOT RECORDED and the shipment could not be read')
  }
  const isThisLabel = !!before && (
    (label.carrierShipmentId != null && (before.sendcloudParcelId === label.carrierShipmentId || before.carrierShipmentId === label.carrierShipmentId))
    || (label.trackingNumber != null && before.trackingNumber === label.trackingNumber))
  if (isThisLabel) {
    log.warn({ shipmentId: id, attemptId: label.attemptId, carrierShipmentId: label.carrierShipmentId }, '[print-label] the claim was lost, but this label is already recorded on the shipment')
    const row = await prisma.shipment.findUnique({ where: { id } }).catch(() => null)
    if (row) return { recorded: true, row }
  }

  const reason = unrecordedLabelReason(label)
  let held = false
  let whyNotHeld: string | undefined
  let holdRefusal: unknown = null
  if (before?.labelAttemptId) {
    whyNotHeld = CLAIM_RUNNING
    holdRefusal = { code: 'LABEL_IN_PROGRESS' }
  } else {
    try {
      const answer = await holdShipment(id, { reason }, log, { where: { labelAttemptId: null } })
      held = answer.ok
      if (!held) {
        holdRefusal = answer.body
        const now = await prisma.shipment.findUnique({ where: { id }, select: { labelAttemptId: true } }).catch(() => null)
        if (now?.labelAttemptId) whyNotHeld = CLAIM_RUNNING
      }
    } catch (error) {
      holdRefusal = String((error as Error)?.message ?? error).slice(0, 300)
    }
  }
  if (!held) {
    log.error({ shipmentId: id, attemptId: label.attemptId, refusal: holdRefusal, label }, '[print-label] PAID LABEL NOT RECORDED and the shipment could NOT be held; void it at the carrier now')
  } else {
    log.error({ shipmentId: id, attemptId: label.attemptId, label }, '[print-label] PAID LABEL NOT RECORDED; shipment put on hold')
  }
  try {
    await prisma.auditLog.create({
      data: {
        entityType: 'Shipment', entityId: id, action: 'label-bought-not-recorded',
        metadata: {
          ...label, held, heldReason: reason,
          ...(held && before?.status === 'ON_HOLD' && before.heldReason ? { previousHeldReason: before.heldReason } : {}),
          ...(holdRefusal ? { holdRefusal } : {}),
        } as never,
      },
    })
  } catch (error) {
    log.error({ err: error, shipmentId: id, label }, '[print-label] PAID LABEL NOT RECORDED and its audit row failed; the ids are only in this log line')
  }
  return { recorded: false, held, error: unrecordedLabelError(label, held, whyNotHeld) }
}

/** POST /fulfillment/shipments/:id/release — ON_HOLD back to DRAFT. */
export async function releaseShipment(id: string, log: RouteLog, options: { labelSettled?: boolean } = {}): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const shipment = await prisma.shipment.findUnique({ where: { id } })
    if (!shipment) return reply.code(404).send({ error: 'Shipment not found' })
    if (shipment.status !== ('ON_HOLD' as any)) {
      return reply.code(400).send({ error: `Shipment is not on hold (status: ${shipment.status})` })
    }
    if (holdsUnrecordedLabel(shipment.heldReason) && !options.labelSettled) return reply.code(409).send({ error: PAID_LABEL_FIRST, code: 'PAID_LABEL' })
    const moved = await releaseHeld(shipment)
    if (!moved.ok) return reply.code(409).send(moved.refusal)
    const updated = moved.row
    const { publishOutboundEvent } = await import('../outbound-events.service.js')
    publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: updated?.status ?? 'DRAFT', ts: Date.now() })
    // O.39: audit log — fail-open per the service contract.
    const { auditLogService } = await import('../audit-log.service.js')
    void auditLogService.write({
      entityType: 'Shipment',
      entityId: id,
      userId: personNow(),
      action: 'release',
      before: { status: 'ON_HOLD', heldReason: shipment.heldReason },
      after: { status: 'DRAFT' },
    })
    return updated
  })())
}

/** POST /fulfillment/shipments/:id/hold — a shipment without a label goes ON_HOLD with a reason. */
// `options.where`: an extra condition for the conditional write (print-label holds an unrecorded label only while no claim runs).
export async function holdShipment(id: string, body: { reason?: string }, log: RouteLog, options: { where?: Record<string, unknown> } = {}): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const shipment = await prisma.shipment.findUnique({ where: { id } })
    if (!shipment) return reply.code(404).send({ error: 'Shipment not found' })
    if (['LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED'].includes(shipment.status)) {
      return reply.code(400).send({
        error: `Cannot hold a shipment in status ${shipment.status}. Void the label first if needed.`,
      })
    }
    const heldReason = body.reason?.trim() || 'Manually held by operator'
    const moved = await moveShipment({ id, from: shipment.status, to: 'ON_HOLD', where: options.where, data: { heldAt: new Date(), heldReason, version: { increment: 1 } } })
    if (!moved.ok) return reply.code(409).send(moved.refusal)
    const updated = moved.row
    const { publishOutboundEvent } = await import('../outbound-events.service.js')
    publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: 'ON_HOLD', ts: Date.now() })
    const { auditLogService } = await import('../audit-log.service.js')
    void auditLogService.write({
      entityType: 'Shipment',
      entityId: id,
      userId: personNow(),
      action: 'hold',
      before: { status: shipment.status },
      after: { status: 'ON_HOLD', heldReason },
    })
    return updated
  })())
}

/**
 * A write before the label changed no row: says why, from the row as it is now. A purchase in flight is 409
 * LABEL_IN_PROGRESS; a label that landed, or a moved shipment, is 409 SHIPMENT_STATE. Null = neither (the caller's words).
 */
async function labelInTheWay(id: string, status: string, to: string) {
  const now = await prisma.shipment.findUnique({ where: { id }, select: { labelAttemptId: true, labelAttemptAt: true, labelUrl: true, sendcloudParcelId: true } })
  if (now?.labelAttemptId) return labelInProgress(now.labelAttemptAt)
  if (now?.labelUrl || now?.sendcloudParcelId) return shipmentStateRefusal(status, to, 'This shipment has a label now. Void the label first.')
  return null
}

/** The ONE writer of a shipment's carrier and service (the page's route and Claude's update-shipment). */
async function writeShipmentService(shipment: { id: string; status: string; labelAttemptId: string | null; labelAttemptAt: Date | null }, data: Record<string, unknown>): Promise<RouteAnswer> {
  const { id, status } = shipment
  // Outbound v2 (N1, money) — never change the carrier or service under a label being bought: the purchase runs on
  // the carrier it claimed with, so a change now would record a label of one carrier under another.
  if (shipment.labelAttemptId) return new RouteAnswer(409, labelInProgress(shipment.labelAttemptAt))
  const { count } = await prisma.shipment.updateMany({
    where: { ...BEFORE_LABEL_WHERE, id, status: status as never },
    data: { ...data, version: { increment: 1 } } as never,
  })
  if (count !== 1) {
    return new RouteAnswer(409, await labelInTheWay(id, status, status)
      ?? shipmentStateRefusal(status, status, 'The shipment changed meanwhile; reload and try again.'))
  }
  return new RouteAnswer(200, await prisma.shipment.findUnique({ where: { id } }))
}

/** PATCH /fulfillment/shipments/:id/service — the carrier and service, before a label. */
export async function setShipmentService(id: string, body: { carrierCode?: string; serviceCode?: string; serviceName?: string }, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const shipment = await prisma.shipment.findUnique({ where: { id } })
    if (!shipment) return reply.code(404).send({ error: 'Shipment not found' })
    if (['LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED'].includes(shipment.status)) {
      return reply.code(400).send({
        error: 'Cannot change service after label printed. Void the label first.',
      })
    }
    // Outbound T1 — the carrier and service change only before a label, and only if no writer moved the shipment.
    if (!(UNLABELLED_STATUSES as readonly string[]).includes(shipment.status)) {
      return reply.code(409).send(shipmentStateRefusal(shipment.status, shipment.status, `Cannot change the service of a ${shipment.status} shipment.`))
    }
    const answer = await writeShipmentService(shipment, {
      ...(body.carrierCode ? { carrierCode: body.carrierCode } : {}),
      ...(body.serviceCode != null ? { serviceCode: body.serviceCode } : {}),
      ...(body.serviceName != null ? { serviceName: body.serviceName } : {}),
      // "I use my own courier": the service of the other carrier goes with it.
      ...(body.carrierCode === 'MANUAL' && body.serviceName == null && shipment.carrierCode !== 'MANUAL' ? { serviceCode: null, serviceName: null, trackingCarrier: null } : {}),
    })
    if (answer.status === 200) await serviceChosenByHand(id, answer.body)
    return reply.code(answer.status).send(answer.body)
  })())
}

/** Written down, so that a re-run of the shipping rules leaves what a person chose (service-by-hand.ts). */
async function serviceChosenByHand(id: string, row: any): Promise<void> {
  const { auditLogService } = await import('../audit-log.service.js')
  await auditLogService.write({ entityType: 'Shipment', entityId: id, action: SERVICE_CHOSEN_ACTION, userId: personNow(), after: chosenService(row ?? {}) })
}

/** The fields of a label, emptied: T3 — the voided label's cost goes with it. */
const LABEL_GONE = {
  sendcloudParcelId: null, carrierShipmentId: null, trackingNumber: null, trackingUrl: null, trackingCarrier: null, labelUrl: null, labelPrintedAt: null,
  serviceCode: null, serviceName: null, costCents: null, costSource: null, labelAttemptId: null, labelAttemptAt: null,
  // What was said about this label (label-still-paid.ts, orders/address-moved.ts) is over with it.
  heldReason: null,
} as const

/** What the carrier did with the label. `refused`: it said no. `unknown`: no clear answer, the label may be gone. */
export type LabelTakenBack =
  | { outcome: 'voided' }
  | { outcome: 'refused' | 'unknown'; reason: string }
  | { outcome: 'not_possible'; reason: string; status: number; body: { error: string; code: string } }

/** Asks the carrier that sold the label, on the account that bought it, to take it back. Writes nothing. */
export async function takeLabelBack(shipment: { warehouseId: string | null; carrierCode: string | null; sendcloudParcelId: string | null; carrierShipmentId: string | null; order: { channel: string; channelOrderId: string } | null }): Promise<LabelTakenBack> {
  const no = (error: string, code: string, status = 409): LabelTakenBack => ({ outcome: 'not_possible', reason: error, status, body: { error, code } })
  const carrier = shipment.carrierCode ?? 'SENDCLOUD'
  if (carrier === 'SENDCLOUD') {
    if (!shipment.sendcloudParcelId) return no('No Sendcloud parcel to void: void it in the Sendcloud panel.', 'NO_CARRIER_LABEL')
    const sendcloud = await import('../sendcloud/index.js')
    let creds
    try {
      creds = await sendcloud.resolveCredentials(shipment.warehouseId)
    } catch (e: any) {
      if (e instanceof sendcloud.SendcloudError) return no(e.message, String(e.code), e.status)
      throw e
    }
    try {
      const result = await sendcloud.voidParcel(creds, Number(shipment.sendcloudParcelId))
      if (result.ok === false) {
        const failure = result as { ok: false; reason: string; httpStatus?: number }
        // A 4xx is Sendcloud's own no; a 5xx says nothing about whether the parcel was cancelled.
        return { outcome: typeof failure.httpStatus === 'number' && failure.httpStatus >= 500 ? 'unknown' : 'refused', reason: failure.reason }
      }
    } catch (e: any) {
      return { outcome: 'unknown', reason: e?.message ?? String(e) }
    }
  } else if (carrier === 'AMAZON_BUY_SHIPPING') {
    if (!shipment.carrierShipmentId) return no('This Buy Shipping label was bought before Nexus kept Amazon\'s shipment id, so Nexus cannot void it. Void it in Seller Central › Manage Orders.', 'VOID_IN_SELLER_CENTRAL')
    const amazonOrderId = shipment.order?.channel === 'AMAZON' ? shipment.order.channelOrderId : null
    if (!amazonOrderId) return no('The shipment\'s order is not an Amazon order: void it in Seller Central.', 'VOID_IN_SELLER_CENTRAL')
    const buyShipping = await import('../amazon-pushback/buy-shipping.js')
    const result = await buyShipping.cancelBuyShippingShipment(shipment.carrierShipmentId, amazonOrderId)
    if (result.ok === false) {
      const failure = result as { ok: false; reason: string; definite: boolean }
      return { outcome: failure.definite ? 'refused' : 'unknown', reason: failure.reason }
    }
  }
  return { outcome: 'voided' }
}

/** A cancelled parcel whose label is settled now (voided here, or a person saw at the carrier that it is): it leaves Exceptions. */
async function settleStillPaid(shipment: { id: string; sendcloudParcelId: string | null; carrierShipmentId: string | null }, by: { userId: string | null; labelBefore: Record<string, unknown>; note: string; bulk?: boolean }): Promise<any> {
  await prisma.shipment.updateMany({
    where: { id: shipment.id, ...stillPaidWhere, sendcloudParcelId: shipment.sendcloudParcelId, carrierShipmentId: shipment.carrierShipmentId },
    data: { ...LABEL_GONE, version: { increment: 1 } },
  })
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({ entityType: 'Shipment', entityId: shipment.id, action: 'void-label', userId: by.userId, before: by.labelBefore, after: { status: 'CANCELLED' }, metadata: { cancelledOrder: true, found: by.note, ...(by.bulk ? { bulk: true } : {}) } })
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: shipment.id, status: 'CANCELLED', ts: Date.now() })
  return prisma.shipment.findUnique({ where: { id: shipment.id } })
}

/**
 * Outbound T12 (G17, N6) — POST /fulfillment/shipments/:id/void-label: voids the label on the carrier and account that
 * printed it, then the shipment goes back to PACKED (it has a weight) or DRAFT through the state table (T1).
 *
 *   - SENDCLOUD: cancels the parcel with the Sendcloud account of the shipment's warehouse (the one print-label used).
 *   - AMAZON_BUY_SHIPPING: Merchant Fulfillment cancelShipment with `carrierShipmentId`, on the seller account of the
 *     order (as createShipment), through the channel gateway. A label bought before T11 has no `carrierShipmentId`:
 *     409 VOID_IN_SELLER_CENTRAL — never a guess.
 *   - MANUAL: no carrier call; the label and tracking fields are cleared.
 *
 * Only a LABEL_PRINTED shipment (not shipped) can be voided (409 otherwise). A carrier refusal → 502 CARRIER_REFUSED
 * with the carrier's reason and nothing changed. No answer / timeout → 502 VOID_STATE_UNKNOWN, the label is KEPT
 * ("check the carrier"). The audit row names the signed-in user; without one, 403 and nothing happens.
 */
export async function voidShipmentLabel(
  id: string,
  log: RouteLog,
  actor: { userId: string | null | undefined },
  options: { bulk?: boolean } = {},
): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const userId = actor.userId
    if (!userId) return reply.code(403).send({ error: 'A signed-in user is required to void a label.', code: 'forbidden' })
    const shipment = await prisma.shipment.findUnique({ where: { id }, include: { order: { select: { channel: true, channelOrderId: true } } } })
    if (!shipment) return reply.code(404).send({ error: 'Shipment not found' })
    const to = shipment.weightGrams ? 'PACKED' : 'DRAFT'
    // The order was cancelled and its label is still paid: it is voided too, and the parcel stays cancelled.
    const cancelled = isStillPaid(shipment)
    if (shipment.status !== 'LABEL_PRINTED' && !cancelled) {
      return reply.code(409).send(shipmentStateRefusal(shipment.status, to, `Cannot void from status ${shipment.status}. Only LABEL_PRINTED labels can be voided.`))
    }
    // An earlier void of this label has no known outcome: a second carrier void proves nothing (void-unconfirmed.ts).
    if (await isVoidUnconfirmed(prisma, shipment)) return reply.code(409).send(voidUnconfirmedRefusal())
    const carrier = shipment.carrierCode ?? 'SENDCLOUD'
    const { auditLogService } = await import('../audit-log.service.js')
    const bulk = options.bulk ? { bulk: true } : {}
    const labelBefore = {
      status: shipment.status,
      carrierCode: carrier,
      sendcloudParcelId: shipment.sendcloudParcelId,
      carrierShipmentId: shipment.carrierShipmentId,
      trackingNumber: shipment.trackingNumber,
    }

    // The carrier's answer: refused (nothing changed anywhere) or unknown (the label is kept).
    const refused = (reason: string) => {
      void auditLogService.write({ entityType: 'Shipment', entityId: id, action: 'void-label-failed', userId, metadata: { carrier, reason, ...bulk } })
      return reply.code(502).send({ error: `${carrierName(carrier)} refused: ${reason}`, code: 'CARRIER_REFUSED', carrier, reason })
    }
    const unknown = async (reason: string) => {
      log.warn({ shipmentId: id, carrier, reason }, '[void-label] carrier did not answer; label kept')
      // This row IS the hold (no ship, no second void until a person confirms what the carrier shows): written directly,
      // so a failure is seen — auditLogService.write swallows its errors. Failing it, the answer says no hold exists.
      let held = true
      try {
        await prisma.auditLog.create({
          data: { userId, entityType: 'Shipment', entityId: id, action: VOID_UNKNOWN_ACTION, metadata: { carrier, reason: reason.slice(0, 300), labelStamp: labelStamp(shipment), ...bulk } as any },
        })
      } catch (error) {
        held = false
        log.error({ shipmentId: id, carrier, err: error }, '[void-label] unknown void: the hold row could not be written')
      }
      return reply.code(502).send({
        error: `${carrierName(carrier)} did not answer, so it is unknown whether the label was voided. The label is kept: check it with the carrier before voiding again.`
          + (held ? '' : ' Nexus could NOT record a hold: nobody may ship or void this parcel until it is checked at the carrier.'),
        code: 'VOID_STATE_UNKNOWN',
        carrier,
        // Stored with the Idempotency-Key (lib/command-idempotency storesResponse): a resend with the same key replays
        // this answer and never asks the carrier to void again (a second void would come back "already cancelled" as a
        // CARRIER_REFUSED and read as a plain failure while the label may be gone).
        outcomeUnknown: true,
      })
    }

    const taken = await takeLabelBack({ ...shipment, carrierCode: carrier })
    if (taken.outcome === 'not_possible') return reply.code(taken.status).send(taken.body)
    if (taken.outcome === 'refused') return refused(taken.reason)
    if (taken.outcome === 'unknown') return await unknown(taken.reason)
    // MANUAL: no carrier holds a label; only the local fields go.

    if (cancelled) return settleStillPaid(shipment, { userId, labelBefore, note: 'voided', bulk: options.bulk })
    const done = await recordLabelVoided({ shipment, to, userId, log, labelBefore, metadata: options.bulk ? bulk : undefined })
    if (!done.ok) return reply.code(409).send(done.refusal)
    return done.row
  })())
}

/**
 * ov2/api-label-not-recorded — VOIDED_STATE_CHANGED: the carrier voided the label, but the shipment moved meanwhile
 * (a scan shipped it, the order was cancelled), so its label fields were kept. When the row still carries the voided
 * label's ids it shows a void label as live, and before this line nothing durable said the label is void (only a log
 * warning). No second charge can follow (the row is not printable, and a hold is not a legal move from LABEL_PRINTED
 * onward), so the fix is the durable trace: an audit row with the voided label's ids and the status now. Never throws.
 */
async function recordUnclearedVoid(
  id: string,
  args: { carrier: string; userId: string; label: { sendcloudParcelId: string | null; carrierShipmentId: string | null; trackingNumber: string | null }; bulk: boolean },
  log: RouteLog,
): Promise<void> {
  try {
    const now = await prisma.shipment.findUnique({
      where: { id },
      select: { status: true, sendcloudParcelId: true, carrierShipmentId: true, trackingNumber: true, labelUrl: true },
    })
    const stillShown = !!now
      && (args.label.sendcloudParcelId != null || args.label.carrierShipmentId != null)
      && now.sendcloudParcelId === args.label.sendcloudParcelId
      && now.carrierShipmentId === args.label.carrierShipmentId
    if (stillShown) {
      log.error({ shipmentId: id, carrier: args.carrier, status: now?.status, label: args.label }, '[void-label] LABEL VOID AT THE CARRIER but still shown on the shipment (it moved meanwhile)')
    }
    await prisma.auditLog.create({
      data: {
        entityType: 'Shipment', entityId: id, action: 'void-label-not-recorded', userId: args.userId,
        before: { status: 'LABEL_PRINTED', ...args.label } as never,
        after: { status: now?.status ?? null } as never,
        metadata: {
          carrier: args.carrier, voidedAtCarrier: true, labelStillShown: stillShown,
          note: `${carrierName(args.carrier)} voided this label, but the shipment moved meanwhile, so Nexus did not clear it.`,
          ...(args.bulk ? { bulk: true } : {}),
        } as never,
      },
    })
  } catch (error) {
    log.error({ err: error, shipmentId: id, carrier: args.carrier, label: args.label }, '[void-label] label void at the carrier, not cleared, and its audit row failed; the ids are only in this log line')
  }
}

/**
 * The label is gone at the carrier (a void that answered yes, or a person who checked it there after an unknown void):
 * the shipment goes back for a fresh print. Guarded by the label read before, so a label printed meanwhile is never wiped.
 */
async function recordLabelVoided(input: {
  shipment: { id: string; status: string; carrierCode: string | null; sendcloudParcelId: string | null; carrierShipmentId: string | null }
  to: 'PACKED' | 'DRAFT'
  userId: string
  log: RouteLog
  labelBefore: Record<string, unknown>
  metadata?: Record<string, unknown>
}): Promise<{ ok: boolean; row?: any; refusal?: unknown }> {
  const { shipment, to, userId, log, labelBefore } = input
  const id = shipment.id
  const carrier = shipment.carrierCode ?? 'SENDCLOUD'
  const { auditLogService } = await import('../audit-log.service.js')
  // Reset the shipment for a fresh print: keep the order link, items, weight + dimensions; clear the label's fields.
  // Guarded by the label read above, so a label printed meanwhile is never wiped.
  const moved = await moveShipment({
    id,
    from: shipment.status,
    to,
    where: { sendcloudParcelId: shipment.sendcloudParcelId, carrierShipmentId: shipment.carrierShipmentId },
    data: { ...LABEL_GONE, version: { increment: 1 } },
  })
  if (!moved.ok) {
    log.warn({ shipmentId: id, carrier, refusal: moved.refusal }, '[void-label] label voided at the carrier but the shipment moved meanwhile')
    // MANUAL: no carrier call happened, so nothing moved (SHIPMENT_STATE). A carrier void did happen: say so.
    if (carrier === 'MANUAL') return { ok: false, refusal: moved.refusal }
    // ov2/api-label-not-recorded: the carrier voided it, Nexus did not clear it — leave the durable trace (audit row).
    await recordUnclearedVoid(id, { carrier, userId, label: labelBefore as { sendcloudParcelId: string | null; carrierShipmentId: string | null; trackingNumber: string | null }, bulk: !!(input.metadata as { bulk?: unknown } | undefined)?.bulk }, log)
    return { ok: false, refusal: voidedStateChanged({ from: shipment.status, to, carrier, carrierName: carrierName(carrier) }) }
  }
  const updated = moved.row

  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: updated.status, ts: Date.now() })
  void auditLogService.write({
    entityType: 'Shipment',
    entityId: id,
    action: 'void-label',
    userId,
    before: labelBefore,
    after: { status: updated.status },
    ...(input.metadata ? { metadata: input.metadata } : {}),
  })

  return { ok: true, row: updated }
}

/** POST /fulfillment/shipments/:id/label-right — the shop has a new address, and a person looked: the label is right all the same. */
export async function confirmLabelAddress(id: string, input: { found?: unknown; userId: string | null }): Promise<RouteAnswer> {
  if (input.found !== 'right') return new RouteAnswer(400, { error: 'Say what you found: "right".', code: 'BAD_REQUEST' })
  const { count } = await prisma.shipment.updateMany({ where: { id, deletedAt: null, ...addressMovedWhere }, data: { heldReason: null, version: { increment: 1 } } })
  if (count !== 1) return new RouteAnswer(409, { error: 'This parcel does not wait for a look at its address any more. Reload the page.', code: 'NO_NEW_ADDRESS' })
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({ entityType: 'Shipment', entityId: id, action: 'label-address-right', userId: input.userId })
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: 'LABEL_PRINTED', ts: Date.now() })
  return new RouteAnswer(200, { ok: true })
}

/**
 * POST /fulfillment/shipments/:id/void-checked — after an unknown void, a person checked the label at the carrier:
 *   'not-voided' → the label still stands: the shipment is free again (Mark shipped, Void);
 *   'voided'     → the label is gone: recorded in Nexus as a void that answered yes (back for a fresh print).
 * Only while the CURRENT label has an unconfirmed void; otherwise 409 NO_UNCONFIRMED_VOID and nothing changes.
 */
export async function confirmVoidChecked(id: string, body: { found?: unknown }, log: RouteLog, actor: { userId: string | null | undefined }): Promise<RouteAnswer> {
  const userId = actor.userId
  if (!userId) return new RouteAnswer(403, { error: 'A signed-in user is required to confirm a void.', code: 'forbidden' })
  const found = body?.found
  if (found !== 'voided' && found !== 'not-voided') return new RouteAnswer(400, { error: "found must be 'voided' or 'not-voided'" })
  const shipment = await prisma.shipment.findFirst({ where: { id, deletedAt: null } })
  if (!shipment) return new RouteAnswer(404, { error: 'Shipment not found' })
  // A cancelled order: the person looked at the carrier. Voided there → settled. Still paid → it stays in the list.
  if (isStillPaid(shipment)) {
    if (found === 'not-voided') return new RouteAnswer(200, shipment)
    return new RouteAnswer(200, await settleStillPaid(shipment, { userId, note: 'voided-at-the-carrier', labelBefore: { status: shipment.status, carrierCode: shipment.carrierCode, sendcloudParcelId: shipment.sendcloudParcelId, carrierShipmentId: shipment.carrierShipmentId, trackingNumber: shipment.trackingNumber } }))
  }
  if (shipment.status !== 'LABEL_PRINTED' || !(await isVoidUnconfirmed(prisma, shipment))) {
    return new RouteAnswer(409, { error: 'This label has no void waiting for a check: reload the shipment.', code: 'NO_UNCONFIRMED_VOID' })
  }
  const { auditLogService } = await import('../audit-log.service.js')
  const carrier = shipment.carrierCode ?? 'SENDCLOUD'
  const stamp = labelStamp(shipment)
  if (found === 'not-voided') {
    await auditLogService.write({ entityType: 'Shipment', entityId: id, action: VOID_CHECKED_ACTION, userId, metadata: { found, carrier, labelStamp: stamp } })
    const { publishOutboundEvent } = await import('../outbound-events.service.js')
    publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: shipment.status, ts: Date.now() })
    return new RouteAnswer(200, shipment)
  }
  const to = shipment.weightGrams ? 'PACKED' : 'DRAFT'
  const labelBefore = { status: 'LABEL_PRINTED', carrierCode: carrier, sendcloudParcelId: shipment.sendcloudParcelId, carrierShipmentId: shipment.carrierShipmentId, trackingNumber: shipment.trackingNumber }
  const done = await recordLabelVoided({ shipment, to, userId, log, labelBefore, metadata: { checkedAtCarrier: true } })
  // The label moved under this answer (another "It was voided", a void that came back): nothing more is done here.
  if (!done.ok) return new RouteAnswer(409, { error: 'Someone else already answered for this label. Nothing else was changed.', code: 'VOID_ALREADY_ANSWERED' })
  await auditLogService.write({ entityType: 'Shipment', entityId: id, action: VOID_CHECKED_ACTION, userId, metadata: { found, carrier, labelStamp: stamp } })
  return new RouteAnswer(200, done.row)
}

function carrierName(carrier: string): string {
  return carrier === 'AMAZON_BUY_SHIPPING' ? 'Amazon Buy Shipping' : carrier === 'SENDCLOUD' ? 'Sendcloud' : carrier
}

/**
 * POST /fulfillment/shipments/bulk-create — one shipment per order, by the routing and shipping rules.
 * Answers `{ created, errors, routing, shipments }`: `shipments` lists each shipment THIS call made ({ orderId, shipmentId },
 * one per created order, in request order), so the caller can act on exactly those parcels. An order that already had a
 * shipment is only in `errors` ('shipment already exists'), never in `shipments`.
 */
export async function bulkCreateShipments(body: { orderIds?: string[]; warehouseId?: string; carrierCode?: string }, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const orderIds = Array.isArray(body.orderIds) ? body.orderIds : []
    if (orderIds.length === 0) return reply.code(400).send({ error: 'orderIds[] required' })
    if (orderIds.length > 200) return reply.code(400).send({ error: 'Max 200 orders per bulk create' })

    // Caller-supplied warehouse wins; otherwise the routing engine
    // (OrderRoutingRule rules) decides per-order.
    const explicitWarehouseId = body.warehouseId ?? null

    let created = 0
    const shipments: Array<{ orderId: string; shipmentId: string }> = []
    const errors: Array<{ orderId: string; reason: string }> = []
    const routingByOrder: Record<string, { warehouseId: string | null; source: string; ruleName: string | null }> = {}
    for (const oid of orderIds) {
      try {
        const order = await prisma.order.findUnique({ where: { id: oid }, include: { items: true } })
        if (!order) { errors.push({ orderId: oid, reason: 'order not found' }); continue }

        // Per-order warehouse (K4 D2): explicit override > where the order's hold sits > rule match > default.
        const routing = await resolveShipmentWarehouse(prisma, order, explicitWarehouseId)
        const resolvedWarehouseId: string | null = routing.warehouseId

        // O.16: shipping rules — decide carrier + service from
        // operator-defined rules. Caller-supplied carrierCode wins
        // (explicit override); otherwise the rules engine picks;
        // otherwise fall back to SENDCLOUD as the original default.
        let resolvedCarrier = (body.carrierCode as any) ?? null
        let resolvedService: string | null = null
        // O.36: hold-for-review state. Set when the matching rule's
        // actions.holdForReview = true.
        let holdForReview = false
        let holdReason: string | null = null
        let extras: LabelExtras | null = null
        if (!body.carrierCode) {
          const { applyShippingRules } = await import('../shipping-rules/applier.js')
          const { loadRuleContext } = await import('../shipping-rules/order-facts.js')
          const applied = await applyShippingRules(await loadRuleContext(prisma, order))
          extras = extrasOfRule(applied)
          if (applied?.actions.preferCarrierCode) {
            resolvedCarrier = applied.actions.preferCarrierCode as any
            resolvedService = applied.actions.preferServiceCode ?? null
          }
          if (applied?.actions.holdForReview) {
            holdForReview = true
            holdReason = `Auto-held by rule "${applied.ruleName}"`
          }
        }
        // K4 — one creator, under the order's lock: the second of two creates sees the first's shipment.
        let made: Awaited<ReturnType<typeof createOrderShipmentInTx>>
        try {
          made = await prisma.$transaction((tx) => createOrderShipmentInTx(tx, {
            order,
            warehouseId: resolvedWarehouseId,
            carrierCode: resolvedCarrier ?? 'SENDCLOUD',
            serviceCode: resolvedService,
            status: holdForReview ? 'ON_HOLD' : 'DRAFT',
            held: holdForReview ? { reason: holdReason } : null,
            source: 'bulk',
            extras,
          }))
        } catch (error) {
          if (!isOneRootViolation(error)) throw error
          made = { ok: false, refusal: SHIPMENT_EXISTS_REFUSAL }
        }
        if (!made.ok) {
          const code = made.refusal.body.code
          errors.push({ orderId: oid, reason: code === 'SHIPMENT_EXISTS' ? 'shipment already exists' : code === 'ORDER_NOT_FOUND' ? 'order not found' : made.refusal.body.error })
          continue
        }
        routingByOrder[oid] = { warehouseId: resolvedWarehouseId, source: routing.source, ruleName: routing.ruleName }
        await recordRoutingDecision(order.id, routing) // after the commit; never throws
        if (body.carrierCode) await serviceChosenByHand(made.shipment.id, made.shipment)
        shipments.push({ orderId: oid, shipmentId: made.shipment.id })
        created++
      } catch (e: any) {
        errors.push({ orderId: oid, reason: e?.message ?? String(e) })
      }
    }
    return { created, errors, routing: routingByOrder, shipments }
  })())
}

/** Shipment states before a label: the ones a shipment can be held, cancelled or re-routed in (shipment-state.ts). */
export { UNLABELLED_STATUSES }

/**
 * 07 O8 — cancel a shipment that has no label yet (status CANCELLED, cancelledAt now): what undoing a created shipment
 * does. Refused once a label exists (void it first), while one is being bought (it would be paid for a cancelled
 * shipment), or after it left. The order goes back to the ship queue.
 */
export async function cancelUnlabelledShipment(id: string): Promise<RouteAnswer> {
  const shipment = await prisma.shipment.findFirst({ where: { id, deletedAt: null } })
  if (!shipment) return new RouteAnswer(404, { error: 'Shipment not found' })
  if (!(UNLABELLED_STATUSES as readonly string[]).includes(shipment.status) || shipment.labelUrl || shipment.sendcloudParcelId) {
    return new RouteAnswer(400, { error: `Cannot cancel a shipment in status ${shipment.status} or with a label. Void the label first.` })
  }
  if (shipment.labelAttemptId) return new RouteAnswer(409, labelInProgress(shipment.labelAttemptAt))
  const moved = await moveShipment({
    id,
    from: shipment.status,
    to: 'CANCELLED',
    where: { ...BEFORE_LABEL_WHERE, deletedAt: null },
    data: { cancelledAt: new Date(), version: { increment: 1 } },
  })
  if (!moved.ok) return new RouteAnswer(409, await labelInTheWay(id, shipment.status, 'CANCELLED') ?? moved.refusal)
  const updated = moved.row
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: 'CANCELLED', ts: Date.now() })
  return new RouteAnswer(200, updated)
}

/**
 * 07 O8 — set a shipment's carrier and service exactly (null included), before a label. The route's PATCH cannot set a
 * service back to none; undoing a service change must. The same writer, so the same rule while a label is bought.
 */
export async function restoreShipmentService(id: string, service: { carrierCode: string; serviceCode: string | null; serviceName: string | null }): Promise<RouteAnswer> {
  const shipment = await prisma.shipment.findFirst({ where: { id, deletedAt: null } })
  if (!shipment) return new RouteAnswer(404, { error: 'Shipment not found' })
  if (!(UNLABELLED_STATUSES as readonly string[]).includes(shipment.status)) {
    return new RouteAnswer(400, { error: 'Cannot change service after label printed. Void the label first.' })
  }
  return writeShipmentService(shipment, { carrierCode: service.carrierCode, serviceCode: service.serviceCode, serviceName: service.serviceName })
}

/**
 * POST /fulfillment/shipments/:id/mark-shipped — the operator (or Claude's confirm-shipment) marks a shipment shipped.
 * K5: the one writer, ship-shipment.service.ts (state table, MANUAL tracking upload, and with NEXUS_SHIP_TAKES_STOCK the
 * order's held stock). A shipment that left already answers 200 with itself, unchanged.
 */
export async function markShipmentShipped(id: string, _log: RouteLog, source: ShipSource = 'outbound'): Promise<RouteAnswer> {
  const r = await shipShipment({ id, source })
  if (r.outcome === 'not_found') return new RouteAnswer(404, { error: 'Shipment not found' })
  if (r.outcome === 'refused') return new RouteAnswer(r.status, r.refusal)
  return new RouteAnswer(200, r.shipment)
}

/**
 * 07 O9 — the tracking number of a MANUAL-carrier shipment (a carrier label has its own). Trimmed; an empty one is refused.
 * A parcel that left without one can get it later, while the channel has heard nothing: it is saved and goes out at once.
 *
 * T8 (G9, G23, N2) — which carrier it travels with: `carrier` (a key of @nexus/shared/tracking-carriers, checked
 * against the order's channel) or `carrier: 'OTHER'` with `carrierOther` (free text). Stored as
 * `Shipment.trackingCarrier`, which the channel's tracking upload sends. The old `carrierName` (free text) still
 * works: mapped to a key when the registry knows it, else kept as text. The carrier's name also goes in the service
 * name, as before; an empty tracking URL is filled from the carrier's tracking page. Refused once the channel has the
 * tracking (409 TRACKING_ALREADY_SENT).
 */
export async function setManualTrackingNumber(
  id: string,
  body: { trackingNumber?: string; trackingUrl?: string; carrierName?: string; carrier?: string; carrierOther?: string; /** The number that the window showed; null = none. Left out: a page from before. */ seen?: string | null },
): Promise<RouteAnswer> {
  const trackingNumber = typeof body.trackingNumber === 'string' ? body.trackingNumber.trim() : ''
  if (!trackingNumber) return new RouteAnswer(400, { error: 'trackingNumber required' })
  const typedUrl = typeof body.trackingUrl === 'string' && body.trackingUrl.trim() ? body.trackingUrl.trim() : null
  // The buyer's mail, the shop and the Track button open this address: only a web address may stand there.
  if (typedUrl && !/^https?:\/\/\S+$/i.test(typedUrl)) return new RouteAnswer(400, { error: 'The tracking link must start with https://', code: 'TRACKING_LINK_NOT_VALID' })
  const shipment = await prisma.shipment.findFirst({ where: { id, deletedAt: null }, include: { order: { select: { channel: true } } } })
  if (!shipment) return new RouteAnswer(404, { error: 'Shipment not found' })
  if (shipment.carrierCode !== 'MANUAL') return new RouteAnswer(400, { error: `A ${shipment.carrierCode} label carries its own tracking number.` })
  const left = (LEFT_STATUSES as readonly string[]).includes(shipment.status)
  if (!left && !['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'LABEL_PRINTED', 'ON_HOLD'].includes(shipment.status)) {
    return new RouteAnswer(400, { error: `The shipment is ${shipment.status}: it gets no tracking number.` })
  }

  const carrier = resolveManualCarrier(body, shipment.order?.channel ?? null)
  if ('error' in carrier) return new RouteAnswer(400, { error: carrier.error, code: 'CARRIER_NOT_VALID_FOR_CHANNEL' })

  const messages = await prisma.trackingMessageLog.findMany({ where: { shipmentId: id }, select: { status: true } })
  if (messages.some((m) => m.status === 'SUCCESS')) {
    return new RouteAnswer(409, { error: 'The channel already has this shipment\'s tracking; change it in the channel (e.g. Seller Central).', code: 'TRACKING_ALREADY_SENT' })
  }

  // The message already names a number: another one here would tell the buyer and the channel two things.
  if (left && messages.length > 0) {
    return new RouteAnswer(409, { error: 'The number of this parcel is on its way to the channel already. Look at it under Tracking to channels.', code: 'TRACKING_ALREADY_QUEUED' })
  }

  // A window that is older than the number that stands here: who typed this one did not see it.
  const says = body.seen === undefined ? undefined : body.seen?.trim() || null
  const moved = (now: string | null) => new RouteAnswer(409, { error: `Somebody typed the number ${now ?? '(none)'} after you opened this window. Nothing was saved. Look which one is right.`, code: 'TRACKING_CHANGED' })
  if (says !== undefined && says !== (shipment.trackingNumber || null) && shipment.trackingNumber !== trackingNumber) return moved(shipment.trackingNumber)

  // The link that Nexus made for the number or the carrier of before leads the buyer to the wrong parcel: it is made again.
  const by = carrier.stored ?? shipment.trackingCarrier
  const stale = !!shipment.trackingUrl && !!shipment.trackingNumber && shipment.trackingUrl.includes(encodeURIComponent(shipment.trackingNumber)) && (shipment.trackingNumber !== trackingNumber || by !== shipment.trackingCarrier)
  const link = typedUrl ?? (shipment.trackingUrl && !stale ? shipment.trackingUrl : by ? trackingUrlFor(by, trackingNumber) : null)
  if (says !== undefined && !(await prisma.shipment.updateMany({ where: { id, trackingNumber: shipment.trackingNumber }, data: { trackingNumber } })).count) {
    return moved((await prisma.shipment.findUnique({ where: { id }, select: { trackingNumber: true } }))?.trackingNumber ?? null)
  }
  const updated = await prisma.shipment.update({
    where: { id },
    data: {
      trackingNumber,
      ...(link !== shipment.trackingUrl ? { trackingUrl: link } : {}),
      ...(carrier.serviceName ? { serviceName: carrier.serviceName } : {}),
      ...(carrier.stored ? { trackingCarrier: carrier.stored } : {}),
      version: { increment: 1 },
    },
  })
  if (!left) return new RouteAnswer(200, updated)
  const upload = await enqueueTrackingUpload(id, { shippedAt: updated.shippedAt ?? new Date(), trackingNumber: updated.trackingNumber, trackingUrl: updated.trackingUrl, carrierCode: 'MANUAL' }, { explicit: true })
  return new RouteAnswer(200, { ...updated, upload })
}

/**
 * T8 — the carrier of a MANUAL tracking body: `{ stored }` is what `trackingCarrier` gets (a key, or free text),
 * `serviceName` the name shown; both null when the body names no carrier (the old body without carrierName).
 */
export function resolveManualCarrier(
  body: { carrier?: unknown; carrierOther?: unknown; carrierName?: unknown },
  orderChannel: string | null,
): { stored: string | null; serviceName: string | null } | { error: string } {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 100) : '')
  const carrierKey = text(body.carrier).toUpperCase()
  if (carrierKey) {
    if (carrierKey === OTHER_CARRIER_KEY) {
      const other = text(body.carrierOther)
      if (!other) return { error: 'carrierOther (the carrier\'s name) is required with carrier OTHER.' }
      return { stored: resolveTrackingCarrierKey(other) ?? other, serviceName: other }
    }
    const known = trackingCarrierByKey(carrierKey)
    const valid = known && (!isTrackingChannel(orderChannel) || trackingCarrierOptions(orderChannel).some((o) => o.key === carrierKey))
    if (!known || !valid) {
      return { error: `Carrier ${carrierKey} is not valid for ${orderChannel ?? 'this order'}. Pick one from GET /api/fulfillment/carriers/tracking-options, or OTHER with carrierOther.` }
    }
    return { stored: known.key, serviceName: known.label }
  }
  const legacy = text(body.carrierName)
  if (legacy) return { stored: resolveTrackingCarrierKey(legacy) ?? legacy, serviceName: legacy }
  return { stored: null, serviceName: null }
}
