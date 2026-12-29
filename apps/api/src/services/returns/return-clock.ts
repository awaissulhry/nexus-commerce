/**
 * The clocks of a return, in one pure function: the list, the command center, the notice, Claude's report and the pages
 * read the same answer. Each clock has its source rule beside it (research of 24 December 2026). The texts say dates
 * and what the channel does; they give no legal advice.
 *
 *   law_refund          14 days after the buyer told us (Directive 2011/83/EU art. 13; the days come from the return
 *                       policy). The seller may wait for the goods or for the proof of sending: `goods` says them apart.
 *   amazon_auto_refund  4 CALENDAR days after the parcel arrived, an order we ship (Amazon's notice of 26 January 2026):
 *                       then Amazon refunds the buyer in full by itself.
 *   ebay_answer         eBay's own date when it gave one, else 3 business days after the request.
 *   ebay_refund         eBay's own date when it gave one, else 2 business days after the parcel arrived.
 *   etsy_answer         48 hours after the request (Etsy: then the buyer may open a case).
 *   amazon_answer       24 hours after the request, an order we ship: only what stands outside Amazon's own days comes to us
 *                       (Amazon says yes to the others by itself). Then the buyer can open an A-to-z claim.
 *
 * Business days leave out Saturday and Sunday (UTC); public holidays are not known here, so a date can be early, never late.
 */
import { GOODS_NOT_HERE, MONEY_JOB, type Goods, type Money } from './return-facts.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** From this many days before its end a clock is "soon". */
export const SOON_DAYS = 3

export type ClockCode = 'law_refund' | 'amazon_auto_refund' | 'ebay_answer' | 'ebay_refund' | 'etsy_answer' | 'amazon_answer'

export interface ReturnDue {
  code: ClockCode
  /** What has to be done by then. */
  job: 'answer' | 'refund'
  /** The end, ISO. */
  at: string
  startedAt: string
  why: string
  lateMeans: string
  /** Whole days left; once late, minus the whole days late (at least -1: the first day late counts as one). */
  daysLeft: number
  state: 'later' | 'soon' | 'late'
}

export interface ClockInput {
  channel: string
  isFbaReturn: boolean
  goods: Goods
  money: Money
  /** The day the buyer told us. */
  toldAt: Date
  receivedAt: Date | null
  /** The channel's own date for our next step (eBay). */
  channelRespondBy?: Date | null
  /** Days to refund after the request, from the return policy (14 without one). */
  refundDays: number
}

export function addBusinessDays(from: Date, days: number): Date {
  const at = new Date(from)
  for (let left = days; left > 0;) {
    at.setUTCDate(at.getUTCDate() + 1)
    if (at.getUTCDay() !== 0 && at.getUTCDay() !== 6) left--
  }
  return at
}

const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(d)

/** Every clock that runs for this return now, the one that ends first in front. */
export function returnClocks(input: ClockInput, now: Date = new Date()): ReturnDue[] {
  if (input.isFbaReturn || !(MONEY_JOB as readonly string[]).includes(input.money)) return []
  const clocks: ReturnDue[] = []
  const add = (code: ClockCode, job: ReturnDue['job'], startedAt: Date, at: Date, why: string, lateMeans: string) => {
    const left = at.getTime() - now.getTime()
    const daysLeft = left >= 0 ? Math.floor(left / DAY) : -Math.max(1, Math.floor(-left / DAY))
    clocks.push({ code, job, at: at.toISOString(), startedAt: startedAt.toISOString(), why, lateMeans, daysLeft, state: left < 0 ? 'late' : daysLeft <= SOON_DAYS ? 'soon' : 'later' })
  }
  const { toldAt, receivedAt } = input
  const channel = input.channel.toUpperCase()
  const waitsForAnswer = input.goods === 'requested'
  const here = !(GOODS_NOT_HERE as readonly string[]).includes(input.goods) && input.goods !== 'none'

  add('law_refund', 'refund', toldAt, new Date(toldAt.getTime() + input.refundDays * DAY),
    `Refund within ${input.refundDays} days after the buyer told us (${day(toldAt)}).`, `The refund is later than ${input.refundDays} days after the request.`)
  if (channel === 'AMAZON' && receivedAt) {
    add('amazon_auto_refund', 'refund', receivedAt, new Date(receivedAt.getTime() + 4 * DAY),
      `Amazon refunds by itself 4 days after the parcel arrived (${day(receivedAt)}).`, 'Amazon pays the buyer the full amount, also for worn or damaged goods.')
  }
  if (channel === 'AMAZON' && waitsForAnswer) {
    add('amazon_answer', 'answer', toldAt, new Date(toldAt.getTime() + 24 * HOUR),
      `Amazon wants an answer 24 hours after the request (${day(toldAt)}).`, 'The buyer can open an A-to-z claim.')
  }
  if (channel === 'EBAY' && waitsForAnswer) {
    add('ebay_answer', 'answer', toldAt, input.channelRespondBy ?? addBusinessDays(toldAt, 3),
      `eBay wants an answer 3 working days after the request (${day(toldAt)}).`, 'The buyer can ask eBay to step in.')
  }
  if (channel === 'EBAY' && here && receivedAt) {
    add('ebay_refund', 'refund', receivedAt, input.channelRespondBy ?? addBusinessDays(receivedAt, 2),
      `eBay wants the refund 2 working days after the parcel arrived (${day(receivedAt)}).`, 'eBay can send the full refund by itself.')
  }
  if (channel === 'ETSY' && waitsForAnswer) {
    add('etsy_answer', 'answer', toldAt, new Date(toldAt.getTime() + 48 * HOUR),
      `The buyer waits for an answer since ${day(toldAt)} (48 hours).`, 'The buyer can open a case on Etsy.')
  }
  return clocks.sort((a, b) => a.at.localeCompare(b.at))
}

/** The clock that ends first, or null when nothing is due. */
export const returnDue = (input: ClockInput, now?: Date): ReturnDue | null => returnClocks(input, now)[0] ?? null
