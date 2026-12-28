/**
 * The facts of some orders, for the one set of rules that says why an order waits and what state it is in (@nexus/shared/
 * order-needs). Needs you, All orders, the order window and Today all read here, so they cannot tell two stories.
 *
 * One set of reads for any number of orders, never one per row:
 *   the orders with their parcels, chats, open cancel, returns and buyer; the stock of the whole Ship queue exactly as Outbound
 *   shares it out (ship-readiness.ts); for what is short: Amazon's stock and what is on the way (atp.service.ts); the photos.
 *
 * A part that cannot be read is named in `notRead` and its fact is null: a page then says "Not read", never "0". READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import { clockWords } from '@nexus/shared/message-clock'
import type { ClockKind } from '@nexus/shared/messages'
import { EU_CUSTOMS_UNION, parcelStep } from '@nexus/shared/outbound-order-window'
import type { NeedFacts, ShortFact } from '@nexus/shared/order-needs'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { resolveAtp } from '../atp.service.js'
import { blockedBy } from '../customers/buyer-decision.js'
import { TAX_SELECT, taxMissing } from '../customers/tax-data.js'
import { isAmazonFulfilledOrder, MCF_DONE_STATUSES, MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { blockOf, cancelOf, changeOf, hasPrintedLabel, hiddenUntil, noTimeToHold, openHoldOf, WAIT_SELECT, waitOf } from '../fulfillment/order-wait.js'
import { planPartShipment, WAITING_FOR_STOCK } from '../fulfillment/part-shipment.service.js'
import { isBusinessOrder } from '../fulfillment/row-display.js'
import { loadShipReadiness, type ShipReadiness } from '../fulfillment/ship-readiness.js'
import { pendingOrdersWhere } from '../fulfillment/shipment-read.service.js'
import { holdsUnrecordedLabel } from '../fulfillment/shipment.service.js'
import { voidUnconfirmedIds } from '../fulfillment/void-unconfirmed.js'
import { addressGapOf } from '../messages/automation/facts.js'
import { readSettings } from '../messages/settings-store.js'
import { storedSize } from '../messages/size-card.js'
import { colourOfVariant } from '../messages/size-stock.js'
import { marketOf, shownName } from '../messages/thread-rules.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { openPayments } from './unpaid.js'
import { cancelledButShipped } from '../order-cancellation/cancelled-but-shipped.js'
import { comingOf } from '../numbers/sizes.js'
import { channelLabel } from '../pim/matrix-cells.js'
import { sizeKey, sizeOfVariant } from '../reviews/review-fit.js'
import { shipToCountryOf, shipToOf } from './ship-to.js'
import { isAddressMoved } from './address-moved.js'

const PRODUCT = { id: true, sku: true, name: true, parentId: true, hsCode: true, categoryAttributes: true, variantAttributes: true, parent: { select: { name: true, hsCode: true } } } as const
export const FACT_SELECT = {
  id: true, channel: true, marketplace: true, channelOrderId: true, status: true, totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true, paidAt: true, deliveredAt: true, shippedAt: true, cancelledAt: true, isPrime: true,
  fulfillmentMethod: true, customerId: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true, amazonMetadata: true, ebayMetadata: true, ...TAX_SELECT, ...WAIT_SELECT, shipSnoozedBy: true, shipSnoozeRunId: true, replacesReturnId: true,
  items: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], select: { id: true, sku: true, orderedSku: true, quantity: true, price: true, productId: true, amazonMetadata: true, product: { select: PRODUCT } } },
  shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' as const } }, orderBy: { createdAt: 'asc' as const }, select: { id: true, status: true, labelUrl: true, labelPrintedAt: true, sendcloudParcelId: true, labelAttemptId: true, heldReason: true, trackingNumber: true, trackingUrl: true, carrierCode: true, carrierShipmentId: true } },
  mcfShipments: { where: { status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } }, select: { id: true, status: true } },
  channelCancels: { where: { openOrderId: { not: null } }, take: 1, select: { askedAt: true } },
  riskScore: { select: { flag: true, reasons: true } }, fiscalInvoice: { select: { invoiceNumber: true } },
  customer: { select: { id: true, manualReviewState: true, totalOrders: true, ...TAX_SELECT, joinedInto: { select: { id: true, manualReviewState: true, totalOrders: true } } } },
  buyerThreads: { where: { kind: 'BUYER', deletedAt: null }, orderBy: { lastAt: 'desc' as const }, select: { id: true, channel: true, state: true, topic: true, hasFailed: true, snoozedUntil: true, answerBy: true, clockKind: true, sizeAnswer: true, buyerName: true, lastAt: true } },
  tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
} satisfies Prisma.OrderSelect
export type FactOrderRow = Prisma.OrderGetPayload<{ select: typeof FACT_SELECT }>

/**
 * eBay calls an order finished the moment its parcel left, and ebay-order-writer.ts keeps that as DELIVERED (messages and reviews
 * read it there, so it stays). A page says "Delivered" only when somebody saw it: a day, a scan, or a person; until then "Shipped".
 */
