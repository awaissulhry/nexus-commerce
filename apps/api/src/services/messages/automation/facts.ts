/**
 * Messages › Automatic — what `decide` must know about orders, read for many orders at once. READ ONLY.
 *
 * Most orders are not a rule's business: the planner first looks at the order and its products alone (`FactOrder`), and
 * asks `orderFacts` only for the few that matter.
 */
import type { Prisma } from '@prisma/client'
import { isMessageLanguage, languageOfPlace, type MessageLanguage } from '@nexus/shared/message-language'
import type { RuleKind } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { isAmazonFulfilledOrder, MCF_NOT_SHIPPING_STATUSES } from '../../fulfillment/amazon-fulfilled-order.js'
import { ASKED_KINDS, blockOf, changeOf, hiddenUntil, openHoldOf, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { isBusinessOrder } from '../../fulfillment/row-display.js'
import { shipToCountryOf, shipToOf } from '../../orders/ship-to.js'
import { isEmailSuppressed } from '../../reviews/email-suppression.service.js'
import { sizeKey, sizeOfVariant } from '../../reviews/review-fit.js'
import { routeOf, routeRefusal } from '../message-route.js'
import { colourOfVariant } from '../size-stock.js'
import { SUPPRESSION_CHANNEL } from '../thread-read.js'
import { marketOf, placeOf, sureClock } from '../thread-rules.js'
import { ebayBuyerOf, usableEmail } from '../thread-store.js'
import type { LineFacts, OrderFacts, RuleFacts } from './decide.js'

const PRODUCT = { id: true, sku: true, name: true, parentId: true, familyId: true, productType: true, categoryAttributes: true, variantAttributes: true, parent: { select: { id: true, name: true, familyId: true, productType: true } } } as const
export const ORDER_FACTS_SELECT = {
  id: true, channel: true, channelOrderId: true, marketplace: true, status: true, fulfillmentMethod: true, paidAt: true, purchaseDate: true, createdAt: true, deliveredAt: true, deliveredAtSource: true, ...WAIT_SELECT,
  customerName: true, customerEmail: true, customerId: true, fiscalKind: true, partitaIva: true, amazonMetadata: true, ebayMetadata: true, shippingAddress: true, shippingAddressOverride: true,
  channelConnection: { select: { grantedScopes: true, authStatus: true } },
  items: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], select: { id: true, sku: true, quantity: true, productId: true, ebayMetadata: true, product: { select: PRODUCT } } },
  shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' as const } }, select: { status: true, labelUrl: true, sendcloudParcelId: true, labelPrintedAt: true, labelAttemptId: true } },
  mcfShipments: { where: { status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } }, select: { id: true } },
  returns: { select: { id: true } },
  buyerThreads: { where: { kind: 'BUYER', deletedAt: null }, orderBy: [{ lastAt: 'desc' as const }, { id: 'desc' as const }], select: { id: true, lastInAt: true, state: true, topic: true, replyTo: true, externalThreadId: true, externalListingId: true, purgedAt: true, language: true } },
  // A rule's own messages do not count: only what a person wrote.
  buyerMessages: { where: { direction: 'OUT', runId: null, deletedAt: null }, take: 1, select: { id: true } },
} satisfies Prisma.OrderSelect
export type FactOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_FACTS_SELECT }>

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

export function linesOf(items: FactOrder['items']): LineFacts[] {
  return items.map((item) => ({
    itemId: item.id, sku: item.sku, quantity: item.quantity, productId: item.product?.id ?? null, lineId: item.product ? item.product.parentId ?? item.product.id : null, familyId: item.product?.familyId ?? item.product?.parent?.familyId ?? null, type: item.product?.productType ?? item.product?.parent?.productType ?? null,
    name: item.product?.parent?.name ?? item.product?.name ?? item.sku, size: item.product ? sizeOfVariant(item.product) : null, colour: item.product ? colourOfVariant(item.product) : null,
  }))
}

/** "s.n.c." means "there is no number" in Italy. In the United Kingdom and Ireland a house may have a name only. */
const NO_NUMBER = /(?<!\p{L})(?:s\.?\s?n\.?(?:\s?c\.?)?|senza numero|sin n[uú]mero|sans num[eé]ro|ohne nummer)(?!\p{L})/iu
export function addressGapOf(order: Pick<FactOrder, 'channel' | 'shippingAddress' | 'shippingAddressOverride' | 'customerName'>): OrderFacts['addressGap'] {
  // Amazon shows Nexus no street at all: an empty one there means nothing.
  if (order.channel === 'AMAZON' || order.channel === 'ETSY') return null
  const to = shipToOf(order)
  if (!to.line1) return null
  const street = `${to.line1} ${to.line2 ?? ''}`
  if (!/\d/.test(street) && !NO_NUMBER.test(street) && !['GB', 'UK', 'IE'].includes(to.countryCode ?? '')) return 'NUMBER'
  return to.phone ? null : 'PHONE'
}

