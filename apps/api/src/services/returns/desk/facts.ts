/**
 * Returns — reads returns with everything the pages say about them, for any number of returns in a fixed number of queries, and turns
 * each into the one row (`ReturnRow`) every list and window shows. What step, words, clock and button a row has is decided in
 * steps.ts; how much goes back in amount.ts. READ ONLY.
 */
import type { Prisma } from '@prisma/client'
import { readSizeAnswer } from '@nexus/shared/size-answer'
import { REASONS, type GradeId, type Money, type OddId, type PlaceId, type ReasonId, type ReturnPiece, type ReturnRow, type StepId, type SwapLeaves } from '@nexus/shared/returns'
import prisma from '../../../db.js'
import { sizeKey } from '../../reviews/review-fit.js'
import { isBusinessOrder } from '../../fulfillment/row-display.js'
import { sizeNames } from '../../messages/size-stock.js'
import { storedSize } from '../../messages/size-card.js'
import { marketOf } from '../../messages/thread-rules.js'
import { ebayBuyerOf } from '../../messages/thread-store.js'
import { readProducts, type ProductInfo } from '../../numbers/products.js'
import { readingContext, type Reading } from '../../numbers/sales.js'
import { dayOf } from '../../numbers/period.js'
import { MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, paidOf } from '../../orders/line-money.js'
import { lineBySku } from '../../orders/change-size/changes.js'
import { shipToOf } from '../../orders/ship-to.js'
import { shortBuyer } from '../../orders/order-facts.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { partCents } from '@nexus/shared/order-lines'
import { ACTIVE_REFUND_STATUSES, paidOnOrder } from '../../refunds/refundable.js'
import { returnClocks } from '../return-clock.js'
import { goodsOf, labelIsTest, moneyOf } from '../return-facts.js'
import { agreedAmount, offOf, wayBackBy, workOut, type Amount } from './amount.js'
import { reasonOf } from './reasons.js'
import { daysOfRequest, feeOf, ruleBook, type AppliedRule, type RuleBook } from './rules.js'
import { canBeLost, clockView, goodsFact, moneyFact, PROOF_DAYS, stepOf, verbOf, type StepFacts } from './steps.js'

const DAY = 86_400_000
/** What a refund row says when Nexus found the payment at the channel and had not asked for it (settle-refund.service.ts). */
const FROM_CHANNEL = 'Refunded at the channel'

export const DESK_SELECT = {
  id: true, version: true, rmaNumber: true, channel: true, marketplace: true, channelReturnId: true, status: true, refundStatus: true, refundCents: true, currencyCode: true, isFbaReturn: true, createdAt: true, updatedAt: true, requestedAt: true,
  authorizedAt: true, inTransitAt: true, receivedAt: true, inspectedAt: true, restockedAt: true, scrappedAt: true, refundedAt: true, reason: true, buyerComment: true, buyerCommentEn: true, channelRespondBy: true, channelState: true, channelDisposition: true, channelData: true,
  returnLabelUrl: true, returnLabelCarrier: true, returnTrackingNumber: true, returnLabelGeneratedAt: true, returnLabelEmailedAt: true, returnLabelIsTest: true, labelPaidBy: true, labelCostCents: true, lastScanAt: true, channelRefundError: true,
  reasonId: true, arrivalFrom: true, buyerKeeps: true, offPercent: true, checkedBy: true, closedAt: true, closedBy: true, closedWhy: true, returnType: true, warrantyStatus: true, warrantyResolution: true, manufacturerRef: true,
  items: { orderBy: { id: 'asc' as const }, select: { id: true, orderItemId: true, productId: true, sku: true, quantity: true, conditionGrade: true, disposition: true, notes: true, photoUrls: true, inspectionChecklist: true, scrapReason: true, oddKind: true, foundProductId: true } },
  refunds: { orderBy: { createdAt: 'desc' as const }, select: { id: true, amountCents: true, currencyCode: true, channelStatus: true, channelError: true, channelPostedAt: true, confirmedHow: true, confirmedAt: true, kind: true, notes: true, createdAt: true, breakdown: true, attempts: { orderBy: { attemptedAt: 'desc' as const }, select: { outcome: true, rawResponse: true, attemptedAt: true } } } },
  swaps: { orderBy: { createdAt: 'desc' as const }, select: { id: true, state: true, fromSize: true, fromSku: true, toSize: true, toSku: true, leaves: true, keptUntil: true, newOrderId: true, sentAt: true } },
  order: { select: { id: true, replacesReturnId: true, channelOrderId: true, marketplace: true, customerName: true, customerId: true, currencyCode: true, purchaseDate: true, createdAt: true, deliveredAt: true, fulfillmentMethod: true, fiscalKind: true, partitaIva: true, amazonMetadata: true, ebayMetadata: true, shippingAddress: true, shippingAddressOverride: true, ...MONEY_ORDER_SELECT, items: { orderBy: { id: 'asc' as const }, select: { id: true, sku: true, orderedSku: true, productId: true, ...MONEY_ITEM_SELECT } } } },
} satisfies Prisma.ReturnSelect
export type DeskReturn = Prisma.ReturnGetPayload<{ select: typeof DESK_SELECT }>

