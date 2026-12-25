import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * S.24 — Amazon Multi-Channel Fulfillment service.
 *
 * MCF lets Amazon ship FBA inventory to non-Amazon orders (eBay,
 * Shopify, etc). Operator triggers via the dashboard or via auto-
 * routing rules. Inventory follows the same reserve-then-consume
 * pattern S.2 introduced for FBM/Shopify, applied to AMAZON-EU-FBA.
 *
 *   createMCFShipment(orderId, items)
 *     - takes the order under its lock: open, paid, no parcel of our own, and nobody asked Amazon before
 *     - writes the MCFShipment row (SENDING) with the number it will give Amazon, BEFORE it asks
 *     - reserves stock at AMAZON-EU-FBA per item (S.2 reserveOpenOrder)
 *     - calls SP-API createFulfillmentOrder; the row becomes NEW, Order.fulfillmentMethod = 'MCF'
 *     - Amazon says no → the row and the holds go again; Amazon does not answer → they stay, and the next press (or the
 *       status job) looks at Amazon first. The number stays the same, so one order is never sent twice.
 *
 *   syncMCFStatus(amazonFulfillmentOrderId)
 *     - calls SP-API getFulfillmentOrder
 *     - updates MCFShipment status / tracking / timestamps
 *     - on COMPLETE → consumeOpenOrder (decrements quantity)
 *     - on CANCELLED / UNFULFILLABLE → releaseOpenOrder (frees reserved)
 *
 *   cancelMCFShipment(amazonFulfillmentOrderId, reason?)
 *     - calls SP-API cancelFulfillmentOrder
 *     - releases reservations + sets MCFShipment.cancelledAt
 *
 * The Amazon adapter is parameter-injected: production passes the
 * real SP-API client; tests pass a mock with the same shape. When
 * the env vars aren't set the route returns a sandbox-safe error.
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { amazonSpApiClient } from '../clients/amazon-sp-api.client.js'
import {
  reserveOpenOrder,
  unitsPerProduct,
  consumeOpenOrder,
  releaseOpenOrder,
  releaseReservation,
  giveBackOrderTakes,
  orderStillOwes,
  resolveLocationByCode,
} from './stock-level.service.js'
import { InsufficientStockError } from './stock-movement.service.js'
import { raiseChannelAlertInTx } from './cx/channel-alerts.service.js'
import { shipToOf } from './orders/ship-to.js'
import { NO_WAIT, WAIT_SELECT, waitRefusal } from './fulfillment/order-wait.js'
import { MCF_NOT_SHIPPING_STATUSES } from './fulfillment/amazon-fulfilled-order.js'
import { lockWhoShips } from './fulfillment/order-lock.js'
import { GatewayRefusal } from './gateway/gateway.js'
import { PAYMENT_SELECT, paymentOf, payOnDeliveryNames } from './orders/unpaid.js'
import { ORDER_FLAG_SELECT, rowDisplay, type OrderFlags } from './fulfillment/row-display.js'
import { amazonAccountIdFor, amazonMarketCode, amazonSkusInMarket, type AmazonSkuInMarket } from './listings/reported-sku.js'

// Minimal slice of the SP-API client the MCF adapter needs — keeps the adapter
// decoupled from the full client surface and lets tests pass a stub.
type SpApiRequester = {
  request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    path: string,
    opts?: { query?: Record<string, string | number | undefined>; body?: unknown; sandbox?: boolean; label?: string },
  ): Promise<T>
}

// MCF SP-API operation surface — minimal interface so tests can
// pass a mock and the production adapter can wrap the real client.
export interface MCFAdapter {
  createFulfillmentOrder(args: {
    sellerFulfillmentOrderId: string
    marketplaceId: string
    displayableOrderId: string
    displayableOrderDate: Date
    displayableOrderComment?: string
    shippingSpeedCategory: 'Standard' | 'Expedited' | 'Priority' | 'ScheduledDelivery'
    destinationAddress: {
      name: string
      addressLine1: string
      addressLine2?: string
      city: string
      stateOrRegion?: string
      postalCode: string
      countryCode: string
      phone?: string
      email?: string
    }
    items: Array<{
      sellerSku: string
      sellerFulfillmentOrderItemId: string
      quantity: number
      perUnitDeclaredValue?: { currencyCode: string; value: number }
    }>
  }): Promise<{ amazonFulfillmentOrderId: string; raw: unknown }>

  getFulfillmentOrder(amazonFulfillmentOrderId: string): Promise<{
    status: string
    receivedDate?: string
    statusUpdatedDate?: string
    fulfillmentShipments?: Array<{
      shipmentStatus?: string
      trackingNumber?: string
      carrier?: string
      shippedDate?: string
      deliveredDate?: string
    }>
    raw: unknown
  }>

  cancelFulfillmentOrder(amazonFulfillmentOrderId: string): Promise<{ raw: unknown }>
}

export interface CreateMCFArgs {
  orderId: string
  shippingSpeed?: 'Standard' | 'Expedited' | 'Priority' | 'ScheduledDelivery'
  /** Override the AMAZON-EU-FBA marketplace if needed (cross-marketplace MCF). */
  marketplaceId?: string
  /** Operator note shown on packing slip. */
  comment?: string
  /** Optional override of items (otherwise the order's OrderItems are used). */
  items?: Array<{ sku: string; quantity: number }>
  /** The channel says that the order is not paid, and a person sends it all the same. */
  notPaidOk?: boolean
}

