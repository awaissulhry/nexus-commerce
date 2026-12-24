/**
 * A return tells two stories: where the goods are, and where the money is. `Return.status` holds only one word, so a
 * refund wrote over "restocked" and a restock wrote over "refunded". These two facts are worked out from the times of
 * the goods steps and from the refund rows; `status` keeps its old meaning beside them.
 *
 * One table per story: the same rules as a test on a loaded row (`goodsOf`, `moneyOf`) and as a database filter
 * (`goodsWhere`, `moneyWhere`), so a number can never disagree with the list it opens (return-facts.vitest.test.ts
 * holds the two together on a real database). The first rule that fits decides.
 */
import type { Prisma } from '@prisma/client'

export const GOODS = ['requested', 'approved', 'on_the_way', 'arrived', 'graded', 'in_stock', 'written_off', 'none'] as const
export type Goods = (typeof GOODS)[number]
export const MONEY = ['open', 'to_be_paid', 'unknown', 'failed', 'paid', 'swapped', 'none'] as const
export type Money = (typeof MONEY)[number]

export interface GoodsRow {
  status: string
  authorizedAt?: Date | null
  inTransitAt?: Date | null
  receivedAt?: Date | null
  inspectedAt?: Date | null
  restockedAt?: Date | null
  scrappedAt?: Date | null
}
export interface MoneyRow {
  status: string
  refundStatus: string
  isFbaReturn: boolean
  refunds: Array<{ channelStatus: string }>
  /** A person closed it without a payment. */
  closedAt?: Date | null
  /** Another size goes out in place of the money (ReturnSwap). */
  swaps?: Array<{ state: string }>
}

/** A swap in one of these states stands: no money goes back. */
export const SWAP_STANDS = ['KEPT', 'SENT'] as const

/** Refund rows that wait for a person to pay on the channel's own page (NOT_IMPLEMENTED: rows written before 24 December 2026). */
export const TO_BE_PAID_STATUSES = ['MANUAL_REQUIRED', 'NOT_IMPLEMENTED'] as const
/** Sent, no clear answer. A PENDING row is a send in progress, or one that died before its answer was written. */
export const NO_CLEAR_ANSWER_STATUSES = ['UNKNOWN', 'PENDING'] as const

/** True for every row, in words Prisma keeps: an empty filter inside OR is dropped. */
const EVERY: Prisma.ReturnWhereInput = { id: { not: '' } }

interface Rule<T, Row> { is: T; where: Prisma.ReturnWhereInput; test: (row: Row) => boolean }

const GOODS_RULES: Array<Rule<Goods, GoodsRow>> = [
  { is: 'written_off', where: { OR: [{ scrappedAt: { not: null } }, { status: 'SCRAPPED' }] }, test: (r) => !!r.scrappedAt || r.status === 'SCRAPPED' },
  { is: 'in_stock', where: { OR: [{ restockedAt: { not: null } }, { status: 'RESTOCKED' }] }, test: (r) => !!r.restockedAt || r.status === 'RESTOCKED' },
  { is: 'none', where: { status: 'REJECTED' }, test: (r) => r.status === 'REJECTED' },
  { is: 'graded', where: { OR: [{ inspectedAt: { not: null } }, { status: 'INSPECTING' }] }, test: (r) => !!r.inspectedAt || r.status === 'INSPECTING' },
  { is: 'arrived', where: { OR: [{ receivedAt: { not: null } }, { status: 'RECEIVED' }] }, test: (r) => !!r.receivedAt || r.status === 'RECEIVED' },
  { is: 'on_the_way', where: { OR: [{ inTransitAt: { not: null } }, { status: 'IN_TRANSIT' }] }, test: (r) => !!r.inTransitAt || r.status === 'IN_TRANSIT' },
  { is: 'approved', where: { OR: [{ authorizedAt: { not: null } }, { status: 'AUTHORIZED' }] }, test: (r) => !!r.authorizedAt || r.status === 'AUTHORIZED' },
  { is: 'requested', where: { status: 'REQUESTED' }, test: (r) => r.status === 'REQUESTED' },
  // Refunded, and nothing says that goods come back.
  { is: 'none', where: EVERY, test: () => true },
]