export interface Desk {
  ret: DeskReturn
  facts: StepFacts
  step: StepId
  row: ReturnRow
  rule: AppliedRule
  days: ReturnType<typeof daysOfRequest>
  amount: Amount
  /** What Nexus takes for the sum, before a person changes it. */
  start: { offPercent: number; firstShipping: boolean; firstShippingCents: number | null; wayBack: 'US' | 'BUYER'; wayBackCents: number | null; feePercent: number }
  /** The order's own numbers; null = no order. `paidCents` 0 = the channel sent no total and no prices. */
  left: { paidCents: number; refundedCents: number; leftCents: number } | null
  reason: ReasonId
  company: boolean
  country: string | null
}
export interface DeskContext { ctx: Reading; book: RuleBook; now: Date }

export const deskContext = async (now = new Date()): Promise<DeskContext> => { const [ctx, book] = await Promise.all([readingContext(), ruleBook()]); return { ctx, book, now } }

const word = (value: unknown): string => (typeof value === 'string' ? value : '')
/** Amazon's report says who pays the label. */
function labelPayer(ret: Pick<DeskReturn, 'labelPaidBy' | 'channelData'>): 'US' | 'BUYER' | null {
  if (ret.labelPaidBy === 'US' || ret.labelPaidBy === 'BUYER') return ret.labelPaidBy
  const said = word((ret.channelData as { labelPaidBy?: unknown } | null)?.labelPaidBy)
  return /seller|merchant|vendit|verkäufer/i.test(said) ? 'US' : /customer|buyer|client|käufer/i.test(said) ? 'BUYER' : null
}
/** SENDCLOUD is the shop where we buy labels, not the carrier on the box. */
export const carrierOf = (ret: Pick<DeskReturn, 'returnLabelCarrier' | 'channelData'>): string | null => {
  const own = ret.returnLabelCarrier?.trim()
  return (own && !/^(?:sendcloud|manual)$/i.test(own) ? own : word((ret.channelData as { carrier?: unknown } | null)?.carrier).trim()) || null
}
/** Who the buyer is, as the lists of Nexus say it: eBay by the name on eBay. */
export const buyerName = (order: DeskReturn['order']): string | null => (order ? (order.channel === 'EBAY' ? ebayBuyerOf(order as never) : null) ?? shortBuyer(order.customerName) : null)

/** The refund that says most about the money: the paid one, else the newest. */
function refundFact(ret: DeskReturn, currency: string): StepFacts['refund'] {
  const paid = ret.refunds.find((r) => r.channelStatus === 'POSTED')
  const row = paid ?? ret.refunds[0]
  if (!row) return ret.refundStatus === 'REFUNDED' ? { how: 'CHANNEL', confirmedAt: null, amount: ret.refundCents ? { cents: ret.refundCents, currency } : null, error: null, clearNo: false, paidAt: ret.refundedAt } : null
  const clearNo = row.attempts.some((a) => (a.rawResponse as { clearNo?: boolean } | null)?.clearNo === true)
  const how = !paid ? null : ret.channel === 'AMAZON' && row.notes?.startsWith(FROM_CHANNEL) ? 'AMAZON' : row.confirmedHow?.startsWith('PERSON') ? 'PERSON' : 'CHANNEL'
  return { how, confirmedAt: row.confirmedAt, amount: row.amountCents ? { cents: row.amountCents, currency: row.currencyCode } : null, error: row.channelError ?? ret.channelRefundError, clearNo, paidAt: paid ? row.channelPostedAt ?? row.confirmedAt ?? row.createdAt : null }
}