export const statusSeen = (order: { channel: string; status: FactOrderRow['status']; deliveredAt: Date | null; shipments: ReadonlyArray<{ status: string }> }): FactOrderRow['status'] =>
  (order.channel === 'EBAY' && order.status === 'DELIVERED' && !order.deliveredAt && !order.shipments.some((s) => s.status === 'DELIVERED') ? 'SHIPPED' : order.status)

const LEFT_PARCEL = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']
const LEFT_ORDER = ['SHIPPED', 'DELIVERED', 'RETURNED', 'REFUNDED']
const CLOSED_ORDER = ['CANCELLED', 'REFUNDED', 'RETURNED', 'AWAITING_PAYMENT']

/** Where an order comes from, as the lists say it: "Amazon"; one a person wrote in Nexus is our own. */
export const channelWords = (channel: string): string => (channel === 'MANUAL' ? 'Own order' : channelLabel(channel))

export interface OrderFact { order: FactOrderRow; facts: NeedFacts }
export interface FactsAnswer { facts: Map<string, OrderFact>; /** Ids of the Ship queue whose goods are here and that can leave as they are; null = the stock could not be read. */ readyIds: string[] | null; /** Their goods are here too, but a person decides something first. */ askIds: string[]; notRead: string[]; timeZone: string }
export interface FactsOptions { now?: Date; /** This person may read the chats; without it a message is no reason. */ chats?: boolean }

/** A part of the page: its problem is logged and named, never thrown. */
async function part<T>(name: string, notRead: string[], work: () => Promise<T>): Promise<T | null> {
  try { return await work() } catch (error) {
    logger.error(`orders: ${name} could not be read`, { error: error instanceof Error ? error.message : String(error) })
    notRead.push(name)
    return null
  }
}

/** "Marco F.", "moto_gino"; null when the channel names nobody. */
export function shortBuyer(name: string | null | undefined): string | null {
  const words = shownName(name)?.split(/\s+/) ?? []
  return words.length > 1 ? `${words[0]} ${words.at(-1)![0].toUpperCase()}.` : words[0] ?? null
}
/**
 * The buyer's cancel wish at Amazon stands on the line, as `getOrderItems` sent it (`BuyerRequestedCancel`). Every reading of the order writes
 * the line again, so a wish that is gone at Amazon is gone here. Amazon gives the order a new `LastUpdateDate` for a wish, so the next poll reads it.
 */