const MONEY_RULES: Array<Rule<Money, MoneyRow>> = [
  { is: 'paid', where: { refunds: { some: { channelStatus: 'POSTED' } } }, test: (r) => r.refunds.some((f) => f.channelStatus === 'POSTED') },
  // Amazon pays the buyer of an order it ships: never a money job of ours.
  { is: 'none', where: { isFbaReturn: true }, test: (r) => r.isFbaReturn },
  { is: 'unknown', where: { refunds: { some: { channelStatus: { in: [...NO_CLEAR_ANSWER_STATUSES] } } } }, test: (r) => r.refunds.some((f) => (NO_CLEAR_ANSWER_STATUSES as readonly string[]).includes(f.channelStatus)) },
  { is: 'to_be_paid', where: { refunds: { some: { channelStatus: { in: [...TO_BE_PAID_STATUSES] } } } }, test: (r) => r.refunds.some((f) => (TO_BE_PAID_STATUSES as readonly string[]).includes(f.channelStatus)) },
  { is: 'swapped', where: { swaps: { some: { state: { in: [...SWAP_STANDS] } } } }, test: (r) => !!r.swaps?.some((s) => (SWAP_STANDS as readonly string[]).includes(s.state)) },
  // Refunded at the channel before Nexus kept a refund row for it.
  { is: 'paid', where: { refundStatus: 'REFUNDED' }, test: (r) => r.refundStatus === 'REFUNDED' },
  { is: 'none', where: { OR: [{ status: 'REJECTED' }, { closedAt: { not: null } }] }, test: (r) => r.status === 'REJECTED' || !!r.closedAt },
  { is: 'failed', where: { refundStatus: 'CHANNEL_FAILED' }, test: (r) => r.refundStatus === 'CHANNEL_FAILED' },
  { is: 'open', where: EVERY, test: () => true },
]

const factOf = <T, Row>(rules: Array<Rule<T, Row>>, row: Row): T => rules.find((rule) => rule.test(row))!.is

/** The rows for which the first rule that fits says `wanted`. */
function whereOf<T, Row>(rules: Array<Rule<T, Row>>, wanted: readonly T[]): Prisma.ReturnWhereInput {
  const any: Prisma.ReturnWhereInput[] = []
  rules.forEach((rule, i) => {
    if (!wanted.includes(rule.is)) return
    // An earlier rule with a wanted answer needs no NOT: its rows are wanted too.
    const earlier = rules.slice(0, i).filter((r) => !wanted.includes(r.is)).map((r) => ({ NOT: r.where }))
    any.push({ AND: [rule.where, ...earlier] })
  })
  return { OR: any }
}

export const goodsOf = (row: GoodsRow): Goods => factOf(GOODS_RULES, row)
export const moneyOf = (row: MoneyRow): Money => factOf(MONEY_RULES, row)
export const goodsWhere = (...wanted: Goods[]): Prisma.ReturnWhereInput => whereOf(GOODS_RULES, wanted)
export const moneyWhere = (...wanted: Money[]): Prisma.ReturnWhereInput => whereOf(MONEY_RULES, wanted)

/** Money that is still a job of ours. */
export const MONEY_JOB = ['open', 'to_be_paid', 'unknown', 'failed'] as const
/** Goods that can still be received: not here yet, and not refused. */
export const GOODS_NOT_HERE = ['requested', 'approved', 'on_the_way'] as const

/** What the fact readers need of a return (Prisma select). */
export const FACT_SELECT = {
  status: true, refundStatus: true, isFbaReturn: true,
  authorizedAt: true, inTransitAt: true, receivedAt: true, inspectedAt: true, restockedAt: true, scrappedAt: true,
  refunds: { select: { channelStatus: true } }, closedAt: true, swaps: { select: { state: true } },
} satisfies Prisma.ReturnSelect

/**
 * The status after a goods step. A return whose money is paid keeps REFUNDED: readers outside Returns (reviews, reports)
 * know a refunded return only by that word, and the goods step has its own time.
 */
export const statusAfterGoods = <T extends string>(current: string, step: T): T | 'REFUNDED' => (current === 'REFUNDED' ? 'REFUNDED' : step)

