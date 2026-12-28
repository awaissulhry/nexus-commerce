/**
 * Orders › Needs you: every open order we ship that waits for somebody, why, how urgent, and its one button. One read.
 *
 * It has no list of its own beside Outbound: the stock, the holds, the waits and "to ship today" are Outbound's own reads
 * (order-facts.ts). The rules and the words are @nexus/shared/order-needs. READ ONLY.
 */
import { byUrgency, momentWords, needsOf, NEED_CHIPS, ORDER_STATE_WORDS, orderStateOf, VERB_RIGHT, WENT_CHIP, type Need, type Verb } from '@nexus/shared/order-needs'
import { durationWords } from '@nexus/shared/message-clock'
import type { NeedsYouView, OrderLine, OrderRow, ShipByView, TopBar } from '@nexus/shared/orders'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { AMAZON_SHIPS_WHERE, MCF_DONE_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { toShipWhere } from '../fulfillment/shipment-read.service.js'
import { urgencyWindows } from '../fulfillment/ship-by-urgency.js'
import { colourOfVariant } from '../messages/size-stock.js'
import { marketOf } from '../messages/thread-rules.js'
import { dayOf } from '../numbers/period.js'
import { MAYBE_SHIPPED } from '../order-cancellation/cancelled-but-shipped.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { lineProducts, productOf, type LineProduct } from '../supply/inbound-line-product.js'
import { CHANGE_SIZE_OFF, changeSizeIsOn } from './change-size/changes.js'
import { valuesOf } from './line-money.js'
import { amazonShipsOrder, channelWords, hasLeftOrder, readFacts, shortBuyer, type FactOrderRow, type FactsAnswer, type OrderFact } from './order-facts.js'
import { openNotTaken } from './not-taken/store.js'
import { ordersMoney } from './order-money.js'
import { shipToCountryOf, shipToOf } from './ship-to.js'

export const ROWS_MAX = 200
/** Lines a row carries: the page shows two and "+3". */
export const ROW_LINES = 3

/** Every order that can wait for somebody: open, ours to ship, not in the bin. */
export const OPEN_OURS: Prisma.OrderWhereInput = { deletedAt: null, status: { in: ['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED'] }, NOT: AMAZON_SHIPS_WHERE }
/** Cancelled, and Amazon still sends it for us (Multi-Channel): a person cancels it there. */
const STILL_AT_AMAZON: Prisma.OrderWhereInput = { deletedAt: null, status: { in: ['CANCELLED', 'REFUNDED'] }, mcfShipments: { some: { status: { notIn: [...MCF_DONE_STATUSES] } } } }
/** And the few that are cancelled in Nexus while their channel says that they shipped. */
const CAN_WAIT: Prisma.OrderWhereInput = { OR: [OPEN_OURS, MAYBE_SHIPPED, STILL_AT_AMAZON] }

const MCF_OFF = 'Amazon ships for us only when this is switched on. It is off now.'
/** The buttons as this person sees them: grey with the reason when they may not, or when it is switched off. */
export function verbsFor(verbs: readonly Verb[], viewer: Viewer): Verb[] {
  return verbs.map((verb) => {
    const right = VERB_RIGHT[verb.id]
    const held = right && !viewer.can(right) ? 'You do not have the right for this. Ask the owner.' : verb.id === 'mcf' && process.env.AMAZON_MCF_LIVE !== '1' ? MCF_OFF : verb.id === 'change_size' && !changeSizeIsOn() ? CHANGE_SIZE_OFF : null
    return held ? { ...verb, held } : verb
  })
}
const needFor = (need: Need, viewer: Viewer): Need => ({ ...need, verbs: verbsFor(need.verbs, viewer) })

/** Our own deadline. An order Amazon ships has none: its clock is Amazon's work. */
export function shipByView(order: Pick<FactOrderRow, 'shipByDate' | 'status'>, left: boolean, now: Date, timeZone: string): ShipByView | null {
  if (!order.shipByDate || left || order.status === 'CANCELLED') return null
  const ms = order.shipByDate.getTime() - now.getTime()
  const today = dayOf(order.shipByDate, timeZone) === dayOf(now, timeZone)
  return { at: order.shipByDate.toISOString(), words: ms < 0 ? `${durationWords(-ms)} late` : momentWords(order.shipByDate, now, timeZone), tone: ms < 0 || today ? 'danger' : ms < 48 * 3_600_000 ? 'warning' : 'neutral' }
}

/** The lines of an order, or its first `take`. What each one is worth is read from ALL of them (line-money.ts). */
export function linesOfOrder(order: Pick<FactOrderRow, 'channel' | 'totalPrice' | 'items'>, photos: Map<string, LineProduct>, take = order.items.length): OrderLine[] {
  const values = valuesOf(order)
  return order.items.slice(0, take).map((item, i) => ({
    id: item.id, sku: item.sku, orderedSku: item.orderedSku, productId: item.productId, name: item.product?.parent?.name ?? item.product?.name ?? item.sku, size: item.product ? sizeOfVariant(item.product) : null, colour: item.product ? colourOfVariant(item.product) : null,
    quantity: item.quantity, image: productOf(photos, item.productId).thumbnailUrl, amount: item.price == null ? null : values[i] / 100,
  }))
}

/** One order as every list shows it. */
export function orderRow({ order, facts }: OrderFact, needs: readonly Need[], photos: Map<string, LineProduct>, ctx: { now: Date; timeZone: string; viewer: Viewer }): OrderRow {
  const state = orderStateOf(facts)
  const country = shipToCountryOf(order)
  // Amazon hides who its buyers are: two of its orders are never "the same buyer".
  const buyer = order.channel === 'AMAZON' ? null : order.customer?.joinedInto ?? order.customer
  return {
    id: order.id, number: order.channelOrderId, channel: order.channel, channelName: channelWords(order.channel), market: marketOf(order.marketplace), country, city: shipToOf(order).city, buyer: shortBuyer(order.customerName), buyerOrders: buyer ? Math.max(1, buyer.totalOrders) : null, boughtAt: (order.purchaseDate ?? null)?.toISOString() ?? null,
    shipBy: shipByView(order, hasLeftOrder(order) || amazonShipsOrder(order), ctx.now, ctx.timeZone), state, stateWords: ORDER_STATE_WORDS[state].words, stateTone: ORDER_STATE_WORDS[state].tone, ships: amazonShipsOrder(order) ? 'AMAZON' : 'US', ...(facts.byHand ? { byHand: facts.byHand } : {}), ...(order.isPrime ? { prime: true } : {}), ...(facts.payment ? { payment: facts.payment } : {}),
    lines: linesOfOrder(order, photos, ROW_LINES), moreLines: Math.max(0, order.items.length - ROW_LINES), pieces: order.items.reduce((n, i) => n + i.quantity, 0),
    total: { amount: Number(order.totalPrice), currency: order.currencyCode ?? 'EUR' }, tags: order.tags.map(({ tag }) => ({ id: tag.id, name: tag.name, colour: tag.color })),
    need: needs[0] ? needFor(needs[0], ctx.viewer) : null, also: needs.slice(1).map((n) => n.kind),
  }
}

/** "9 orders to ship today · 1 is late · Print 14 labels": Outbound's own numbers, and the labels without the orders that a person must look at first. */
export async function topBar(read: Pick<FactsAnswer, 'readyIds' | 'askIds' | 'facts'>, now: Date): Promise<TopBar> {
  const { tomorrowStart } = urgencyWindows(now)
  const toShip = await toShipWhere(now)
  const queue = (extra: object) => prisma.order.count({ where: { AND: [toShip, extra] } })
  const [today, late] = await Promise.all([queue({ shipByDate: { lt: tomorrowStart } }), queue({ shipByDate: { lt: now } })])
  const orders = read.readyIds?.flatMap((id) => { const order = read.facts.get(id)?.order; return order ? [{ id, number: order.channelOrderId, buyer: shortBuyer(order.customerName) }] : [] })
  return { today, late, canGo: read.readyIds && { count: read.readyIds.length, orderIds: read.readyIds, orders: orders ?? [], ask: read.askIds.length } }
}

/** The number beside "Orders" in the menu: the orders that wait for a person, exactly as Needs you and Today count them. */
export async function needsYouCount(now = new Date(), viewer?: Pick<Viewer, 'can'>): Promise<number> {
  // A person who may not read the chats does not see on the page that a buyer wrote: then the menu does not count it either.
  const [read, notTaken] = await Promise.all([readFacts(CAN_WAIT, { now, chats: viewer?.can('messages.view') ?? true }), openNotTaken()])
  const chips = [...read.facts.values()].flatMap(({ facts }) => { const need = needsOf(facts, now, read.timeZone)[0]; return need?.turn === 'YOU' ? [need.chip] : [] })
  return notTaken.length + chips.filter((chip) => chip !== WENT_CHIP).length + (chips.includes(WENT_CHIP) ? 1 : 0)
}

/** `first` = also the first few orders that can get a label. `chip` = one chip's reasons only; the counts stay those of the whole page. `money` = the profit of each row, for a person who may see it. */
export async function needsYou(viewer: Viewer, query: { chip?: string | null; channel?: string | null; money?: boolean; first?: number } = {}, now = new Date()): Promise<NeedsYouView> {
  const channels = (query.channel ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
  // All open orders, whatever the channel: they share one stock, and the bar above the list is the whole shop's.
  const [read, away] = await Promise.all([readFacts(CAN_WAIT, { now, chats: viewer.can('messages.view') }), openNotTaken()])
  const notTaken = away.filter((row) => !channels.length || channels.includes(row.channel))
  const found = [...read.facts.values()].filter((fact) => !channels.length || channels.includes(fact.order.channel)).flatMap((fact) => { const needs = needsOf(fact.facts, now, read.timeZone); return needs.length ? [{ fact, needs }] : [] })
    .sort((a, b) => (a.needs[0].turn === b.needs[0].turn ? byUrgency(a.needs[0], b.needs[0]) : a.needs[0].turn === 'YOU' ? -1 : 1) || a.fact.order.id.localeCompare(b.fact.order.id))
  // One group at the end, the oldest cancel last: it is one thing to do, however many there are.
  const went = found.filter((row) => row.needs[0].chip === WENT_CHIP).sort((a, b) => (b.fact.order.cancelledAt?.getTime() ?? 0) - (a.fact.order.cancelledAt?.getTime() ?? 0))
  const rest = found.filter((row) => row.needs[0].chip !== WENT_CHIP)
  const all = [...rest, ...went]
  const mine = rest.filter((row) => row.needs[0].turn === 'YOU')
  const shown = query.chip ? all.filter((row) => row.needs[0].chip === query.chip) : all
  const page = query.chip ? shown.slice(0, ROWS_MAX) : [...rest.slice(0, ROWS_MAX), ...went.slice(0, ROWS_MAX)]
  const ready = (query.first ? read.readyIds ?? [] : []).flatMap((id) => read.facts.get(id) ?? []).sort((a, b) => (a.order.shipByDate?.getTime() ?? Infinity) - (b.order.shipByDate?.getTime() ?? Infinity) || a.order.id.localeCompare(b.order.id)).slice(0, query.first ?? 0)
  const [photos, top, money] = await Promise.all([
    lineProducts([...page, ...ready.map((fact) => ({ fact }))].flatMap(({ fact }) => fact.order.items.slice(0, ROW_LINES).map((i) => i.productId))), topBar(read, now), query.money && viewer.seesMoney ? ordersMoney(page.map(({ fact }) => fact.order.id), now) : null,
  ])
  return {
    readAt: now.toISOString(), count: notTaken.length + mine.length + (went.length ? 1 : 0), notTaken, went: went.length, others: rest.length - mine.length,
    chips: NEED_CHIPS.map((chip) => ({ id: chip.id, label: chip.label, count: all.filter((row) => row.needs[0].chip === chip.id).length })).filter((chip) => chip.count > 0),
    rows: page.map(({ fact, needs }) => ({ ...orderRow(fact, needs, photos, { now, timeZone: read.timeZone, viewer }), ...(money ? { money: money.get(fact.order.id) ?? null } : {}) })), more: shown.length - page.length, top, ...(query.first ? { first: ready.map((fact) => orderRow(fact, [], photos, { now, timeZone: read.timeZone, viewer })) } : {}), notRead: read.notRead,
  }
}