/** What is left on these orders: paid, less the larger of our own refunds and the channel's records (the rule of refundable.ts). */
async function leftOn(rows: readonly DeskReturn[]): Promise<Map<string, { paidCents: number; refundedCents: number; leftCents: number }>> {
  const orders = new Map(rows.flatMap((r) => (r.order ? [[r.order.id, r.order] as const] : [])))
  if (!orders.size) return new Map()
  const ids = [...orders.keys()]
  const [own, records] = await Promise.all([
    prisma.refund.findMany({ where: { return: { orderId: { in: ids } }, channelStatus: { in: [...ACTIVE_REFUND_STATUSES] } }, select: { amountCents: true, channelStatus: true, return: { select: { orderId: true, refunds: { select: { channelStatus: true } } } } } }),
    prisma.financialTransaction.groupBy({ by: ['orderId', 'currencyCode'], where: { orderId: { in: ids }, transactionType: 'Refund' }, _sum: { amount: true } }),
  ])
  const sums = new Map<string, number>()
  for (const r of own) if (r.channelStatus !== 'NOT_IMPLEMENTED' || !r.return.refunds.some((o) => o.channelStatus === 'POSTED')) sums.set(r.return.orderId!, (sums.get(r.return.orderId!) ?? 0) + r.amountCents)
  return new Map(ids.flatMap((id) => {
    const order = orders.get(id)!
    // Without a total and without a price on the lines nothing can go back: 0 is left, never "no limit".
    const paidCents = paidOnOrder(order)
    const record = records.filter((r) => r.orderId === id && r.currencyCode === (order.currencyCode ?? 'EUR')).reduce((n, r) => n + Math.round(Math.abs(Number(r._sum.amount ?? 0)) * 100), 0)
    const refundedCents = Math.max(sums.get(id) ?? 0, record)
    return [[id, { paidCents, refundedCents, leftCents: Math.max(0, paidCents - refundedCents) }] as const]
  }))
}

/** "I have paid it" in Seller Central, and Amazon's money list goes further than that day and does not show it. */
async function notProven(rows: readonly DeskReturn[], now: Date): Promise<Set<string>> {
  const said = rows.filter((r) => r.channel === 'AMAZON' && !r.isFbaReturn && !!r.order && r.refunds.some((f) => f.channelStatus === 'POSTED' && f.confirmedHow === 'PERSON' && f.confirmedAt && now.getTime() - f.confirmedAt.getTime() > PROOF_DAYS * DAY))
  if (!said.length) return new Set()
  const [newest, records] = await Promise.all([
    prisma.financialTransaction.findFirst({ where: { order: { channel: 'AMAZON' } }, orderBy: { transactionDate: 'desc' }, select: { transactionDate: true } }),
    prisma.financialTransaction.findMany({ where: { orderId: { in: said.map((r) => r.order!.id) }, transactionType: 'Refund' }, select: { orderId: true, transactionDate: true } }),
  ])
  return new Set(said.filter((r) => {
    const paid = r.refunds.find((f) => f.channelStatus === 'POSTED')!
    const covered = !!newest && newest.transactionDate.getTime() > (paid.channelPostedAt ?? paid.confirmedAt!).getTime() + 2 * DAY
    const told = (r.requestedAt ?? r.createdAt).getTime() - DAY
    return covered && !records.some((t) => t.orderId === r.order!.id && t.transactionDate.getTime() >= told)
  }).map((r) => r.id))
}

