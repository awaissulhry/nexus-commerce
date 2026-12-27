/**
 * Messages — the order beside a chat: its lines, its clock, who ships it, why the parcel waits, what each button may do (a
 * grey one says why), all sizes with their stock, the buyer's earlier orders and chats, and the team's notes. READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import { channelName, type ActionState, type EarlierView, type OrderPanelView, type OrderView, type Tone } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { isAmazonFulfilledOrder, MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { blockOf, BLOCKED_WAY_OUT, cancelOf, changeOf, hiddenUntil, openAtChannel, SHIP_BY_MARGIN_HOURS, WAIT_SELECT, waitOf } from '../fulfillment/order-wait.js'
import { WAITING_FOR_STOCK } from '../fulfillment/part-shipment.service.js'
import { holdsUnrecordedLabel } from '../fulfillment/shipment.service.js'
import { readNumberForBuyer } from '../orders/number-for-buyer.js'
import { userNames } from '../pim/publication-history/users.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { colourOfVariant, sizeStock } from './size-stock.js'
import { ebayBuyerOf, orderCandidates } from './thread-store.js'
import { marketOf } from './thread-rules.js'
import { REAL_RETURN } from '../returns/rest-of-refund.js'

export const PANEL_ORDER_SELECT = {
  id: true, channel: true, marketplace: true, channelOrderId: true, status: true, totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true, shippedAt: true, deliveredAt: true, deliveredAtSource: true, cancelledAt: true,
  fulfillmentMethod: true, customerId: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true, ebayMetadata: true,
  ...WAIT_SELECT,
  items: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], select: { id: true, sku: true, quantity: true, productId: true, product: { select: { id: true, name: true, parentId: true, categoryAttributes: true, variantAttributes: true, parent: { select: { name: true } } } } } },
  shipments: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' as const }, select: { status: true, trackingNumber: true, trackingUrl: true, trackingCarrier: true, carrierCode: true, labelPrintedAt: true, labelUrl: true, heldReason: true, shippedAt: true } },
  mcfShipments: { where: { status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } }, select: { id: true } },
  returns: { select: { status: true, refundStatus: true, refundCents: true, currencyCode: true, refundedAt: true } },
} satisfies Prisma.OrderSelect
export type PanelOrder = Prisma.OrderGetPayload<{ select: typeof PANEL_ORDER_SELECT }>

const STATUS: Record<string, { words: string; tone: Tone }> = {
  PENDING: { words: 'To ship', tone: 'neutral' }, PROCESSING: { words: 'To ship', tone: 'neutral' }, ON_HOLD: { words: 'On hold', tone: 'warning' }, AWAITING_PAYMENT: { words: 'Not paid yet', tone: 'warning' },
  PARTIALLY_SHIPPED: { words: 'Part has left', tone: 'info' }, SHIPPED: { words: 'Has left', tone: 'info' }, DELIVERED: { words: 'Delivered', tone: 'success' }, CANCELLED: { words: 'Cancelled', tone: 'neutral' },
  REFUNDED: { words: 'Paid back', tone: 'neutral' }, RETURNED: { words: 'Sent back', tone: 'neutral' },
}
export const orderStatusWords = (status: string) => STATUS[status] ?? { words: status.toLowerCase().replace(/_/g, ' '), tone: 'neutral' as Tone }
const LEFT = ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'REFUNDED']
const LEFT_PARCEL = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

export const amazonShips = (order: Pick<PanelOrder, 'channel' | 'fulfillmentMethod' | 'mcfShipments'>): boolean => isAmazonFulfilledOrder({ channel: order.channel, fulfillmentMethod: order.fulfillmentMethod }, order.mcfShipments.length)
export const hasLeft = (order: Pick<PanelOrder, 'status' | 'shipments'>): boolean => LEFT.includes(order.status) || order.shipments.some((s) => LEFT_PARCEL.includes(s.status))

const HOUR = 3_600_000
/** What each button of the order may do now. Fulfillment's own routes refuse again; these are the words before the press. */
export function actionsOf(order: PanelOrder, now: Date): OrderView['actions'] {
  const free: ActionState = { held: null }
  const held = (words: string): ActionState => ({ held: words })
  const amazon = amazonShips(order)
  const left = hasLeft(order)
  const live = order.shipments.filter((s) => s.status !== 'CANCELLED')
  const onHold = live.filter((s) => s.status === 'ON_HOLD')
  // Released from a chat are a wait and a person's hold, never these two (releaseForBuyer leaves them alone).
  const forStock = onHold.some((s) => s.heldReason === WAITING_FOR_STOCK)
  const badLabel = onHold.some((s) => holdsUnrecordedLabel(s.heldReason))
  const wait = !!waitOf(order, now)
  const canRelease = wait || onHold.some((s) => s.heldReason !== WAITING_FOR_STOCK && !holdsUnrecordedLabel(s.heldReason))
  const waits = wait || onHold.length > 0
  // A cancel, or a change of the size, is open at the channel: only its answer ends that, no button here.
  const open = cancelOf(order)
  const change = changeOf(order)
  const asked = open ? held(`${open.reason}.${open.state === 'NOT_SURE' ? ' Look on the channel, then say in the order what you saw.' : ''}`) : change && held(`${change.reason}.${change.state === 'NOT_SURE' ? ' Press “Look again” in the order.' : ''}`)
  // Only "Ship anyway" in the order ends a block: a "Release" beside a chat must not ship to a blocked buyer by habit.
  const block = blockOf(order)
  const blocked = block && held(`${block.reason}. ${BLOCKED_WAY_OUT}`)
  const noTime = !order.shipByDate ? held('This order has no ship-by time, so Nexus does not know when the wait must end.')
    // "Within 2 hours" stood on an order that was three days late, and nobody read there how to stop its parcel.
    : order.shipByDate < now ? held('It is late already, so no wait can be set. To stop it, hold its parcel in Outbound › Shipments.')
    : order.shipByDate.getTime() - now.getTime() <= SHIP_BY_MARGIN_HOURS * HOUR ? held('It must ship within 2 hours: there is no time left to wait.') : null
  const closed = order.status === 'CANCELLED' ? held('This order is cancelled.') : left ? held('The parcel has left.') : null
  const label = live.some((s) => s.labelPrintedAt || s.labelUrl)
  // An FBA return goes to Amazon's warehouse and Amazon pays the buyer: a return made here could never be checked or paid.
  const later = order.channel === 'AMAZON' && amazon ? held('Amazon ships this order, takes it back and pays its buyer itself.') : left ? free : held('When the parcel has left.')
  return {
    hold: closed ?? asked ?? blocked ?? (amazon ? held('Amazon ships this order: nobody can hold it.') : waits ? held('The parcel waits already.') : noTime ?? free),
    release: closed ?? asked ?? blocked ?? (canRelease ? free : badLabel ? held('A paid label is not written down. Settle it in Shipping first.') : forStock ? held('The parcel waits for stock.') : held('The parcel does not wait.')),
    cancel: closed ?? asked ?? (amazon ? held('Amazon ships this order. Only the buyer can cancel it.') : order.channel === 'ETSY' ? held('Etsy lets nobody cancel from outside. Do it on Etsy.') : free),
    address: closed ?? asked ?? (order.channel === 'AMAZON' ? held('Amazon keeps the address of the order. A missing house number can go on the label.') : order.channel === 'ETSY' ? held('Etsy lets nobody change the address from outside. Do it on Etsy.') : amazon ? held('Amazon ships this order.') : label ? held('A label is bought already. Void it first.') : free),
    tracking: live.some((s) => s.trackingNumber) ? free : held('There is no tracking number yet.'),
    refund: later,
    return: later,
  }
}