/**
 * The goods times to keep before a refund writes REFUNDED over a status that held them (returns moved before the times
 * existed, and a return refunded before it was approved: paying it approves it).
 */
export function goodsTimesToKeep(row: GoodsRow & { updatedAt: Date }): Partial<Record<'authorizedAt' | 'inTransitAt' | 'receivedAt' | 'inspectedAt' | 'restockedAt' | 'scrappedAt', Date>> {
  const at = row.updatedAt
  switch (row.status) {
    case 'REQUESTED':
    case 'AUTHORIZED': return row.authorizedAt ? {} : { authorizedAt: at }
    case 'IN_TRANSIT': return row.inTransitAt ? {} : { inTransitAt: at }
    case 'RECEIVED': return row.receivedAt ? {} : { receivedAt: at }
    case 'INSPECTING': return row.inspectedAt ? {} : { inspectedAt: at }
    case 'RESTOCKED': return row.restockedAt ? {} : { restockedAt: at }
    case 'SCRAPPED': return row.scrappedAt ? {} : { scrappedAt: at }
    default: return {}
  }
}

/** Grades whose units may be sold as normal stock. */
export const SELLABLE_GRADES = ['NEW', 'LIKE_NEW', 'GOOD'] as const

/**
 * Why a returned item does not go into normal stock, or null when it does. Grade AND place decide: only Sellable with
 * grade New, Like new or Good. No place yet = the place its grade gives (inspectReturn writes it with the grade).
 */
export function notForStock(item: { conditionGrade: string | null; disposition: string | null; oddKind?: string | null }): string | null {
  if (item.oddKind) return 'another item was in the parcel'
  if (!item.conditionGrade) return 'not graded'
  if (!(SELLABLE_GRADES as readonly string[]).includes(item.conditionGrade)) return `grade ${words(item.conditionGrade)}`
  if (item.disposition && item.disposition !== 'SELLABLE') return `place ${words(item.disposition)}`
  return null
}

const WORDS: Record<string, string> = {
  NEW: 'New', LIKE_NEW: 'Like new', GOOD: 'Good', DAMAGED: 'Damaged', UNUSABLE: 'Unusable',
  SELLABLE: 'Sellable', SECOND_QUALITY: '2nd quality', REFURBISH: 'Refurbish', QUARANTINE: 'Quarantine', SCRAP: 'Scrap',
}
export const words = (code: string): string => WORDS[code] ?? code

/** A made-up label: the flag, or the number of the carrier's test client on labels made before the flag existed. */
export const labelIsTest = (row: { returnLabelIsTest?: boolean | null; returnTrackingNumber?: string | null }): boolean =>
  !!row.returnLabelIsTest || /^MOCK\d/.test(row.returnTrackingNumber ?? '')

const AMAZON_DESK: Record<string, string> = {
  UK: 'sellercentral.amazon.co.uk', GB: 'sellercentral.amazon.co.uk', US: 'sellercentral.amazon.com', CA: 'sellercentral.amazon.ca',
}

/** The page of the channel where a person sees and pays the refund of this order; null when Nexus knows none. */
export function channelMoneyPage(input: { channel: string; marketplace?: string | null; channelOrderId?: string | null }): { url: string; label: string } | null {
  const order = input.channelOrderId?.trim()
  switch (input.channel.toUpperCase()) {
    case 'AMAZON': {
      const desk = AMAZON_DESK[(input.marketplace ?? '').toUpperCase()] ?? 'sellercentral-europe.amazon.com'
      return { url: order ? `https://${desk}/orders-v3/order/${encodeURIComponent(order)}` : `https://${desk}/orders-v3`, label: 'Open in Seller Central' }
    }
    case 'EBAY':
      return order ? { url: `https://www.ebay.com/mesh/ord/details?orderid=${encodeURIComponent(order)}`, label: 'Open on eBay' } : null
    case 'ETSY':
      return { url: `https://www.etsy.com/your/orders/sold${order ? `?order_id=${encodeURIComponent(order)}` : ''}`, label: 'Open on Etsy' }
    default:
      return null
  }
}