const amazonWish = (item: { amazonMetadata: unknown }) => {
  const asked = (item.amazonMetadata as { BuyerRequestedCancel?: { IsBuyerRequestedCancel?: unknown; BuyerCancelReason?: unknown } } | null)?.BuyerRequestedCancel
  return asked && /^true$/i.test(String(asked.IsBuyerRequestedCancel ?? '')) ? { reason: typeof asked.BuyerCancelReason === 'string' ? asked.BuyerCancelReason.trim().slice(0, 120) || null : null } : null
}
const asksAtAmazon = (item: { amazonMetadata: unknown }) => !!amazonWish(item)
const buyerCancels = (order: FactOrderRow) => order.items.some(asksAtAmazon) || (order.ebayMetadata as { buyerCancels?: unknown } | null)?.buyerCancels === true
export const amazonShipsOrder = (order: Pick<FactOrderRow, 'channel' | 'fulfillmentMethod' | 'mcfShipments'>) => isAmazonFulfilledOrder({ channel: order.channel, fulfillmentMethod: order.fulfillmentMethod }, order.mcfShipments.length)
export const hasLeftOrder = (order: Pick<FactOrderRow, 'status' | 'shipments'>) => LEFT_ORDER.includes(order.status) || (order.shipments.length > 0 && order.shipments.every((s) => LEFT_PARCEL.includes(s.status)))

/** Free pieces in our own warehouses of the sizes the buyers want instead: `${order's product}|${size}` → pieces. */
async function wantedStock(wanted: ReadonlyArray<{ product: FactOrderRow['items'][number]['product']; size: string }>): Promise<Map<string, number>> {
  const parents = [...new Set(wanted.flatMap((w) => w.product?.parentId ?? []))]
  if (!parents.length) return new Map()
  const family = await prisma.product.findMany({ where: { parentId: { in: parents }, deletedAt: null }, select: { id: true, parentId: true, categoryAttributes: true, variantAttributes: true } })
  const levels = await prisma.stockLevel.groupBy({ by: ['productId'], where: { productId: { in: family.map((p) => p.id) }, location: { type: 'WAREHOUSE', isActive: true } }, _sum: { available: true } })
  const free = new Map(levels.map((l) => [l.productId, l._sum.available ?? 0]))
  return new Map(wanted.flatMap(({ product, size }) => {
    const other = product && family.find((p) => p.parentId === product.parentId && colourOfVariant(p) === colourOfVariant(product) && sizeKey(sizeOfVariant(p) ?? '') === sizeKey(size))
    return other ? [[`${product.id}|${sizeKey(size)}`, Math.max(0, free.get(other.id) ?? 0)] as const] : []
  }))
}