const iso = (at: Date | null | undefined) => at?.toISOString() ?? null
const money = (cents: number, currency: string) => { try { return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100) } catch { return `${(cents / 100).toFixed(2)} ${currency}` } }

function returnNotes(order: PanelOrder): OrderView['notes'] {
  return order.returns.map((r) => r.refundStatus === 'REFUNDED' ? { words: r.refundCents ? `${money(r.refundCents, r.currencyCode)} paid back` : 'Paid back', tone: 'success' as Tone }
    : r.refundStatus === 'CHANNEL_UNKNOWN' ? { words: 'Refund: not sure it went out', tone: 'danger' as Tone }
      : r.refundStatus === 'CHANNEL_FAILED' ? { words: 'The refund was refused', tone: 'danger' as Tone } : { words: 'Return asked', tone: 'warning' as Tone })
}

export function orderView(order: PanelOrder, lines: OrderView['lines'], now: Date): OrderView {
  const parcel = order.shipments.filter((s) => s.status !== 'CANCELLED').find((s) => s.trackingNumber) ?? null
  const heldParcel = order.shipments.find((s) => s.status === 'ON_HOLD')
  const until = hiddenUntil(order, now)
  const wait = waitOf(order, now)
  const left = hasLeft(order)
  const hours = order.shipByDate ? (order.shipByDate.getTime() - now.getTime()) / HOUR : null
  const amazon = amazonShips(order)
  return {
    id: order.id, number: order.channelOrderId, channel: order.channel, marketplace: order.marketplace, status: order.status, statusWords: orderStatusWords(order.status), orderedAt: iso(order.purchaseDate ?? order.createdAt),
    total: { amount: Number(order.totalPrice).toFixed(2), currency: order.currencyCode ?? 'EUR' }, lines, ships: amazon ? 'AMAZON' : 'US', shipsWords: amazon ? 'Amazon ships' : 'We ship',
    shipBy: order.shipByDate && !left && order.status !== 'CANCELLED' ? { at: order.shipByDate.toISOString(), tone: hours! < 4 ? 'danger' : hours! < 28 ? 'warning' : 'neutral' } : null,
    shippedAt: iso(order.shippedAt ?? order.shipments.find((s) => s.shippedAt)?.shippedAt), deliveredAt: order.deliveredAtSource === 'HEURISTIC_FBA_3D' ? null : iso(order.deliveredAt),
    tracking: parcel ? { number: parcel.trackingNumber!, carrier: parcel.trackingCarrier ?? String(parcel.carrierCode), url: parcel.trackingUrl } : null,
    wait: left || !until ? null : { kind: order.shipSnoozeKind, reason: wait?.reason ?? order.shipSnoozeReason ?? 'Hidden from the Ship queue.', until: until.toISOString(), stopsParcel: !!wait },
    hasLabel: order.shipments.some((s) => s.status !== 'CANCELLED' && (s.labelPrintedAt || s.labelUrl)),
    notes: [...(openAtChannel(order) && !left ? [{ words: openAtChannel(order)!.reason, tone: 'warning' as Tone }] : []), ...(blockOf(order) && !left ? [{ words: blockOf(order)!.reason, tone: 'warning' as Tone }] : []), ...(heldParcel ? [{ words: `On hold: ${heldParcel.heldReason ?? 'no reason written'}`, tone: 'warning' as Tone }] : []), ...returnNotes(order)],
    actions: actionsOf(order, now),
  }
}