/** Written down, and Amazon has not said yes or no: asked right now, or its answer got lost. Counts as "Amazon ships it". */
export const MCF_SENDING = 'SENDING'
/** Younger than this, the first press still waits for its answer. */
const SENDING_NOW_MS = 2 * 60_000
/** After this long Amazon would know of it. */
const SENT_FOR_SURE_MS = 10 * 60_000
/** Amazon did not take it, for sure: it said no, it had no room for the call, or the call never left Nexus. */
function notTaken(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return isAmazonRefusal(err) || err instanceof GatewayRefusal || /^HTTP 429\b/.test(message) || /not configured/.test(message)
}
const notThere = (err: unknown): boolean => /^HTTP 404\b/.test(err instanceof Error ? err.message : String(err))
/** An order that is over, in words. */
const OVER: Record<string, string> = { CANCELLED: 'cancelled', REFUNDED: 'paid back', RETURNED: 'returned', SHIPPED: 'shipped already', DELIVERED: 'delivered already' }

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const FBA_LOCATION_CODE = 'AMAZON-EU-FBA'
const DEFAULT_MARKETPLACE = 'APJ6JRA9NG5V4' // IT

/**
 * Create an MCF shipment for an existing Order. Reserves AMAZON-EU-FBA
 * stock first; on adapter failure the reservations are released so we
 * don't strand inventory.
 */