/** The facts of these orders. `where` picks them; the order of the rows is the caller's own. */
export async function readFacts(where: Prisma.OrderWhereInput, options: FactsOptions = {}): Promise<FactsAnswer> {
  const now = options.now ?? new Date()
  const notRead: string[] = []
  const [orders, place, payments] = await Promise.all([prisma.order.findMany({ where, select: FACT_SELECT, take: 5_000 }), businessPlace(), openPayments()])
  const open = orders.filter((o) => !CLOSED_ORDER.includes(o.status) && !hasLeftOrder(o) && !amazonShipsOrder(o))
  const [stock, unsure, settings] = await Promise.all([
    open.length ? part('stock', notRead, () => loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, now)) : { readiness: new Map<string, ShipReadiness>(), readyIds: [], shortIds: [] },
    part('labels', notRead, () => voidUnconfirmedIds(prisma, open.flatMap((o) => o.shipments))), options.chats === false ? null : part('messages', notRead, readSettings),
  ])
  const shortIds = open.flatMap((o) => stock?.readiness.get(o.id)?.shortLines.flatMap((line) => line.productId ?? []) ?? [])
  const mcfIds = open.filter((o) => o.channel !== 'AMAZON' && stock?.readiness.get(o.id)?.stockState === 'SHORT').flatMap((o) => o.items.flatMap((i) => i.productId ?? []))
  const products = new Map(open.flatMap((o) => o.items).flatMap((i) => (i.product ? [[i.product.id, i.product] as const] : [])))
  const need = [...new Set([...shortIds, ...mcfIds])].flatMap((id) => products.get(id) ?? [])
  const wanted = options.chats === false ? [] : open.flatMap((o) => { const want = wantOf(o, now); return want?.size && sized(o).length === 1 ? [{ product: sized(o)[0].product, size: want.size }] : [] })
  const runIds = open.flatMap((o) => o.shipSnoozeRunId ?? [])
  const [atp, other, asked] = await Promise.all([
    need.length ? part('what is on the way', notRead, () => resolveAtp({ products: need.map((p) => ({ id: p.id, sku: p.sku })) })) : null,
    wanted.length ? part('the other sizes', notRead, () => wantedStock(wanted)) : null,
    // When we asked the buyer: the question the wait belongs to.
    runIds.length ? prisma.buyerMessage.findMany({ where: { runId: { in: runIds }, status: 'SENT' }, orderBy: { sentAt: 'asc' }, select: { runId: true, sentAt: true } }) : [],
  ])
  const atAmazon = (id: string | null) => {
    const rows = id ? (atp?.get(id)?.byLocation ?? []).filter((l) => l.locationType === 'AMAZON_FBA') : []
    return rows.length ? Math.max(0, rows.reduce((n, l) => n + l.available, 0)) : null
  }
  const today = dayOf(now, place.timeZone)
  const rejected = [...new Set(orders.flatMap((o) => { const buyer = o.customer?.joinedInto ?? o.customer; return buyer?.manualReviewState === 'REJECTED' ? [buyer.id] : [] }))]
  const blocks = rejected.length ? await blockedBy(rejected) : new Map<string, { words: string }>()

  const wentAnyway = await cancelledButShipped(orders)

  const facts = new Map<string, OrderFact>(), ask = new Set<string>()
  for (const order of orders) {
    const buyer = order.customer?.joinedInto ?? order.customer
    const left = hasLeftOrder(order)
    const wait = waitOf(order, now)
    const block = blockOf(order)
    const cancel = cancelOf(order)
    const hidden = hiddenUntil(order, now)
    const country = shipToCountryOf(order)
    const payment = left ? null : payments.get(order.id) ?? null
    // Nobody looks for goods that nobody paid: what is missing is said when the money is here.
    const ready = payment === 'NOT_PAID' ? null : stock?.readiness.get(order.id) ?? null
    const parcel = order.shipments.find((s) => s.status === 'ON_HOLD') ?? null
    const labelled = order.shipments.some((s) => hasPrintedLabel(s) && !LEFT_PARCEL.includes(s.status))
    const lines = sized(order)
    const families = new Map<string, Set<string>>()
    for (const { product, size } of lines) { const key = `${product.parentId ?? product.id}|${colourOfVariant(product) ?? ''}`; families.set(key, (families.get(key) ?? new Set()).add(sizeKey(size))) }
    const threads = options.chats === false || settings === null ? [] : order.buyerThreads
    const awake = threads.filter((t) => t.state === 'TO_ANSWER' && (!t.snoozedUntil || t.snoozedUntil <= now))
    const thread = threads.find((t) => t.hasFailed) ?? [...awake].sort((a, b) => (a.answerBy?.getTime() ?? Infinity) - (b.answerBy?.getTime() ?? Infinity))[0] ?? null
    const want = wantOf(order, now)
    const company = order.fiscalKind === 'B2B' || !!order.partitaIva?.trim() || isBusinessOrder(order.amazonMetadata)
    const tax = { partitaIva: order.partitaIva ?? order.customer?.partitaIva, codiceDestinatario: order.codiceDestinatario ?? order.customer?.codiceDestinatario, pecEmail: order.pecEmail ?? order.customer?.pecEmail }
    const to = shipToOf(order)
    const gap = !country ? 'COUNTRY' as const : ['AMAZON', 'ETSY'].includes(order.channel) ? null : !to.line1 ? 'STREET' as const : addressGapOf(order) === 'NUMBER' ? 'NUMBER' as const : null
    const noCode = country && !EU_CUSTOMS_UNION.has(country) && !labelled ? order.items.find((i) => !i.product?.hsCode && !i.product?.parent?.hsCode) : undefined
    const short = ready?.shortLines.map((line): ShortFact => {
      const product = line.productId ? products.get(line.productId) : undefined
      const coming = line.productId ? comingOf(atp?.get(line.productId), today) : null
      return {
        name: product?.parent?.name ?? product?.name ?? line.sku, size: product ? sizeOfVariant(product) : null, sku: line.sku, productId: line.productId, need: line.need, have: line.have, reason: line.reason, amazon: atAmazon(line.productId),
        coming: coming && { pieces: coming.pieces, day: coming.day, lateDays: coming.lateDays, number: coming.order?.number ?? null },
      }
    }) ?? []
    const plan = short.length ? planPartShipment(order.items, ready!.shortLines) : null
    const risk = riskOf(order)
    const voidOpen = order.shipments.some((s) => unsure?.has(s.id))
    if (askWordsOf(order, voidOpen, now)) ask.add(order.id)
    facts.set(order.id, {
      order,
      facts: {
        channel: order.channel, channelName: channelWords(order.channel), buyer: shortBuyer(order.customerName) ?? shortBuyer(thread?.buyerName) ?? 'The buyer', ships: amazonShipsOrder(order) ? 'AMAZON' : 'US', status: statusSeen(order), payment, shipBy: order.shipByDate, left, closed: CLOSED_ORDER.includes(order.status),
        change: changeOf(order) && { state: changeOf(order)!.state },
        cancelledButShipped: wentAnyway.has(order.id),
        amazonStillShips: ['CANCELLED', 'REFUNDED'].includes(order.status) ? order.mcfShipments.find((m) => !(MCF_DONE_STATUSES as readonly string[]).includes(m.status))?.id ?? null : null,
        cancel: cancel && { state: cancel.state, since: order.channelCancels[0]?.askedAt ?? null },
        wait: wait && { kind: wait.kind, until: wait.until, reason: wait.reason, since: (order.shipSnoozeRunId && asked.find((m) => m.runId === order.shipSnoozeRunId)?.sentAt) || null },
        block: block && { words: block.reason }, oldMark: !block && !!buyer && buyer.manualReviewState === 'REJECTED' && !blocks.has(buyer.id),
        putAsideUntil: wait ? null : hidden,
        hold: parcel && { reason: parcel.heldReason, kind: parcel.heldReason === WAITING_FOR_STOCK ? 'STOCK' : holdsUnrecordedLabel(parcel.heldReason) ? 'LABEL' : 'PERSON' },
        openHold: openHoldOf(order), holdHeld: noTimeToHold(order, now),
        voidOpen, hasLabel: labelled, byHand: left ? null : byHandOf(order.shipments), addressMoved: order.shipments.some(isAddressMoved),
        stock: ready && { short, part: !!plan && plan.now.length > 0 && plan.rest.length > 0, mcf: order.channel !== 'AMAZON' && short.length > 0 && !order.shipments.length && order.items.every((i) => (atAmazon(i.productId) ?? 0) >= i.quantity) },
        sizes: { ordered: [...new Set(lines.map((l) => l.size))], two: [...families.values()].some((sizes) => sizes.size > 1) },
        chat: thread && {
          failed: thread.hasFailed, toAnswer: awake.length > 0, topic: thread.topic, copyOnly: thread.channel === 'ETSY',
          wants: want && { size: want.size, here: want.size && lines.length === 1 ? other?.get(`${lines[0].product.id}|${sizeKey(want.size)}`) ?? null : null },
          clock: thread.answerBy && awake.length > 0 ? (({ answerBy, tone, words }) => ({ by: answerBy, tone, words }))(clockWords({ answerBy: thread.answerBy, kind: (thread.clockKind ?? 'GOAL') as ClockKind }, now, settings?.redBeforeHours)) : null,
        },
        ...(options.chats === false && !left ? { wish: wishWords(order, now) } : {}),
        buyerCancels: !left && buyerCancels(order), cancelReason: options.chats === false ? null : order.items.map(amazonWish).find((wish) => wish?.reason)?.reason ?? null,
        risk,
        // The parcel of a swap has no invoice (invoice-refusal.ts), so nobody is asked for the tax code of its company.
        taxMissing: !order.replacesReturnId && place.country === 'IT' && (country ?? marketOf(order.marketplace)) === 'IT' && !order.fiscalInvoice && taxMissing(tax, company).length > 0,
        address: gap && { gap, place: [to.line1, to.city].filter(Boolean).join(', ') },
        customs: noCode ? { sku: noCode.sku, country: country!, productId: noCode.product?.parentId ?? noCode.productId } : null,
      },
    })
  }
  const here = stock?.readyIds ?? null
  return { facts, readyIds: here && here.filter((id) => !ask.has(id)), askIds: (here ?? []).filter((id) => ask.has(id)), notRead, timeZone: place.timeZone }
}