/** The lines as the page shows them: product, photo, colour, size. */
export async function orderLines(order: Pick<PanelOrder, 'items'>): Promise<OrderView['lines']> {
  const products = await lineProducts(order.items.map((item) => item.productId))
  return order.items.map((item) => ({
    id: item.id, productId: item.productId, sku: item.sku, quantity: item.quantity, name: item.product?.parent?.name ?? item.product?.name ?? item.sku, image: productOf(products, item.productId).thumbnailUrl,
    colour: item.product ? colourOfVariant(item.product) : null, size: item.product ? sizeOfVariant(item.product) : null,
  }))
}

interface PanelThread { id: string; channel: string; orderId: string | null; productId: string | null; customerId: string | null; buyerKey: string | null; replyTo: string | null; externalListingId: string | null; sizeAnswer: unknown }

const EARLIER_MAX = 5
/** What else we know of this buyer. Amazon never says which orders belong to one person: only earlier chats then. */
async function earlierOf(thread: PanelThread, order: PanelOrder | null): Promise<OrderPanelView['buyer']> {
  const amazon = thread.channel === 'AMAZON'
  const customerId = order?.customerId ?? thread.customerId
  const ebayName = thread.channel === 'EBAY' ? thread.replyTo ?? (order && ebayBuyerOf(order)) : null
  const same: Prisma.OrderWhereInput[] = amazon ? [] : [...(customerId ? [{ customerId }] : []), ...(ebayName ? [{ channel: 'EBAY' as const, ebayMetadata: { path: ['buyer', 'username'], equals: ebayName } }] : [])]
  const where: Prisma.OrderWhereInput = { deletedAt: null, OR: same, id: { not: order?.id ?? '' } }
  // The same person on another channel has another key: Nexus knows them by the customer both orders belong to.
  const mine: Prisma.BuyerThreadWhereInput[] = [...(thread.buyerKey ? [{ buyerKey: thread.buyerKey }] : []), ...(customerId && !amazon ? [{ channel: { not: 'AMAZON' }, OR: [{ customerId }, { order: { customerId } }] }] : [])]
  const [orders, count, returns, chats] = await Promise.all([
    same.length ? prisma.order.findMany({ where, orderBy: [{ purchaseDate: 'desc' }, { id: 'desc' }], take: EARLIER_MAX, select: { id: true, status: true, totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true, items: { take: 1, select: { sku: true, product: { select: { name: true, parent: { select: { name: true } }, variantAttributes: true, categoryAttributes: true } } } } } }) : [],
    same.length ? prisma.order.count({ where }) : 0,
    same.length ? prisma.return.count({ where: { order: { deletedAt: null, OR: same }, ...REAL_RETURN } }) : 0,
    mine.length ? prisma.buyerThread.findMany({ where: { OR: mine, id: { not: thread.id }, deletedAt: null, kind: 'BUYER' }, orderBy: { lastAt: 'desc' }, take: EARLIER_MAX, select: { id: true, channel: true, lastWords: true, lastAt: true, state: true } }) : [],
  ])
  const earlier: EarlierView[] = [
    ...orders.map((o): EarlierView => { const p = o.items[0]?.product; const size = p ? sizeOfVariant(p) : null; return { kind: 'ORDER', id: o.id, words: [p?.parent?.name ?? p?.name ?? o.items[0]?.sku ?? 'Order', size].filter(Boolean).join(' · '), at: iso(o.purchaseDate ?? o.createdAt), amount: money(Math.round(Number(o.totalPrice) * 100), o.currencyCode ?? 'EUR'), state: orderStatusWords(o.status) } }),
    ...chats.map((c): EarlierView => ({ kind: 'CHAT', id: c.id, words: `${c.channel === thread.channel ? '' : `${channelName(c.channel)}: `}${c.lastWords ?? 'No words yet'}`, at: iso(c.lastAt), amount: null, state: c.state === 'DONE' ? { words: 'Done', tone: 'neutral' } : c.state === 'WAITING' ? { words: 'Waiting', tone: 'neutral' } : { words: 'To answer', tone: 'warning' } })),
  ].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  const total = count + (order ? 1 : 0)
  const words = amazon ? 'Amazon does not say which orders belong to one buyer.' : !same.length ? (order ? 'Nexus does not know this buyer yet.' : 'No order yet.')
    : count === 0 && order ? `First order${returns ? `, ${returns} return${returns === 1 ? '' : 's'}` : ''}` : `${total} order${total === 1 ? '' : 's'}, ${returns ? `${returns} return${returns === 1 ? '' : 's'}` : 'no returns'}`
  return { words, earlier }
}