export async function createMCFShipment(
  adapter: MCFAdapter,
  args: CreateMCFArgs,
): Promise<{ id: string; amazonFulfillmentOrderId: string; status: string }> {
  const { orderId } = args
  const fbaLocationId = await resolveLocationByCode(FBA_LOCATION_CODE)
  if (!fbaLocationId) {
    throw new Error(`createMCFShipment: ${FBA_LOCATION_CODE} StockLocation missing`)
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { select: { id: true, sku: true, quantity: true, productId: true } },
    },
  })
  if (!order) throw new Error(`createMCFShipment: order ${orderId} not found`)
  if (order.channel === 'AMAZON') {
    throw new Error('createMCFShipment: Amazon orders ship via FBA directly, not MCF')
  }

  // A single order has at most one active MCFShipment: asking again gives the one that stands.
  const existingActive = await prisma.mCFShipment.findFirst({ where: { orderId, status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } } })
  if (existingActive && existingActive.status !== MCF_SENDING) {
    logger.info('amazon-mcf: returning existing active shipment', { orderId, id: existingActive.id })
    return { id: existingActive.id, amazonFulfillmentOrderId: existingActive.amazonFulfillmentOrderId, status: existingActive.status }
  }
  if (existingActive) {
    if (!existingActive.lastError && Date.now() - existingActive.requestedAt.getTime() < SENDING_NOW_MS) throw new Error('Amazon is asked for this order right now. Wait two minutes, then look again. Nothing was sent twice.')
    // The answer to the first press got lost. Amazon knows if it has the order; only when it does not, it is asked again.
    try {
      const seen = await adapter.getFulfillmentOrder(existingActive.amazonFulfillmentOrderId)
      return await amazonHasIt(existingActive, { status: seen.status, raw: seen.raw })
    } catch (err) {
      if (!notThere(err)) throw new Error('Amazon did not answer. Nobody knows yet if it has this order, so it was not sent again. Try again in some minutes.')
    }
  }
  // The buyer was asked, or somebody holds it: Amazon must not ship it meanwhile either. Before any hold on the stock.
  const waits = waitRefusal(order)
  if (waits) throw new Error(waits.body.error)

  // Resolve item productIds + reserve at AMAZON-EU-FBA.
  const itemsToShip: Array<{ sku: string; quantity: number; productId?: string | null }> = (args.items && args.items.length > 0
    ? args.items
    : order.items.map((it) => ({ sku: it.sku, quantity: it.quantity, productId: it.productId }))
  ).filter((it) => it.quantity > 0)
  if (itemsToShip.length === 0) {
    throw new Error('createMCFShipment: no items to ship')
  }

  const products = await prisma.product.findMany({
    where: { sku: { in: itemsToShip.map((it) => it.sku) } },
    select: { id: true, sku: true },
  })
  const productBySku = new Map(products.map((p) => [p.sku, p]))
  // S7 — an order line whose SKU is a channel's own SKU (not a product SKU) is named by the line's product.
  const lineProductIds = [...new Set(itemsToShip.filter((it) => !productBySku.has(it.sku) && it.productId).map((it) => it.productId as string))]
  const productById = new Map((lineProductIds.length ? await prisma.product.findMany({
    where: { id: { in: lineProductIds } },
    select: { id: true, sku: true },
  }) : []).map((p) => [p.id, p]))
  const productOf = (it: { sku: string; productId?: string | null }) => productBySku.get(it.sku) ?? (it.productId ? productById.get(it.productId) : undefined)

  // S7 — Amazon is told the seller SKU it holds the item under in the fulfilling market: the product's Amazon listing's
  // own (live) SKU there; no Amazon listing there → the product's master SKU (Product.sku). Never the source order line's
  // SKU as such (an eBay or Shopify SKU names nothing at Amazon, or another item). Refused, before anything is held, only
  // when the SKU cannot be told: the listing has no single seller SKU, or the market is unknown.
  const marketplaceId = args.marketplaceId ?? DEFAULT_MARKETPLACE
  const known = [...new Map(itemsToShip.map(productOf).filter((p): p is { id: string; sku: string } => !!p).map((p) => [p.id, p])).values()]
  const market = known.length ? await amazonMarketCode(prisma, marketplaceId) : null
  if (known.length && !market) {
    throw new Error(`createMCFShipment: Amazon marketplace ${marketplaceId} is not a market Nexus knows, so the seller SKUs cannot be checked. Nothing was sent.`)
  }
  const amazonSkus = market ? await amazonSkusInMarket(prisma, { accountId: await amazonAccountIdFor(), marketplace: market, products: known }) : new Map<string, AmazonSkuInMarket>()
  const sellerSkuOf = new Map<string, string>()
  for (const p of known) {
    const amazon = amazonSkus.get(p.id)
    if (amazon && amazon.ok === false && amazon.code === 'CONFLICT') {
      throw new Error(`createMCFShipment: ${amazon.sentence} Multi-Channel Fulfilment could ship the wrong item, so nothing was sent.`)
    }
    sellerSkuOf.set(p.id, amazon && amazon.ok === true ? amazon.sku : p.sku)
  }

  // The ship-to (the Nexus override, else the channel address in any channel's spelling — orders/ship-to.ts).
  // Missing fields throw before we burn an SP-API call; a country with no ISO-2 code is refused, never guessed.
  const shipTo = shipToOf(order)
  const destination = {
    name: shipTo.name ?? '',
    addressLine1: shipTo.line1 ?? '',
    addressLine2: shipTo.line2 ?? undefined,
    city: shipTo.city ?? '',
    stateOrRegion: shipTo.state ?? undefined,
    postalCode: shipTo.postalCode ?? '',
    countryCode: shipTo.countryCode ?? '',
    phone: shipTo.phone ?? undefined,
    email: order.customerEmail || undefined,
  }
  if (!destination.addressLine1 || !destination.city || !destination.postalCode || !destination.countryCode) {
    throw new Error('createMCFShipment: shipping address missing required fields (line1/city/postalCode/countryCode)')
  }

  const shippingSpeed = args.shippingSpeed ?? 'Standard'
  const claimed = await claimForAmazon({ orderId, marketplaceId, displayableOrderId: order.channelOrderId, shippingSpeed, again: existingActive, notPaidOk: args.notPaidOk === true })
  const sellerFulfillmentOrderId = claimed.amazonFulfillmentOrderId

  const reservations: string[] = []
  try {
    const lines = itemsToShip.map((it) => {
      const p = productOf(it)
      if (!p) throw new Error(`createMCFShipment: unknown SKU ${it.sku}`)
      return { productId: p.id, quantity: it.quantity }
    })
    // R10 — one hold per product, for the units of all its lines.
    for (const it of unitsPerProduct(lines)) {
      const r = await reserveOpenOrder({
        orderId,
        productId: it.productId,
        locationId: fbaLocationId,
        quantity: it.quantity,
        actor: 'amazon-mcf:create',
      })
      reservations.push(r.id)
    }
  } catch (err) {
    // Release whatever we managed to reserve before the failure — only those FBA holds (K1).
    await releaseOwnHolds(reservations, 'amazon-mcf:create-rollback', 'reservation failure')
    await prisma.mCFShipment.deleteMany({ where: { id: claimed.id, status: MCF_SENDING } })
    throw err
  }

  let amazonResponse: Awaited<ReturnType<MCFAdapter['createFulfillmentOrder']>>
  try {
    amazonResponse = await adapter.createFulfillmentOrder({
      sellerFulfillmentOrderId,
      marketplaceId,
      displayableOrderId: order.channelOrderId,
      displayableOrderDate: order.purchaseDate ?? order.createdAt,
      displayableOrderComment: args.comment,
      shippingSpeedCategory: shippingSpeed,
      destinationAddress: destination,
      items: itemsToShip.map((it, idx) => ({
        sellerSku: sellerSkuOf.get(productOf(it)!.id)!,
        sellerFulfillmentOrderItemId: `${orderId.slice(-8)}-${idx}`,
        quantity: it.quantity,
      })),
    })
  } catch (err) {
    // A second try of a request whose first answer got lost: "no" can also mean "I have it already".
    const seen = existingActive && notTaken(err) ? await adapter.getFulfillmentOrder(sellerFulfillmentOrderId).catch((why: unknown) => (notThere(why) ? null : 'NOBODY_KNOWS' as const)) : null
    if (seen && seen !== 'NOBODY_KNOWS') return amazonHasIt(claimed, { status: seen.status, raw: seen.raw })
    if (notTaken(err) && seen === null) {
      await releaseOwnHolds(reservations, 'amazon-mcf:create-rollback', 'SP-API failure')
      await prisma.mCFShipment.deleteMany({ where: { id: claimed.id, status: MCF_SENDING } })
      throw err
    }
    // Amazon may have it. The row and the holds stay, so nobody ships it a second time, and the status job looks.
    await prisma.mCFShipment.updateMany({ where: { id: claimed.id, status: MCF_SENDING }, data: { lastError: errorText(err).slice(0, 500) } })
    logger.warn('amazon-mcf: no clear answer to a create', { orderId, mcfId: claimed.id, error: errorText(err) })
    throw new Error('Amazon did not answer. It may have the order. Nexus looks at Amazon again by itself and never sends it twice: look at this order in some minutes.')
  }
  return amazonHasIt(claimed, { status: 'NEW', raw: amazonResponse.raw, id: amazonResponse.amazonFulfillmentOrderId })
}

/**
 * Writes down, under the order's lock, that Amazon is asked, and with which number. Refused when the order is over, waits, is not
 * paid, has a parcel of our own, or another press was faster. The number counts the requests of this order (`MCF-<order>-1`): a
 * second try of the same request has the same one, and Amazon takes a number once.
 */