/** The size a buyer asks for: what a person or the reader noted in the chat, else what the comment of the return says. */
async function wantedSizes(rows: ReadonlyArray<{ ret: DeskReturn; reason: ReasonId; product: ProductInfo | undefined }>): Promise<Map<string, string>> {
  const asking = rows.filter(({ ret, product }) => ret.order && product?.size && ret.status === 'REQUESTED' && ret.items.length === 1 && !ret.isFbaReturn)
  if (!asking.length) return new Map()
  const threads = await prisma.buyerThread.findMany({ where: { orderId: { in: asking.map(({ ret }) => ret.order!.id) }, deletedAt: null }, select: { orderId: true, sizeAnswer: true } })
  const out = new Map<string, string>()
  await Promise.all(asking.map(async ({ ret, reason, product }) => {
    const noted = threads.flatMap((t) => { const said = t.orderId === ret.order!.id ? storedSize(t.sizeAnswer) : null; return said?.kind === 'OTHER' && said.size ? [said.size] : [] })[0]
    const about = ['small', 'large', 'fit', 'mind', 'other', 'none'].includes(reason) && !!ret.buyerComment
    if (!noted && !about) return
    const sizes = await sizeNames(product!.id)
    const said = noted ?? (() => { const read = readSizeAnswer({ text: ret.buyerComment!, ordered: product!.size!, sizes }); return read.kind === 'OTHER' ? read.size : undefined })()
    const size = said && sizes.find((s) => sizeKey(s) === sizeKey(said))
    if (size && sizeKey(size) !== sizeKey(product!.size!)) out.set(ret.id, size)
  }))
  return out
}

const STEP_GOODS_JUDGED = ['graded', 'in_stock', 'written_off']

