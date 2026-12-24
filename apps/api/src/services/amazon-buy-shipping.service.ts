/**
 * O.16b — Amazon Buy Shipping (Merchant Fulfillment Network).
 *
 * SP-API Merchant Fulfillment endpoints:
 *   POST /mfn/v0/eligibleShippingServices  → rate quotes
 *   POST /mfn/v0/shipments                  → purchase label (commits)
 *   DELETE /mfn/v0/shipments/{id}           → cancel before pickup
 *
 * Why operators want it: Buy Shipping rates are usually 5–15%
 * cheaper than retail Sendcloud / direct-carrier rates because
 * Amazon negotiates volume discounts and resells. It also
 * auto-credits VTR (valid tracking) for FBM orders, so it's the
 * lowest-friction way to keep VTR ≥95%.
 *
 * Why this commit ships as a STUB:
 *   1. Real SP-API calls require sandbox testing first; misconfigured
 *      production calls can buy real labels with real money.
 *   2. PDF label storage needs a Cloudinary / S3 integration commit
 *      of its own.
 *   3. Cancel-before-pickup needs a refund flow that the operator
 *      must approve to avoid runaway costs on misclicks.
 *
 * What this commit DOES land:
 *   - Service shape with real SP-API call sites marked clearly
 *   - dryRun mock rates that mirror the real response shape so the
 *     UI can be exercised end-to-end without credentials
 *   - Env flag NEXUS_ENABLE_AMAZON_BUY_SHIPPING=true to flip
 *     between dryRun and real (real path returns a "not implemented
 *     yet" error today; the actual SP-API client wiring is the
 *     follow-up commit)
 *
 * Operator impact today: visible "Buy Shipping rates" button on
 * FBM order detail returns mock quotes; purchasing returns a stub
 * confirmation. Production flip is one env var + a single follow-up
 * commit (the SP-API client + Cloudinary label storage) away.
 */

import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { createOrderShipmentInTx, isOneRootViolation, resolveShipmentWarehouse } from './fulfillment/shipment.service.js'
import { waitRefusal, WAIT_SELECT } from './fulfillment/order-wait.js'
import { recordRoutingDecision } from './order-routing.service.js'

const BUY_SHIPPING_EXISTS = 'This order already has a shipment: buy its label from Outbound.'

const ENABLED = process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING === 'true'

export interface RateQuote {
  serviceId: string
  carrierName: string
  serviceName: string
  totalCharge: { currencyCode: string; amount: number }
  estimatedTransitDays: number
  guaranteedDelivery: boolean
}

export interface RateQuoteResponse {
  orderId: string
  channelOrderId: string
  rates: RateQuote[]
  source: 'real' | 'dryRun'
  message?: string
}

export interface LabelPurchaseResponse {
  orderId: string
  shipmentId: string
  trackingNumber: string
  labelUrl: string
  totalCharge: { currencyCode: string; amount: number }
  source: 'real' | 'dryRun'
  message?: string
}

const MOCK_RATES: RateQuote[] = [
  {
    serviceId: 'mock-amzl-2d',
    carrierName: 'AMZL',
    serviceName: 'Standard 2-day',
    totalCharge: { currencyCode: 'EUR', amount: 4.99 },
    estimatedTransitDays: 2,
    guaranteedDelivery: false,
  },
  {
    serviceId: 'mock-amzl-1d',
    carrierName: 'AMZL',
    serviceName: 'Premium next-day',
    totalCharge: { currencyCode: 'EUR', amount: 8.49 },
    estimatedTransitDays: 1,
    guaranteedDelivery: true,
  },
  {
    serviceId: 'mock-poste-3d',
    carrierName: 'Poste Italiane',
    serviceName: 'Pacco Standard',
    totalCharge: { currencyCode: 'EUR', amount: 3.95 },
    estimatedTransitDays: 3,
    guaranteedDelivery: false,
  },
]

export async function getBuyShippingRates(orderId: string): Promise<RateQuoteResponse> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      channel: true,
      fulfillmentMethod: true,
      channelOrderId: true,
      shippingAddress: true,
    },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)
  if (order.channel !== 'AMAZON' || order.fulfillmentMethod !== 'FBM') {
    throw new Error('Buy Shipping only applies to Amazon FBM orders')
  }

  if (!ENABLED) {
    logger.info('amazon-buy-shipping: returning dryRun rates', { orderId })
    return {
      orderId,
      channelOrderId: order.channelOrderId,
      rates: MOCK_RATES,
      source: 'dryRun',
      message:
        'NEXUS_ENABLE_AMAZON_BUY_SHIPPING is not set — returning mock rates so the UI can be exercised. Production flip requires the SP-API Merchant Fulfillment client wire (follow-up commit).',
    }
  }

  // Real path. Requires:
  //   1. amazon-sp-api.client wired to /mfn/v0/eligibleShippingServices
  //   2. Order shippingAddress mapped to SP-API ShipFromAddress shape
  //   3. Box dimensions + weight (currently not on Order; default to
  //      a "standard parcel" 30×20×10 cm / 1 kg until variant-level
  //      packaging metadata lands)
  // Until the client wires up:
  throw new Error(
    'Real Buy Shipping rate-quote path not yet implemented; toggle NEXUS_ENABLE_AMAZON_BUY_SHIPPING=false to use dryRun, or ship the follow-up commit that wires amazon-sp-api.client.eligibleShippingServices().',
  )
}