async function claimForAmazon(input: { orderId: string; marketplaceId: string; displayableOrderId: string; shippingSpeed: string; again: { id: string; requestedAt: Date } | null; notPaidOk: boolean }) {
  const { orderId } = input
  const names = await payOnDeliveryNames()
  return prisma.$transaction(async (tx) => {
    await lockWhoShips(tx, orderId)
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { ...PAYMENT_SELECT, ...WAIT_SELECT } })
    if (!order) throw new Error('This order does not exist any more.')
    if (OVER[order.status]) throw new Error(`This order is ${OVER[order.status]}: Amazon does not send it.`)
    const waits = waitRefusal(order)
    if (waits) throw new Error(waits.body.error)
    if (!input.notPaidOk && paymentOf(order, names) === 'NOT_PAID') throw new Error('This order is not paid yet: the channel says so. Nothing was sent.')
    const own = await tx.shipment.findFirst({ where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } }, select: { labelUrl: true, trackingNumber: true, sendcloudParcelId: true, labelAttemptId: true } })
    if (own) {
      throw new Error(own.labelUrl || own.trackingNumber || own.sendcloudParcelId || own.labelAttemptId
        ? 'This order has a parcel of your own with a label. Send that one, or void its label first. Amazon was not asked.'
        : 'This order has a parcel of your own. Take it away first (open the order, Parcels). Amazon was not asked.')
    }
    if (input.again) {
      // The same request once more, with its own number: only one of two presses gets it.
      const { count } = await tx.mCFShipment.updateMany({ where: { id: input.again.id, status: MCF_SENDING, requestedAt: input.again.requestedAt }, data: { requestedAt: new Date(), lastError: null } })
      if (count === 0) throw new Error('Somebody else asked Amazon a moment ago. Look at the order again.')
      return tx.mCFShipment.findUniqueOrThrow({ where: { id: input.again.id } })
    }
    const before = await tx.mCFShipment.findMany({ where: { orderId }, select: { status: true } })
    if (before.some((row) => !(MCF_NOT_SHIPPING_STATUSES as readonly string[]).includes(row.status))) throw new Error('Somebody else asked Amazon a moment ago. Look at the order again.')
    const number = `MCF-${orderId.slice(-12)}-${before.length + 1}`
    return tx.mCFShipment.create({
      data: { orderId, amazonFulfillmentOrderId: number, sellerFulfillmentOrderId: number, status: MCF_SENDING, marketplaceId: input.marketplaceId, displayableOrderId: input.displayableOrderId, shippingSpeedCategory: input.shippingSpeed },
    })
  })
}

/** Amazon has the order: the row says so, the order is Amazon's, and our own shelf gives back what it kept. Safe to repeat. */
async function amazonHasIt(row: { id: string; orderId: string; amazonFulfillmentOrderId: string }, seen: { status: string; raw: unknown; id?: string }): Promise<{ id: string; amazonFulfillmentOrderId: string; status: string }> {
  // What Amazon says of a request that was lost comes with the next status read: here it is new.
  const amazonFulfillmentOrderId = seen.id ?? row.amazonFulfillmentOrderId
  await prisma.mCFShipment.updateMany({ where: { id: row.id, status: MCF_SENDING }, data: { status: 'NEW', amazonFulfillmentOrderId, rawResponse: seen.raw as object, lastError: null } })
  // Amazon ships it now: a wait that began meanwhile means nothing any more.
  await prisma.order.update({ where: { id: row.orderId }, data: { fulfillmentMethod: 'MCF', ...NO_WAIT } })
  logger.info('amazon-mcf: shipment created', { orderId: row.orderId, mcfId: row.id, fulfillmentOrderId: amazonFulfillmentOrderId })
  await handOverFromWarehouse(row.orderId)
  return { id: row.id, amazonFulfillmentOrderId, status: 'NEW' }
}

/**
 * K1 (G3) — release only the holds this MCF call made (by id). The order's warehouse hold, made by the
 * channel import, is not MCF's to give back. Best effort: the reconcile is the backstop.
 */
async function releaseOwnHolds(ids: string[], actor: string, reason: string): Promise<void> {
  for (const id of ids) {
    try {
      await releaseReservation(id, { actor, reason })
    } catch (err) {
      logger.warn('amazon-mcf: rollback release failed (continuing)', { reservationId: id, error: err instanceof Error ? err.message : String(err) })
    }
  }
}

/**
 * K1 (G3, G2) — Amazon has the order: the order's own-warehouse holds are given back (Amazon ships from
 * FBA), and so are the units an eBay import took at once (the old model: ORDER_PLACED), so one sale is
 * never taken from both the warehouse and FBA. Best effort; a failure is logged and the reconcile and the
 * cap (the import take counts in it) keep it from being taken twice.
 */