/** A parcel with a carrier we pay ourselves: what the order's window says next (parcelStep). */
function byHandOf(parcels: FactOrderRow['shipments']): NeedFacts['byHand'] {
  const step = parcelStep(parcels)
  return step?.kind === 'enter_tracking' ? 'TRACKING' : step?.kind === 'mark_shipped' ? 'SHIP' : null
}
/** A buyer whom nobody has looked at yet, and somebody should. */
function riskOf(order: FactOrderRow): { why: string[] } | null {
  const buyer = order.customer?.joinedInto ?? order.customer
  return buyer && (buyer.manualReviewState === 'PENDING' || (order.riskScore?.flag === 'HIGH' && buyer.manualReviewState === null)) ? { why: order.riskScore?.reasons ?? [] } : null
}
/**
 * Why a person must look at this order before its parcel leaves; null = nothing. What a button for many never takes along without a word: the
 * buyer wants another size or no parcel at all, the buyer must be looked at, or the old label may still be paid. The formal waits (a hold, a
 * blocked buyer, no money) are order-wait.ts. The same for everybody, also for a person who may not see the chats.
 */
function askWordsOf(order: FactOrderRow, voidOpen: boolean, now: Date): string | null {
  if (hasLeftOrder(order)) return null
  if (cancelOf(order)) return 'A cancel of this order is still open'
  if (buyerCancels(order)) return `The buyer pressed Cancel on ${channelWords(order.channel)}`
  if (changeOf(order)) return 'Another size was asked for at the shop, and it is not clear yet'
  const wish = wishWords(order, now)
  if (wish) return wish
  if (riskOf(order) && !blockOf(order)) return 'Check this buyer before you ship'
  return voidOpen ? 'Not sure the old label was cancelled' : null
}
/** The same for a button that works on many orders: order id → why it waits for a person. An order that can go is not in it. */
export async function askFirst(orderIds: readonly string[], now = new Date()): Promise<Map<string, string>> {
  const orders = await prisma.order.findMany({ where: { id: { in: [...new Set(orderIds)] } }, select: FACT_SELECT })
  const unsure = await voidUnconfirmedIds(prisma, orders.flatMap((o) => o.shipments))
  return new Map(orders.flatMap((order) => { const words = askWordsOf(order, order.shipments.some((s) => unsure.has(s.id)), now); return words ? [[order.id, words] as const] : [] }))
}