export async function purchaseBuyShippingLabel(args: {
  orderId: string
  serviceId: string
}): Promise<LabelPurchaseResponse> {
  const order = await prisma.order.findUnique({
    where: { id: args.orderId },
    select: {
      id: true,
      channelOrderId: true,
      channel: true,
      fulfillmentMethod: true,
      ...WAIT_SELECT,
      items: {
        select: {
          id: true,
          productId: true,
          sku: true,
          quantity: true,
        },
      },
    },
  })
  if (!order) throw new Error(`Order ${args.orderId} not found`)
  if (order.channel !== 'AMAZON' || order.fulfillmentMethod !== 'FBM') {
    throw new Error('Buy Shipping only applies to Amazon FBM orders')
  }

  // AU.9 — guard against duplicate Buy Shipping shipments. If a
  // non-cancelled Buy Shipping shipment already exists for this
  // order, return early instead of buying a second label.
  const existing = await prisma.shipment.findFirst({
    where: {
      orderId: order.id,
      carrierCode: 'AMAZON_BUY_SHIPPING',
      status: { notIn: ['CANCELLED'] },
    },
    select: { id: true, trackingNumber: true, labelUrl: true },
  })
  if (existing && existing.trackingNumber) {
    return {
      orderId: order.id,
      shipmentId: existing.id,
      trackingNumber: existing.trackingNumber,
      labelUrl: existing.labelUrl ?? '',
      totalCharge: { currencyCode: 'EUR', amount: 0 },
      source: ENABLED ? 'real' : 'dryRun',
      message: 'Buy Shipping label already purchased for this order — returning existing shipment.',
    }
  }

  // K4 — a label is bought only for an order with no live shipment yet: one already made in Outbound gets its label
  // there (createOrderShipmentInTx refuses it again under the lock below).
  const liveRoot = await prisma.shipment.findFirst({
    where: { orderId: order.id, splitFromShipmentId: null, status: { not: 'CANCELLED' }, deletedAt: null },
    select: { id: true },
  })
  if (liveRoot) throw new Error(BUY_SHIPPING_EXISTS)
  // Asked before the purchase: a refusal after it would leave a paid label. The creator below asks again.
  const waits = waitRefusal(order)
  if (waits) throw new Error(waits.body.error)

  let response: LabelPurchaseResponse
  if (!ENABLED) {
    const mockTracking = `MOCK${Date.now()}`
    logger.info('amazon-buy-shipping: returning dryRun label', {
      orderId: args.orderId,
      serviceId: args.serviceId,
      mockTracking,
    })
    response = {
      orderId: args.orderId,
      shipmentId: `mock-ship-${Date.now()}`,
      trackingNumber: mockTracking,
      labelUrl:
        'https://placeholder.example/buy-shipping-label.pdf', // not a real URL; UI shows it disabled
      totalCharge: { currencyCode: 'EUR', amount: 0 },
      source: 'dryRun',
      message:
        'dryRun: no real label purchased, but a Shipment row was created so the order flows into /fulfillment/outbound. Flip NEXUS_ENABLE_AMAZON_BUY_SHIPPING=true to wire real SP-API.',
    }
  } else {
    throw new Error(
      'Real Buy Shipping label-purchase path not yet implemented; needs the SP-API client wire + Cloudinary/S3 label storage.',
    )
  }

  // AU.9 — persist a Shipment row so the order flows into the
  // /fulfillment/outbound pack queue. Status LABEL_PRINTED matches
  // what fulfillment.routes.ts uses elsewhere when a carrier label
  // exists pre-pack (e.g. Sendcloud bulk-print). The pack station
  // can then mark PACKED + SHIPPED as the parcel goes out.
  // Outbound K4 (G5) — born through the one shipment creator: under the order's lock, refused when the order already
  // has a shipment (buy its label from Outbound instead) or is closed.
  const full = await prisma.order.findUnique({ where: { id: order.id } })
  const warehouse = full ? await resolveShipmentWarehouse(prisma, full) : null
  let made: Awaited<ReturnType<typeof createOrderShipmentInTx>>
  try {
    made = await prisma.$transaction((tx) => createOrderShipmentInTx(tx, {
      order: { id: order.id },
      warehouseId: warehouse?.warehouseId ?? null,
      carrierCode: 'AMAZON_BUY_SHIPPING',
      status: 'LABEL_PRINTED',
      source: 'buy-shipping',
      serviceCode: args.serviceId,
      label: {
        trackingNumber: response.trackingNumber,
        labelUrl: response.labelUrl || null,
        labelPrintedAt: new Date(),
        costCents: Math.round(response.totalCharge.amount * 100),
        currencyCode: response.totalCharge.currencyCode,
        // T3 (S3) — the charge Amazon returned at purchase.
        costSource: 'BUY_SHIPPING_QUOTE',
      },
    }))
  } catch (error) {
    if (!isOneRootViolation(error)) throw error
    throw new Error(BUY_SHIPPING_EXISTS)
  }
  if (!made.ok) throw new Error(made.refusal.body.code === 'SHIPMENT_EXISTS' ? BUY_SHIPPING_EXISTS : made.refusal.body.error)
  const shipment = made.shipment
  if (warehouse) await recordRoutingDecision(order.id, warehouse) // after the commit; never throws

  // Return the real Shipment.id (not the mock one). Callers who
  // need the carrier-side shipment id can read response.message or
  // the future shipmentChannelId field; for now Shipment.id is the
  // canonical handle the UI links to.
  return { ...response, shipmentId: shipment.id }
}