export const languageOf = (order: Pick<FactOrder, 'marketplace' | 'shippingAddress' | 'shippingAddressOverride'>, thread?: { language: string | null } | null): MessageLanguage =>
  isMessageLanguage(thread?.language) ? thread!.language as MessageLanguage : languageOfPlace(marketOf(order.marketplace), shipToCountryOf(order))

/** eBay orders that go to Amazon by themselves a moment after they came in (ebay-auto-mcf.service.ts): Amazon ships them. */
async function goToAmazonAlone(orders: readonly FactOrder[]): Promise<Set<string>> {
  if (process.env.NEXUS_EBAY_AUTO_MCF !== '1' || process.env.AMAZON_MCF_LIVE !== '1') return new Set()
  const ebay = orders.filter((o) => o.channel === 'EBAY')
  const productIds = [...new Set(ebay.flatMap((o) => o.items.flatMap((i) => i.productId ?? [])))]
  if (!productIds.length) return new Set()
  const rows = await prisma.channelListing.findMany({ where: { productId: { in: productIds }, channel: 'EBAY', fulfillmentMethod: 'FBA' }, select: { productId: true } })
  const atAmazon = new Set(rows.map((r) => r.productId))
  return new Set(ebay.filter((o) => o.items.length > 0 && o.items.every((i) => i.productId && atAmazon.has(i.productId))).map((o) => o.id))
}