async function handOverFromWarehouse(orderId: string): Promise<void> {
  try {
    await releaseOpenOrder({ orderId, actor: 'amazon-mcf:routed', reason: 'sent to Amazon MCF', side: 'warehouse' })
  } catch (err) {
    logger.warn('amazon-mcf: releasing the warehouse hold failed (continuing)', { orderId, error: err instanceof Error ? err.message : String(err) })
  }
  try {
    const back = await giveBackOrderTakes(orderId, 'amazon-mcf:routed')
    if (back.errors.length) logger.warn('amazon-mcf: giving back the import take failed in part', { orderId, errors: back.errors })
  } catch (err) {
    logger.warn('amazon-mcf: giving back the import take failed (continuing)', { orderId, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * K1 (G3) — an MCF order cancelled at Amazon (or by the operator): only its FBA holds are given back,
 * and the order is held on the warehouse again (best effort, one hold per product, from the market's
 * "Sells from" list) unless it is over (cancelled, refunded, returned, shipped). A product the warehouse
 * cannot cover raises the owner's shortfall alert; nothing goes negative.
 */
async function handBackToWarehouse(orderId: string, actor: string, reason: string): Promise<number> {
  const released = await releaseOpenOrder({ orderId, actor, reason, side: 'fba' })
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, channel: true, channelOrderId: true, marketplace: true, channelConnectionId: true, items: { select: { productId: true, sku: true, quantity: true } } },
    })
    if (!order || ['CANCELLED', 'REFUNDED', 'RETURNED', 'SHIPPED', 'DELIVERED'].includes(order.status)) return released
    const warehouseId = await resolveLocationByCode('IT-MAIN')
    if (!warehouseId) {
      logger.warn('amazon-mcf: IT-MAIN location missing — the warehouse hold was not made again', { orderId })
      return released
    }
    const lines = order.items.filter((it): it is { productId: string; sku: string; quantity: number } => !!it.productId && it.quantity > 0)
    const skuOf = new Map(lines.map((it) => [it.productId, it.sku]))
    const short: Array<{ productId: string; sku: string; quantity: number }> = []
    for (const it of unitsPerProduct(lines)) {
      try {
        // Only what the order still owes: units it already took (an import take never given back) are not held again.
        const owes = Math.min(it.quantity, await orderStillOwes(orderId, it.productId))
        if (!(owes > 0)) continue
        await reserveOpenOrder({
          orderId, productId: it.productId, locationId: warehouseId, quantity: owes, actor,
          sale: { channel: order.channel, marketplace: order.marketplace ?? null, channelConnectionId: order.channelConnectionId ?? null },
        })
      } catch (err) {
        if (err instanceof InsufficientStockError) short.push({ productId: it.productId, sku: skuOf.get(it.productId) ?? it.productId, quantity: it.quantity })
        else logger.warn('amazon-mcf: warehouse hold after the MCF cancel failed (continuing)', { orderId, productId: it.productId, error: err instanceof Error ? err.message : String(err) })
      }
    }
    if (short.length) {
      await raiseChannelAlertInTx(prisma, {
        kind: 'channel-order-stock-shortfall', severity: 'danger',
        title: short.length === 1
          ? `An order of ${short[0].quantity} × ${short[0].sku} came back from Amazon MCF without stock`
          : `An order came back from Amazon MCF without stock for ${short.length} products`,
        body: `Amazon MCF did not ship order ${order.channelOrderId} (${reason}). Your own warehouse could not hold ${short.map((s) => `${s.quantity} × ${s.sku}`).join(', ')}. Nothing was taken from stock. Check the stock before you ship it yourself.`,
        entityType: 'Order', entityId: orderId, href: `/orders/${orderId}`,
        meta: { channelOrderId: order.channelOrderId, lines: short },
      }, { occurrenceId: `amazon-mcf-unrouted:${orderId}:${short.map((s) => s.productId).sort().join(',')}` })
    }
  } catch (err) {
    logger.warn('amazon-mcf: putting the order back on the warehouse failed (continuing)', { orderId, error: err instanceof Error ? err.message : String(err) })
  }
  return released
}

/**
 * Status lifecycle constants. Status names mirror Amazon's
 * FulfillmentOrder lifecycle.
 */
const TERMINAL_STATUSES = new Set(['COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'])
const COMPLETE_STATUSES = new Set(['COMPLETE', 'COMPLETE_PARTIALLED'])
const CANCELLED_STATUSES = new Set(['CANCELLED', 'UNFULFILLABLE', 'INVALID'])

/**
 * Pull the current status from Amazon and reconcile with our row.
 * Idempotent — terminal statuses are observed-once: consume / release
 * happens the first time we see COMPLETE / CANCELLED.
 */