/** The rows of these returns, in the order they were given. */
export async function deskOf(rets: readonly DeskReturn[], context: DeskContext): Promise<Desk[]> {
  if (!rets.length) return []
  const { ctx, book, now } = context
  const timeZone = ctx.place.timeZone
  const productIds = rets.flatMap((r) => r.items.flatMap((i) => i.productId ?? []))
  const [products, more, left, unproven] = await Promise.all([
    readProducts(productIds), prisma.product.findMany({ where: { id: { in: [...new Set(productIds)] } }, select: { id: true, ean: true, gtin: true, productType: true, parent: { select: { productType: true } } } }), leftOn(rets), notProven(rets, now),
  ])
  const eans = new Map(more.map((p) => [p.id, p.ean ?? p.gtin ?? null]))
  const typeOf = new Map(more.map((p) => [p.id, [p.productType, p.parent?.productType].filter((t): t is string => !!t)]))
  const reasons = new Map(rets.map((r) => [r.id, reasonOf(r, book.reasonWords)]))
  const wants = await wantedSizes(rets.map((ret) => ({ ret, reason: reasons.get(ret.id)!, product: ret.items[0]?.productId ? products.get(ret.items[0].productId) : undefined })))

  return rets.map((ret): Desk => {
    const { order } = ret
    const reason = reasons.get(ret.id)!
    const currency = order?.currencyCode ?? ret.currencyCode ?? 'EUR'
    const to = order ? shipToOf(order) : null
    const country = to?.countryCode ?? null
    const company = !!order && (order.fiscalKind === 'B2B' || !!order.partitaIva?.trim() || isBusinessOrder(order.amazonMetadata))
    const askedAt = ret.requestedAt ?? ret.createdAt
    const rule = book.for({ channel: ret.channel, marketplace: ret.marketplace ?? order?.marketplace ?? null, country, productTypes: ret.items.flatMap((i) => (i.productId ? typeOf.get(i.productId) ?? [] : [])), boughtAt: order?.purchaseDate ?? null, company })
    const days = daysOfRequest({ deliveredAt: order?.deliveredAt ?? null, askedAt, rule })

    // What the buyer paid for the pieces that come back.
    const paidLines = order ? paidOf(order) : null
    const paidFor = (item: DeskReturn['items'][number]): number | null => {
      if (!order || !paidLines) return null
      const line = order.items.find((l) => l.id === item.orderItemId) ?? lineBySku(order.items, item.sku, 'HAND')
      const i = line ? order.items.indexOf(line) : -1
      const cents = i < 0 ? 0 : partCents(paidLines.lines[i].paid, order.items[i].quantity, item.quantity)
      return cents > 0 ? cents : null
    }
    const pieces = ret.items.map((item): ReturnPiece => {
      const product = item.productId ? products.get(item.productId) : undefined
      const cents = paidFor(item)
      return {
        id: item.id, productId: item.productId, name: product?.name ?? item.sku, size: product?.size ?? null, colour: product?.colour ?? null, sku: item.sku, ean: item.productId ? eans.get(item.productId) ?? null : null, image: product?.photo ?? null, quantity: item.quantity,
        paid: cents === null ? null : { cents, currency }, grade: item.conditionGrade as GradeId | null, place: item.disposition as PlaceId | null, odd: item.oddKind as OddId | null, note: item.notes, photos: item.photoUrls,
      }
    })
    const paidAll = pieces.every((p) => p.paid) && pieces.length ? { cents: pieces.reduce((n, p) => n + p.paid!.cents, 0), currency } : null

    const goods = goodsOf(ret)
    const judged = STEP_GOODS_JUDGED.includes(goods)
    // The worst grade of the pieces decides what is taken off, until a person says it.
    const worst = Math.max(0, ...pieces.map((p) => (p.grade ? book.grade(p.grade).offPercent : 0)))
    const offPercent = ret.offPercent ?? (judged ? offOf(reason, worst) : 0)
    // The whole order comes back: its first shipping goes back too.
    const whole = !!order && order.items.every((l) => ret.items.filter((i) => (i.orderItemId ?? lineBySku(order.items, i.sku, 'HAND')?.id) === l.id).reduce((n, i) => n + i.quantity, 0) >= l.quantity)
    // 0 = there was none. null = something was paid on top, and the channel does not say for what (eBay).
    const firstShippingCents = !paidLines ? null : paidLines.shipping > 0 ? paidLines.shipping : paidLines.other > 0 ? null : 0
    const payer = labelPayer(ret)
    const wayBack = wayBackBy(reason, rule.whoPaysBack, payer)
    // The buyer paid the carrier: nothing to take off. We paid the label, and the buyer has to pay it: it comes off.
    const ourLabel = !!ret.returnLabelGeneratedAt && !labelIsTest(ret) && ret.labelCostCents !== null
    const wayBackCents = ourLabel && ret.currencyCode === 'EUR' ? ret.labelCostCents : null
    const start = { offPercent, firstShipping: whole && (firstShippingCents ?? 0) > 0 && !ret.buyerKeeps, firstShippingCents, wayBack, wayBackCents, feePercent: feeOf(rule, days, company) }
    // The new size of a swap comes back: for this parcel nobody paid. The money waits on the first return (swap.ts, newSizeCameBack).
    const own = moneyOf(ret)
    const money = order?.replacesReturnId && own === 'open' ? 'none' : own
    const stands = left.get(order?.id ?? '') ?? null
    const waiting = ret.refunds.find((r) => ['MANUAL_REQUIRED', 'NOT_IMPLEMENTED', 'UNKNOWN', 'PENDING'].includes(r.channelStatus))
    const leftCents = stands ? stands.leftCents + (waiting?.amountCents ?? 0) : null
    const amount = agreedAmount(workOut({
      pieces: pieces.map((p) => ({ itemId: p.id, paidCents: p.odd ? 0 : p.paid?.cents ?? null })), offPercent, firstShipping: { cents: firstShippingCents, on: start.firstShipping }, wayBack: { cents: wayBackCents, by: wayBack }, feePercent: start.feePercent,
      leftCents,
    }), ret.buyerKeeps ? ret.refundCents : null, leftCents)
    const toPay = waiting ? { cents: waiting.amountCents, currency: waiting.currencyCode } : amount.cents !== null && amount.cents > 0 && ['open', 'failed'].includes(money) ? { cents: amount.cents, currency } : null

    const swap = ret.swaps.find((s) => s.state === 'KEPT' || s.state === 'SENT') ?? null
    const refund = refundFact(ret, currency)
    const facts: StepFacts = {
      channel: ret.channel, ships: ret.isFbaReturn ? 'AMAZON' : 'US', goods, money, hasOrder: !!order, closed: !!ret.closedAt, closedWhy: ret.closedWhy, buyerKeeps: ret.buyerKeeps, arrivalFrom: ret.arrivalFrom,
      receivedAt: ret.receivedAt, authorizedAt: ret.authorizedAt, inTransitAt: ret.inTransitAt, lastScanAt: ret.lastScanAt, labelAt: labelIsTest(ret) ? null : ret.returnLabelEmailedAt ?? ret.returnLabelGeneratedAt, labelOurs: payer === 'US' || ourLabel, carrier: carrierOf(ret),
      pieces: pieces.map((p) => ({ quantity: p.quantity, grade: p.grade, place: p.place, odd: p.odd, photos: p.photos.length, note: p.note })), reason, wants: wants.get(ret.id) ?? null,
      swap: swap && { state: swap.state, toSize: swap.toSize ?? swap.toSku, fromSize: swap.fromSize, leaves: swap.leaves as SwapLeaves }, refund, notProven: unproven.has(ret.id), disposition: ret.channelDisposition,
      restockedAt: ret.restockedAt, scrappedAt: ret.scrappedAt, inspectedAt: ret.inspectedAt, paid: paidAll, toPay, offPercent, withShipping: start.firstShipping,
    }
    const step = stepOf(facts, now)
    const dues = returnClocks({ channel: ret.channel, isFbaReturn: ret.isFbaReturn, goods, money, toldAt: askedAt, receivedAt: ret.receivedAt, channelRespondBy: ret.channelRespondBy, refundDays: rule.refundDays }, now)
    // Without an order nobody can pay: no clock is ours yet.
    const clock = clockView(facts, step, order ? dues[0] ?? null : null, now, timeZone, !!ret.channelRespondBy)
    const lose = canBeLost(facts, step, clock, now)
    const perEuro = lose ? ctx.perEuro(lose.currency, dayOf(now, timeZone)) : null
    const back = refund?.amount && money === 'paid' ? refund.amount : null
    const row: ReturnRow = {
      id: ret.id, number: ret.rmaNumber ?? ret.id.slice(-8).toUpperCase(), channel: ret.channel, channelName: ret.channel === 'UNKNOWN' ? 'Not known' : channelLabel(ret.channel), market: marketOf(ret.marketplace ?? order?.marketplace), country: country === 'GB' ? 'UK' : country, city: to?.city ?? null,
      buyer: buyerName(order), order: order ? { id: order.id, number: order.channelOrderId } : null, askedAt: askedAt.toISOString(), ships: facts.ships, pieces, count: pieces.reduce((n, p) => n + p.quantity, 0),
      reason: { id: reason, words: REASONS[reason] }, says: ret.buyerComment?.trim() ? { own: ret.buyerComment.trim(), en: ret.buyerCommentEn?.trim() && ret.buyerCommentEn.trim() !== ret.buyerComment.trim() ? ret.buyerCommentEn.trim() : null } : null,
      step, goods: goodsFact(facts, now, timeZone), money: moneyFact(facts), paid: paidAll, back, toPay: ['paid', 'none', 'swapped'].includes(money) ? null : toPay, clock, verb: verbOf(facts, step, now), wants: facts.wants, loseEur: lose && perEuro ? Math.round(lose.cents / perEuro) : null,
    }
    return { ret, facts, step, row, rule, days, amount, start, left: stands, reason, company, country }
  })
}

export const moneyView = (cents: number | null, currency: string): Money | null => (cents === null ? null : { cents, currency })

export async function readDesk(where: Prisma.ReturnWhereInput, options: { context?: DeskContext; orderBy?: Prisma.ReturnOrderByWithRelationInput[]; skip?: number; take?: number } = {}): Promise<{ desks: Desk[]; context: DeskContext }> {
  const [context, rets] = await Promise.all([options.context ?? deskContext(), prisma.return.findMany({ where, select: DESK_SELECT, orderBy: options.orderBy ?? [{ createdAt: 'desc' }, { id: 'desc' }], ...(options.skip ? { skip: options.skip } : {}), ...(options.take ? { take: options.take } : {}) })])
  return { desks: await deskOf(rets, context), context }
}
export async function deskById(id: string, context?: DeskContext): Promise<{ desk: Desk; context: DeskContext } | null> {
  const read = await readDesk({ id }, { context })
  return read.desks[0] ? { desk: read.desks[0], context: read.context } : null
}