/** What each buyer bought and kept before: "<line id>:<size>". Amazon never says which orders belong to one person. */
async function boughtBefore(orders: readonly FactOrder[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  for (const order of orders) {
    const buyer = order.channel === 'EBAY' ? ebayBuyerOf(order) : null
    const same: Prisma.OrderWhereInput[] = order.channel === 'AMAZON' ? [] : [...(order.customerId ? [{ customerId: order.customerId }] : []), ...(buyer ? [{ channel: 'EBAY' as const, ebayMetadata: { path: ['buyer', 'username'], equals: buyer } }] : [])]
    const lineIds = linesOf(order.items).flatMap((l) => l.lineId ?? [])
    if (!same.length || !lineIds.length) continue
    const items = await prisma.orderItem.findMany({
      where: { product: { OR: [{ parentId: { in: lineIds } }, { id: { in: lineIds } }] }, order: { OR: same, id: { not: order.id }, deletedAt: null, status: { in: ['SHIPPED', 'DELIVERED'] }, returns: { none: {} } } },
      take: 50, select: { product: { select: PRODUCT } },
    })
    out.set(order.id, new Set(items.flatMap(({ product }) => { const size = product && sizeOfVariant(product); return product && size ? [`${product.parentId ?? product.id}:${sizeKey(size)}`] : [] })))
  }
  return out
}

/** Paid: the channel says so, or the order is on the way to be shipped. An open order nobody paid is not asked. */
export const paidAtOf = (order: Pick<FactOrder, 'status' | 'paidAt' | 'purchaseDate' | 'createdAt'>): Date | null =>
  order.paidAt ?? (['PENDING', 'AWAITING_PAYMENT', 'CANCELLED'].includes(order.status) ? null : order.purchaseDate ?? order.createdAt)
/** A day a carrier or the channel said; the guess for Amazon's own parcels is none. */
export const deliveredAtOf = (order: Pick<FactOrder, 'deliveredAt' | 'deliveredAtSource'>): Date | null => (order.deliveredAtSource === 'HEURISTIC_FBA_3D' ? null : order.deliveredAt)

/** What the order's own row says; enough to see whether a rule is about it at all. No query. */
export function baseFacts(order: FactOrder, now: Date): OrderFacts {
  const market = marketOf(order.marketplace)
  const thread = order.buyerThreads[0] ?? null
  const item = order.items.map((i) => (i.ebayMetadata as { legacyItemId?: unknown } | null)?.legacyItemId).find((id) => typeof id === 'string' && id) as string | undefined
  const way = {
    channel: order.channel as string, marketplace: order.marketplace, replyTo: thread?.replyTo ?? (order.channel === 'EBAY' ? ebayBuyerOf(order) : null), externalThreadId: thread?.externalThreadId ?? null, externalListingId: thread?.externalListingId ?? item ?? null,
    purgedAt: thread?.purgedAt ?? null, lastInAt: thread?.lastInAt ?? null, language: null,
  }
  const amazonShips = isAmazonFulfilledOrder(order, order.mcfShipments.length)
  const route = routeOf(way)
  const refusal = amazonShips ? null : routeRefusal(route, { thread: way, order: { ...order, activeMcf: order.mcfShipments.length }, source: null, connection: order.channelConnection, now })
  const hidden = hiddenUntil(order, now)
  // The hour at the buyer's home: where the parcel goes, never the market they bought on.
  const to = shipToOf(order), clock = sureClock(to)
  return {
    id: order.id, channel: order.channel, market, route, language: languageOf(order), timeZone: clock ?? placeOf(null, to.countryCode)?.timeZone ?? placeOf(market, null)?.timeZone ?? 'Europe/Rome', ...(clock ? {} : { clockUnsure: true }), status: order.status,
    paidAt: paidAtOf(order), importedAt: order.createdAt, shipByDate: order.shipByDate, deliveredAt: deliveredAtOf(order),
    amazonShips, left: ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED'].includes(order.status) || order.shipments.some((s) => LEFT.includes(s.status)),
    hasLabel: order.shipments.some((s) => s.labelUrl || s.sendcloudParcelId || s.labelPrintedAt || s.labelAttemptId || s.status === 'LABEL_PRINTED'),
    wrote: order.buyerThreads.some((t) => t.lastInAt) ? 'BUYER' : order.buyerMessages.length ? 'SHOP' : null,
    putAside: !!blockOf(order) || !!openHoldOf(order) || !!changeOf(order) || (!!hidden && !(ASKED_KINDS as readonly string[]).includes(order.shipSnoozeKind ?? '')) || order.shipments.some((s) => s.status === 'ON_HOLD'), cancelOpen: !!order.cancelOpen,
    optedOut: false, noWay: refusal && refusal.code !== 'OPTED_OUT' ? refusal.words : null,
    company: order.fiscalKind === 'B2B' || !!order.partitaIva?.trim() || isBusinessOrder(order.amazonMetadata),
    boughtBefore: new Set(), addressGap: addressGapOf(order),
    problemOpen: order.returns.length > 0 || order.buyerThreads.some((t) => t.state === 'TO_ANSWER' || t.topic === 'PROBLEM' || t.topic === 'RETURN'),
    lines: linesOf(order.items),
  }
}

/** Everything, for the few orders a rule is about: also the opt-out, what the buyer bought before, and Amazon's own fulfilment. */
export async function orderFacts(orders: readonly FactOrder[], rules: readonly Pick<RuleFacts, 'skipWhen'>[], now: Date): Promise<Map<string, OrderFacts>> {
  const [alone, before] = await Promise.all([goToAmazonAlone(orders), rules.some((r) => r.skipWhen.includes('SIZE_BEFORE')) ? boughtBefore(orders) : new Map<string, Set<string>>()])
  const out = new Map<string, OrderFacts>()
  for (const order of orders) {
    const base = baseFacts(order, now)
    const email = base.route === 'EMAIL' ? usableEmail(order.buyerThreads[0]?.replyTo) ?? usableEmail(order.customerEmail) : null
    out.set(order.id, { ...base, amazonShips: base.amazonShips || alone.has(order.id), optedOut: email ? (await isEmailSuppressed(email, SUPPRESSION_CHANNEL)).suppressed : false, boughtBefore: before.get(order.id) ?? base.boughtBefore })
  }
  return out
}

export const LOOK_BACK_DAYS = 7
const DAY = 86_400_000
/** The orders a kind of message may be about now: open ones, or for "after delivery" the ones that just arrived. */
export function candidateWhere(kind: RuleKind, now: Date, delayMinutes = 0): Prisma.OrderWhereInput {
  if (kind === 'AFTER_DELIVERY') return { deletedAt: null, deliveredAt: { gte: new Date(now.getTime() - delayMinutes * 60_000 - 3 * DAY), lte: now }, OR: [{ deliveredAtSource: null }, { deliveredAtSource: { not: 'HEURISTIC_FBA_3D' } }] }
  return { deletedAt: null, createdAt: { gte: new Date(now.getTime() - LOOK_BACK_DAYS * DAY) }, status: { in: ['PENDING', 'PROCESSING'] } }
}