export async function syncMCFStatus(
  adapter: MCFAdapter,
  amazonFulfillmentOrderId: string,
): Promise<{ id: string; status: string; changed: boolean }> {
  const shipment = await prisma.mCFShipment.findUnique({
    where: { workspace_amazonFulfillmentOrderId: workspaceKey({ amazonFulfillmentOrderId: amazonFulfillmentOrderId }) },
  })
  if (!shipment) {
    throw new Error(`syncMCFStatus: shipment ${amazonFulfillmentOrderId} not found`)
  }

  let result: Awaited<ReturnType<MCFAdapter['getFulfillmentOrder']>>
  try {
    result = await adapter.getFulfillmentOrder(amazonFulfillmentOrderId)
    if (shipment.status === MCF_SENDING) await amazonHasIt(shipment, { status: result.status, raw: result.raw })
  } catch (err) {
    // The request never reached Amazon: the order is ours again, as if nobody had pressed.
    if (shipment.status === MCF_SENDING && notThere(err) && Date.now() - shipment.requestedAt.getTime() > SENT_FOR_SURE_MS) {
      const { count } = await prisma.mCFShipment.deleteMany({ where: { id: shipment.id, status: MCF_SENDING, requestedAt: shipment.requestedAt } })
      if (count > 0) await releaseOpenOrder({ orderId: shipment.orderId, actor: 'amazon-mcf:never-arrived', reason: 'Amazon never got the request', side: 'fba' })
      logger.warn('amazon-mcf: a request never reached Amazon; the order is in the ship queue again', { orderId: shipment.orderId })
      return { id: shipment.id, status: 'NOT_SENT', changed: true }
    }
    await prisma.mCFShipment.update({
      where: { id: shipment.id },
      data: { lastSyncedAt: new Date(), lastError: err instanceof Error ? err.message : String(err) },
    })
    throw err
  }

  const newStatus = result.status
  const firstShipment = result.fulfillmentShipments?.[0]
  const trackingNumber = firstShipment?.trackingNumber ?? null
  const carrier = firstShipment?.carrier ?? null
  const shippedAt = firstShipment?.shippedDate ? new Date(firstShipment.shippedDate) : null
  const deliveredAt = firstShipment?.deliveredDate ? new Date(firstShipment.deliveredDate) : null

  const previousTerminal = TERMINAL_STATUSES.has(shipment.status)
  const newTerminal = TERMINAL_STATUSES.has(newStatus)
  const justCompleted = !previousTerminal && COMPLETE_STATUSES.has(newStatus)
  const justCancelled = !previousTerminal && CANCELLED_STATUSES.has(newStatus)

  await prisma.mCFShipment.update({
    where: { id: shipment.id },
    data: {
      status: newStatus,
      lastSyncedAt: new Date(),
      trackingNumber: trackingNumber ?? shipment.trackingNumber,
      carrier: carrier ?? shipment.carrier,
      shippedAt: shippedAt ?? shipment.shippedAt,
      deliveredAt: deliveredAt ?? shipment.deliveredAt,
      cancelledAt: justCancelled ? new Date() : shipment.cancelledAt,
      rawResponse: result.raw as object,
      lastError: null,
    },
  })

  // Reconcile inventory on first observation of a terminal status.
  if (justCompleted) {
    try {
      // K1 — Amazon shipped FBA units: only the FBA holds are taken. What the warehouse still holds or took
      // at import for this order (an MCF order made before holds knew their side) is given back first, so
      // the cap lets the FBA take through and the sale is taken once. Both are idempotent.
      const back = await giveBackOrderTakes(shipment.orderId, 'amazon-mcf:complete')
      if (back.errors.length) logger.warn('amazon-mcf: giving back the import take failed in part', { orderId: shipment.orderId, errors: back.errors })
      const consumed = await consumeOpenOrder({ orderId: shipment.orderId, actor: 'amazon-mcf:complete', side: 'fba' })
      await releaseOpenOrder({ orderId: shipment.orderId, actor: 'amazon-mcf:complete', reason: 'shipped by Amazon MCF', side: 'warehouse' })
      logger.info('amazon-mcf: consumed reservations on COMPLETE', { orderId: shipment.orderId, consumed })
    } catch (err) {
      logger.warn('amazon-mcf: consumeOpenOrder failed (continuing)', {
        orderId: shipment.orderId, error: err instanceof Error ? err.message : String(err),
      })
    }
  } else if (justCancelled) {
    try {
      const released = await handBackToWarehouse(shipment.orderId, 'amazon-mcf:cancelled', `MCF status ${newStatus}`)
      logger.info('amazon-mcf: released reservations on CANCELLED/UNFULFILLABLE/INVALID', {
        orderId: shipment.orderId, released, status: newStatus,
      })
    } catch (err) {
      logger.warn('amazon-mcf: releaseOpenOrder failed (continuing)', {
        orderId: shipment.orderId, error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return { id: shipment.id, status: newStatus, changed: newStatus !== shipment.status || newTerminal }
}

/**
 * Outbound v2 — why an operator cancel did not finish, for the screen (the route answers `{ error, code }`):
 *   AMAZON_REFUSED   Amazon answered the cancel with a 4xx (not 429): it said no, nothing changed in Nexus
 *   HANDBACK_FAILED  Amazon cancelled, then Nexus could not mark the row or hand the order back to the warehouse
 * Any other failure (not configured, a gateway refusal, no answer, a 5xx, a 429) stays a plain Error with its message.
 */
export type McfCancelCode = 'AMAZON_REFUSED' | 'HANDBACK_FAILED'
export class McfCancelError extends Error {
  constructor(readonly code: McfCancelCode, message: string) {
    super(message)
    this.name = 'McfCancelError'
  }
}

/** The SP-API client throws `HTTP <status> — <body>`: a 4xx other than 429 is Amazon saying no. */
export function isAmazonRefusal(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /^HTTP 4(?!29)\d\d\b/.test(message)
}


/**
 * Operator-initiated cancel. Posts to SP-API; on success releases
 * the reservations and marks the row CANCELLED. Amazon may reject
 * cancellation if the shipment is already shipped — we surface the
 * error to the operator without changing local state.
 */
export async function cancelMCFShipment(
  adapter: MCFAdapter,
  amazonFulfillmentOrderId: string,
  reason?: string,
): Promise<{ id: string; status: string }> {
  const shipment = await prisma.mCFShipment.findUnique({
    where: { workspace_amazonFulfillmentOrderId: workspaceKey({ amazonFulfillmentOrderId: amazonFulfillmentOrderId }) },
  })
  if (!shipment) {
    throw new Error(`cancelMCFShipment: shipment ${amazonFulfillmentOrderId} not found`)
  }
  if (TERMINAL_STATUSES.has(shipment.status)) {
    return { id: shipment.id, status: shipment.status }
  }

  try {
    await adapter.cancelFulfillmentOrder(amazonFulfillmentOrderId)
  } catch (err) {
    if (isAmazonRefusal(err)) throw new McfCancelError('AMAZON_REFUSED', errorText(err))
    throw err
  }

  try {
    await prisma.mCFShipment.update({
      where: { id: shipment.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        lastSyncedAt: new Date(),
        lastError: null,
      },
    })
    await handBackToWarehouse(shipment.orderId, 'amazon-mcf:operator-cancel', reason ?? 'operator cancelled')
  } catch (err) {
    logger.warn('amazon-mcf: cancelled at Amazon, the hand-back failed', { orderId: shipment.orderId, mcfId: shipment.id, error: errorText(err) })
    throw new McfCancelError('HANDBACK_FAILED', errorText(err))
  }
  logger.info('amazon-mcf: shipment cancelled by operator', {
    orderId: shipment.orderId, mcfId: shipment.id, reason,
  })
  return { id: shipment.id, status: 'CANCELLED' }
}

/** The MCF statuses that end a shipment (the list's `active` filter is everything else). */
export const MCF_DONE_STATUSES = ['COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'] as const
/** Of the ended ones, those where Amazon did not fulfil it. */
export const MCF_PROBLEM_STATUSES = ['UNFULFILLABLE', 'INVALID'] as const

export interface McfStatusCounts {
  /** Every status present, as stored. */
  byStatus: Record<string, number>
  /** Not ended (the list's `status=active`). */
  active: number
  /** Ended well or by a person: COMPLETE, COMPLETE_PARTIALLED, CANCELLED. */
  done: number
  /** UNFULFILLABLE + INVALID. */
  problem: number
  total: number
}

/** Outbound v2 visual pass (B2) — the MCF screen's status bar: one groupBy over the business's MCF shipments. */
export async function mcfStatusCounts(): Promise<McfStatusCounts> {
  const rows = await prisma.mCFShipment.groupBy({ by: ['status'], _count: { _all: true } })
  const out: McfStatusCounts = { byStatus: {}, active: 0, done: 0, problem: 0, total: 0 }
  for (const row of rows) {
    const n = row._count._all
    out.byStatus[row.status] = n
    out.total += n
    if ((MCF_PROBLEM_STATUSES as readonly string[]).includes(row.status)) out.problem += n
    else if ((MCF_DONE_STATUSES as readonly string[]).includes(row.status)) out.done += n
    else out.active += n
  }
  return out
}

/**
 * List MCF shipments for the dashboard. Filterable by status.
 */
export async function listMCFShipments(opts: {
  status?: string
  limit?: number
} = {}): Promise<Array<{
  id: string
  orderId: string
  channelOrderId: string
  channel: string
  amazonFulfillmentOrderId: string
  status: string
  trackingNumber: string | null
  carrier: string | null
  shippedAt: Date | null
  deliveredAt: Date | null
  requestedAt: Date
  lastSyncedAt: Date | null
  lastError: string | null
  /** Outbound v2 — the order as the MCF screen shows it, with its tags. */
  order: { id: string; channel: string; marketplace: string | null; channelOrderId: string; customerName: string } & OrderFlags
  /** Outbound v2 — the order's lines: title · variant · photo. */
  items: Array<{ sku: string; quantity: number; title: string | null; variant: string | null; thumbnailUrl: string | null }>
}>> {
  const limit = Math.min(500, Math.max(1, opts.limit ?? 100))
  const where: any = {}
  if (opts.status && opts.status !== 'all') {
    if (opts.status === 'active') {
      where.status = { notIn: [...MCF_DONE_STATUSES] }
    } else {
      where.status = opts.status
    }
  }
  const rows = await prisma.mCFShipment.findMany({
    where,
    orderBy: { requestedAt: 'desc' },
    take: limit,
    include: {
      order: {
        select: {
          id: true, channelOrderId: true, marketplace: true, customerName: true, ...ORDER_FLAG_SELECT,
          items: { select: { sku: true, quantity: true, productId: true }, orderBy: { id: 'asc' } },
        },
      },
    },
  })
  // Outbound v2 — 3 queries for the page (products, photos, live MCF).
  const display = await rowDisplay({ productIds: rows.flatMap((r) => r.order.items.map((it) => it.productId)), orderIds: rows.map((r) => r.orderId) })
  return rows.map((r) => ({
    id: r.id,
    orderId: r.orderId,
    channelOrderId: r.order.channelOrderId,
    channel: String(r.order.channel),
    amazonFulfillmentOrderId: r.amazonFulfillmentOrderId,
    status: r.status,
    trackingNumber: r.trackingNumber,
    carrier: r.carrier,
    shippedAt: r.shippedAt,
    deliveredAt: r.deliveredAt,
    requestedAt: r.requestedAt,
    lastSyncedAt: r.lastSyncedAt,
    lastError: r.lastError,
    order: {
      id: r.order.id, channel: String(r.order.channel), marketplace: r.order.marketplace, channelOrderId: r.order.channelOrderId,
      customerName: r.order.customerName, ...display.flags(r.order),
    },
    items: r.order.items.map((it) => {
      const { title, variant, thumbnailUrl } = display.line(it.productId)
      return { sku: it.sku, quantity: it.quantity, title, variant, thumbnailUrl }
    }),
  }))
}

/**
 * Stub adapter that throws on every call — used when SP-API isn't
 * configured (no env vars). Routes use this to return a clear error
 * instead of crashing.
 */
export const unconfiguredAdapter: MCFAdapter = {
  async createFulfillmentOrder() {
    throw new Error('MCF: SP-API not configured (set AMAZON_SP_API_* env vars)')
  },
  async getFulfillmentOrder() {
    throw new Error('MCF: SP-API not configured')
  },
  async cancelFulfillmentOrder() {
    throw new Error('MCF: SP-API not configured')
  },
}

// FCF.5 — real SP-API adapter over the FBA Fulfillment Outbound API
// (v2020-07-01). Maps the MCFAdapter surface onto the three operations the
// service needs. Amazon's create returns no order id in the body — the
// seller-provided sellerFulfillmentOrderId IS the lookup key for get/cancel,
// so we echo it back as amazonFulfillmentOrderId (what the service stores +
// later passes to get/cancel). Sandbox host is used when AMAZON_MCF_SANDBOX=1
// so MCF can be exercised end-to-end without shipping real product.
const FBA_OUTBOUND_BASE = '/fba/outbound/2020-07-01'

export function createSpApiMcfAdapter(
  client: SpApiRequester = amazonSpApiClient,
  opts: { sandbox?: boolean } = {},
): MCFAdapter {
  const sandbox = opts.sandbox ?? process.env.AMAZON_MCF_SANDBOX === '1'
  return {
    async createFulfillmentOrder(args) {
      const body = {
        sellerFulfillmentOrderId: args.sellerFulfillmentOrderId,
        displayableOrderId: args.displayableOrderId,
        displayableOrderDate: args.displayableOrderDate.toISOString(),
        displayableOrderComment: args.displayableOrderComment ?? args.displayableOrderId,
        shippingSpeedCategory: args.shippingSpeedCategory,
        marketplaceId: args.marketplaceId,
        destinationAddress: {
          name: args.destinationAddress.name,
          addressLine1: args.destinationAddress.addressLine1,
          ...(args.destinationAddress.addressLine2 ? { addressLine2: args.destinationAddress.addressLine2 } : {}),
          city: args.destinationAddress.city,
          ...(args.destinationAddress.stateOrRegion ? { stateOrRegion: args.destinationAddress.stateOrRegion } : {}),
          postalCode: args.destinationAddress.postalCode,
          countryCode: args.destinationAddress.countryCode,
          ...(args.destinationAddress.phone ? { phone: args.destinationAddress.phone } : {}),
        },
        items: args.items.map((it) => ({
          sellerSku: it.sellerSku,
          sellerFulfillmentOrderItemId: it.sellerFulfillmentOrderItemId,
          quantity: it.quantity,
          ...(it.perUnitDeclaredValue ? { perUnitDeclaredValue: it.perUnitDeclaredValue } : {}),
        })),
      }
      const raw = await client.request('POST', `${FBA_OUTBOUND_BASE}/fulfillmentOrders`, {
        body, sandbox, label: 'mcf:createFulfillmentOrder',
      })
      return { amazonFulfillmentOrderId: args.sellerFulfillmentOrderId, raw }
    },

    async getFulfillmentOrder(id) {
      const res = await client.request('GET', `${FBA_OUTBOUND_BASE}/fulfillmentOrders/${encodeURIComponent(id)}`, {
        sandbox, label: 'mcf:getFulfillmentOrder',
      })
      const payload = ((res as Record<string, unknown> | null)?.payload ?? res) as Record<string, unknown>
      const fo = (payload?.fulfillmentOrder ?? {}) as Record<string, unknown>
      const shipments = (payload?.fulfillmentShipments ?? []) as Array<Record<string, unknown>>
      return {
        status: String(fo.fulfillmentOrderStatus ?? 'UNKNOWN'),
        receivedDate: fo.receivedDate as string | undefined,
        statusUpdatedDate: fo.statusUpdatedDate as string | undefined,
        fulfillmentShipments: shipments.map((s) => {
          const pkg = ((s.fulfillmentShipmentPackage as Array<Record<string, unknown>> | undefined)?.[0]) ?? {}
          return {
            shipmentStatus: s.fulfillmentShipmentStatus as string | undefined,
            trackingNumber: pkg.trackingNumber as string | undefined,
            carrier: pkg.carrierCode as string | undefined,
            shippedDate: s.shippingDate as string | undefined,
            deliveredDate: s.estimatedArrivalDate as string | undefined,
          }
        }),
        raw: res,
      }
    },

    async cancelFulfillmentOrder(id) {
      const raw = await client.request('PUT', `${FBA_OUTBOUND_BASE}/fulfillmentOrders/${encodeURIComponent(id)}/cancel`, {
        sandbox, label: 'mcf:cancelFulfillmentOrder',
      })
      return { raw }
    },
  }
}

// Centralised resolver — live SP-API adapter when AMAZON_MCF_LIVE=1, else the
// stub that throws a clear "not configured" error. Single source of truth for
// the route + the status-sync cron + the SQS poller.
export function resolveMcfAdapter(): MCFAdapter {
  if (process.env.AMAZON_MCF_LIVE === '1') return createSpApiMcfAdapter()
  return unconfiguredAdapter
}

/**
 * FCF.6 — pending (in-flight) MCF units per product: the sum of active
 * reservations at any AMAZON_FBA-type location for orders that haven't shipped
 * or cancelled yet. These units are still counted in Amazon's FBA SELLABLE
 * number, so available-to-publish for an FBA/MCF listing must subtract them or
 * we'd oversell the FBA pool against our own in-flight MCF orders.
 *
 * Returns a Map<productId, pendingUnits>; products with none are absent.
 */
export async function getPendingMcfReservedByProduct(
  productIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (productIds.length === 0) return out
  const rows = await prisma.stockReservation.findMany({
    where: {
      consumedAt: null,
      releasedAt: null,
      stockLevel: { productId: { in: productIds }, location: { type: 'AMAZON_FBA' } },
    },
    select: { quantity: true, stockLevel: { select: { productId: true } } },
  })
  for (const r of rows) {
    const pid = r.stockLevel.productId
    out.set(pid, (out.get(pid) ?? 0) + r.quantity)
  }
  return out
}
