/**
 * The buyer's parcel page (`GET /public/track/:trackingNumber`): one read, no sign-in.
 *
 * Whoever types a number sees the way of the parcel: towns, days and times, and the business it is from. The goods (name, size,
 * photo) are only for the link of our own mail (`k`, parcel-link.ts). Never a name, a street, an order number or a price.
 */
import { trackingCarrierByKey, resolveTrackingCarrierKey, trackingUrlFor } from '@nexus/shared/tracking-carriers'
import prisma from '../../db.js'
import { inEveryBusiness, withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { logger } from '../../utils/logger.js'
import { buyerContact } from '../business-identity.service.js'
import { placeOf, marketOf } from '../messages/thread-rules.js'
import { shipToOf } from '../orders/ship-to.js'
import { buyerLanguageOf, type BuyerLanguage } from './buyer-language.js'
import { goodsOf, type PageGoods } from './page-goods.js'
import { parcelIsProven } from './parcel-link.js'
import { carrierDayOf, parcelWay, type ParcelWay } from './parcel-view.js'

export interface ParcelPage extends ParcelWay {
  language: BuyerLanguage
  timeZone: string
  carrier: { name: string | null; url: string | null }
  places: { from: string | null; to: string | null }
  /** Null: this link does not prove that our mail made it, so the page says nothing about goods. */
  goods: PageGoods[] | null
}

const SCAN_LIMIT = 30
// Typed by hand on a phone, the letters of a number are often small.
const typed = (trackingNumber: string) => ({ in: [...new Set([trackingNumber, trackingNumber.toUpperCase()])] })

/**
 * The parcel of a number that names no business: typed by hand, or from a mail of the first business. It is shown from the business
 * that sent it. Do two businesses have the same number, only the proof of a link says whose it is; without one nobody sees it.
 */
export async function readParcelAnywhere(trackingNumber: string, proof: unknown, now = new Date()) {
  const asked = await inEveryBusiness(async () => {
    const has = await prisma.shipment.findFirst({ where: { trackingNumber: typed(trackingNumber) }, select: { id: true } })
    return { has: !!has, proven: !!has && parcelIsProven(trackingNumber, proof) }
  })
  const having = asked.filter((one) => one.found.has), proven = having.filter((one) => one.found.proven)
  const owner = having.length === 1 ? having[0] : proven.length === 1 ? proven[0] : null
  if (!owner) {
    if (having.length) logger.warn('[public/track] one number, parcels in several businesses: shown to nobody', { businesses: having.length })
    return null
  }
  return withIngressWorkspace(owner.workspaceId, () => readParcel(trackingNumber, proof, now))
}

export async function readParcel(trackingNumber: string, proof: unknown, now = new Date()) {
  const shipment = await prisma.shipment.findFirst({
    where: { trackingNumber: typed(trackingNumber) },
    select: {
      id: true, status: true, carrierCode: true, trackingCarrier: true, trackingNumber: true, trackingUrl: true, packedAt: true, labelPrintedAt: true, shippedAt: true, deliveredAt: true,
      warehouse: { select: { city: true } },
      items: { select: { productId: true, sku: true, quantity: true } },
      order: { select: { marketplace: true, purchaseDate: true, createdAt: true, latestDeliveryDate: true, shippingAddress: true, shippingAddressOverride: true, items: { select: { productId: true, sku: true, quantity: true } } } },
      trackingEvents: { orderBy: { occurredAt: 'desc' }, take: SCAN_LIMIT, select: { id: true, occurredAt: true, code: true, description: true, location: true, carrierRawPayload: true } },
    },
  })
  if (!shipment) return null
  const { order } = shipment
  const shipTo = order ? shipToOf(order) : null
  const language = buyerLanguageOf(order ?? {})
  const timeZone = placeOf(shipTo?.countryCode ?? null, null)?.timeZone ?? placeOf(marketOf(order?.marketplace), null)?.timeZone ?? 'Europe/Rome'
  const events = shipment.trackingEvents ?? []
  const way = parcelWay({
    status: shipment.status, orderedAt: order ? order.purchaseDate ?? order.createdAt : null, packedAt: shipment.packedAt ?? shipment.labelPrintedAt ?? null, shippedAt: shipment.shippedAt, deliveredAt: shipment.deliveredAt,
    promisedAt: order?.latestDeliveryDate ?? null, timeZone,
    scans: events.map((event) => ({ code: event.code, occurredAt: event.occurredAt, location: event.location, expectedDay: carrierDayOf(event.carrierRawPayload) })),
  }, now)
  const proven = parcelIsProven(trackingNumber, proof)
  const key = resolveTrackingCarrierKey(shipment.trackingCarrier)
  const known = trackingCarrierByKey(key)
  const page: ParcelPage = {
    ...way, language, timeZone,
    // "BRT (Bartolini)" is one name too many for a button.
    carrier: { name: known?.label.replace(/ \(.*\)$/, '') ?? shipment.trackingCarrier ?? null, url: shipment.trackingUrl ?? trackingUrlFor(shipment.trackingCarrier, trackingNumber) },
    places: { from: shipment.warehouse?.city ?? null, to: shipTo?.city ?? null },
    goods: proven ? await goodsOf(shipment.items?.length ? shipment.items : order?.items ?? [], language) : null,
  }
  return {
    proven,
    body: {
      trackingNumber: shipment.trackingNumber, page,
      // The business the parcel is from; null when it has not said who it is. The page never names a fixed one.
      seller: await buyerContact(),
      // What the page before 24 December 2026 reads: it can still be open on a phone, or stand on a web server that is updated later.
      carrier: shipment.carrierCode, carrierTrackingUrl: shipment.trackingUrl, status: shipment.status, shippedAt: shipment.shippedAt, deliveredAt: shipment.deliveredAt,
      estimatedDelivery: order?.latestDeliveryDate ?? null, destinationCity: shipTo?.city ?? null,
      events: events.map(({ carrierRawPayload: _raw, ...event }) => event),
    },
  }
}