export async function loadPanelOrder(orderId: string | null): Promise<PanelOrder | null> {
  return orderId ? prisma.order.findFirst({ where: { id: orderId }, select: PANEL_ORDER_SELECT }) : null
}

/** Everything in the right column of one chat. */
export async function orderPanel(thread: PanelThread, order: PanelOrder | null, now = new Date()): Promise<OrderPanelView> {
  const productId = order?.items.find((item) => item.productId)?.productId ?? thread.productId
  const wanted = (thread.sizeAnswer as { size?: unknown } | null)?.size
  const [lines, candidates, sizes, buyer, notes, buyerNumber] = await Promise.all([
    order ? orderLines(order) : [],
    orderCandidates(thread),
    productId ? sizeStock({ productId, orderId: order?.id, orderedProductIds: order?.items.flatMap((item) => item.productId ?? []) ?? [], wanted: typeof wanted === 'string' ? wanted : null }) : null,
    earlierOf(thread, order),
    order ? prisma.orderNote.findMany({ where: { orderId: order.id }, orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }], take: 50, select: { id: true, body: true, authorUserId: true, createdAt: true, pinned: true } }) : [],
    order ? readNumberForBuyer(order) : '',
  ])
  const names = await userNames(notes.map((note) => note.authorUserId))
  return {
    order: order ? { ...orderView(order, lines, now), buyerNumber } : null, candidates, sizes, buyer,
    notes: notes.map((note) => ({ id: note.id, by: names.get(note.authorUserId ?? '') ?? 'The team', at: note.createdAt.toISOString(), text: note.body, pinned: note.pinned })),
  }
}
export const panelMarket = (order: PanelOrder | null, thread: { marketplace: string | null }) => marketOf(thread.marketplace) ?? marketOf(order?.marketplace)