/** The lines that have a size. */
const sized = (order: FactOrderRow) => order.items.flatMap((item) => { const size = item.product && sizeOfVariant(item.product); return size && item.product ? [{ product: item.product, size }] : [] })
/** The same wish in words that everybody may read. */
function wishWords(order: FactOrderRow, now: Date): string | null {
  const want = wantOf(order, now, true), lines = sized(order)
  return want && (want.size ? `The buyer wants size ${want.size}${lines.length === 1 ? `, not ${lines[0].size}` : ''}` : 'The buyer wants another size')
}
/** The other size a buyer asks for in a chat nobody answered yet. `asleepToo`: also when somebody put the chat aside for some hours: the parcel would leave meanwhile. */
function wantOf(order: FactOrderRow, now: Date, asleepToo = false): { size: string | null } | null {
  for (const thread of order.buyerThreads) {
    const answer = thread.state === 'TO_ANSWER' && (asleepToo || !thread.snoozedUntil || thread.snoozedUntil <= now) ? storedSize(thread.sizeAnswer) : null
    if (answer?.kind !== 'OTHER') continue
    // The size they want is sent already (orders/change-size/): only the answer is missing.
    const lines = sized(order)
    if (answer.size && lines.length === 1 && sizeKey(lines[0].size) === sizeKey(answer.size)) continue
    return { size: answer.size ?? null }
  }
  return null
}
