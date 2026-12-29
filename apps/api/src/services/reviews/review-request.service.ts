/**
 * Asking a buyer for a review BY HAND — the Orders page's "Request review" (one order) and "Request reviews" (the
 * bulk bar), and Claude's `request-review` — through the ONE sender (Owner, 2026-10-27; audit A1, B12, E4, E5).
 *
 * None of them calls Amazon or sends an e-mail itself any more. Each:
 *   1. is held, with nothing written, while sending is paused on Reviews › Requests or a run is going on;
 *   2. checks the order in words (`orderAskPlan`): delivered, not cancelled, no open return, no refund; Amazon 5–30
 *      days after ITS delivery date (Nexus first tries on day 4 of its own estimate, as the queue does); Shopify needs
 *      a buyer e-mail; one request per order. An eBay order is held, with nothing written: Nexus e-mails no eBay buyer
 *      (Owner, 2026-10-27 — eBay asks its buyers for feedback itself);
 *   3. queues the order's request due now — a request already waiting is made due; a request that was not asked is
 *      allowed again only where "Allow again" would allow it; a new one is made as the scheduler makes it, by the
 *      rule that decides the order (its "Skip when" holds it, its "How was it?" check goes first). An order a running
 *      timing test holds out (Reviews PR J) is held, with nothing written: asking it would spoil the test's result —
 *      the same as "Allow again" of its not-asked row;
 *   4. runs the sender for exactly those requests (`runReviewQueueNow({ onlyIds })`, as "Send now" does) and answers
 *      what happened to each, in words (`reasonOf`): Amazon accepted, our e-mail went out, "How was it?" sent first,
 *      sending switched off on this server, …
 * Two of these at once never ask a buyer twice: a request is made due only as it was read (a run that took it meanwhile changed it), and
 * the sender itself takes each request before it writes (`runReviewMailerOnce`).
 *
 * How strict a way in is (`AskWay`): `page` = the Orders page, where an open chat only makes the request wait. `one` and `many` = Claude's
 * `request-review` and `request-reviews`: a chat that nobody answered holds the order, and nothing is written. `many` is the strictest: one
 * buyer is asked once, what a person took out stays out, and a channel whose sending is off is left out with the reason.
 *
 * So Shopify buyers get the rules' review e-mail instead of a permanent "skipped", and the pause switch, the
 * rule's check and the do-not-email list apply to every way in.
 *
 * `suppressReviewRequestsForRefund` (a refund in Nexus stops the order's waiting requests) lives here too.
 */

import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { amazonMarketplaceIdFor } from './amazon-solicitations.service.js'
import {
  AMAZON_FIRST_DAY,
  AMAZON_LAST_DAY,
  ASKED_CHANNELS,
  ANSWERED_WORDS,
  EBAY_ASKS_WORDS,
  EXCLUSION_REASON,
  HOLDOUT_HELD,
  OWN_LAST_DAY,
  QUEUE_STATUS_WORDS,
  REASON_FACET_WORDS,
  TOO_LATE_WORDS,
  allowAgainHeldFor,
  chatHoldsWords,
  ownMailTooLate,
  queueStatusOf,
  reasonOf,
  sendNowHeldFor,
  shortDate,
  stopBeforeSend,
  type HeldFacts,
} from './review-queue-words.js'
import { ALLOW_AGAIN_DATA, runReviewQueueNow, sendHeldNow } from './review-queue.service.js'
import {
  ASKED_BUYER_DAYS,
  buyerAskedIn,
  buyersAskedSince,
  createScheduledRequest,
  decideRuleForOrder,
  groupForOrder,
  matchableOrderOf,
  requestsOfBuyers,
  runningTestsWithRules,
  sameBuyer,
} from './review-scheduler.service.js'
import { HOLDOUT_CODE } from './review-timing-test-math.js'
import { timezoneForMarketplace } from './review-timing.service.js'
import { mailsHeldWords, mailsLeave } from '../email/transport.js'
import { WITH_THE_BUYER } from '../messages/thread-rules.js'
import { buyerLanguageOf, type BuyerLanguage } from '../outside/buyer-language.js'
import { deliveryIsEstimate } from './review-request-timeline.js'

/** Returns in these states suppress a review request. */
export const ACTIVE_RETURN_STATUSES = ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING'] as const
/** Review requests that have not gone out yet (a FAILED one is retried by the mailer). */
export const PENDING_REVIEW_REQUEST_STATUSES = ['ELIGIBLE', 'SCHEDULED', 'FAILED'] as const
/** Orders one bulk "Request reviews" may ask at once. */
const ASK_MAX_ORDERS = 200

/**
 * A return of this order was refunded in Nexus: its review requests that have not gone out are suppressed (2026-10-02;
 * a refunded buyer is not asked for a review). Called by every refund path once the return is REFUNDED.
 */
export async function suppressReviewRequestsForRefund(orderId: string, rmaNumber: string | null): Promise<number> {
  const suppressed = await prisma.reviewRequest.updateMany({
    where: { orderId, status: { in: [...PENDING_REVIEW_REQUEST_STATUSES] } },
    data: { status: 'SUPPRESSED', suppressedReason: `Order refunded in Nexus${rmaNumber ? ` (return ${rmaNumber})` : ''} — no review is asked for`, nextRetryAt: null },
  })
  return suppressed.count
}
const DAY_MS = 24 * 60 * 60 * 1000

/** Live or a dry run, as Amazon's request goes from this server (the words never name a setting). */
export function amazonSolicitationMode(): 'live' | 'dry run' {
  return process.env.NEXUS_ENABLE_AMAZON_SOLICITATIONS === 'true' ? 'live' : 'dry run'
}

/** Live or a dry run, as our review e-mail goes for this business. */
export async function reviewEmailMode(): Promise<'live' | 'dry run'> {
  return (await mailsLeave()) ? 'live' : 'dry run'
}

// ── The plan for one order (pure) ───────────────────────────────────────────────────────────────────────────────

/** What the plan reads of an order. */
export interface AskOrderFacts {
  id: string
  channel: string
  channelOrderId: string | null
  marketplace: string | null
  deliveredAt: Date | null
  customerEmail: string | null
  hasOpenReturn: boolean
  hasRefund: boolean
  isCancelled: boolean
}

/** What asking does with one order: hold it (words), make its waiting request due, allow a not-asked one again, or make one. */
export type AskPlan =
  | { kind: 'held'; words: string }
  | { kind: 'due'; requestId: string }
  | { kind: 'again'; requestId: string }
  | { kind: 'create' }

const WAITING = new Set<string>(PENDING_REVIEW_REQUEST_STATUSES)
const NOT_ASKED = new Set(['SKIPPED', 'SUPPRESSED'])

/** Why this order cannot be asked now (words), or the step that asks it. Pure. */
export function orderAskPlan(order: AskOrderFacts, existing: (HeldFacts & { id: string }) | null, now: Date): AskPlan {
  const held = (words: string): AskPlan => ({ kind: 'held', words })
  const channel = order.channel.toUpperCase()
  // Nexus e-mails no eBay buyer (Owner, 2026-10-27): the same words as the queue's, held, nothing written.
  if (channel === 'EBAY') return held(`${EBAY_ASKS_WORDS}.`)
  if (!ASKED_CHANNELS.includes(channel)) return held('Nexus asks for reviews only on Amazon and Shopify orders.')
  if (order.isCancelled) return held('The order is cancelled — no review is asked for.')
  if (!order.deliveredAt) return held('Not delivered yet — a review is asked for after delivery.')
  if (order.hasOpenReturn) return held('A return is open — no review is asked for.')
  if (order.hasRefund) return held('The order was refunded — refunded buyers are not asked.')
  if (channel === 'AMAZON') {
    const day = (now.getTime() - order.deliveredAt.getTime()) / DAY_MS
    if (day < AMAZON_FIRST_DAY) {
      const first = new Date(order.deliveredAt.getTime() + AMAZON_FIRST_DAY * DAY_MS)
      return held(`Too early: Amazon allows a request 5–30 days after its delivery date. Nexus first tries on day ${AMAZON_FIRST_DAY} of its own delivery date (${shortDate(first, timezoneForMarketplace(order.marketplace))}).`)
    }
    if (day > AMAZON_LAST_DAY) return held('Past Amazon’s day 30 — too late to ask.')
    if (!order.channelOrderId) return held('The order has no Amazon order number.')
    if (!amazonMarketplaceIdFor(order.marketplace)) return held('Nexus does not know this order’s Amazon market.')
  } else if (!(order.customerEmail ?? '').trim()) {
    return held('The order has no buyer e-mail, so our review e-mail cannot go.')
  }
  if (!existing) return { kind: 'create' }
  if (existing.status === 'SENT' || WAITING.has(existing.status)) {
    const why = sendNowHeldFor(existing, now)
    return why ? held(why) : { kind: 'due', requestId: existing.id }
  }
  if (NOT_ASKED.has(existing.status)) {
    const why = allowAgainHeldFor({ ...existing, hasOpenReturn: order.hasOpenReturn, hasRefund: order.hasRefund, isCancelled: order.isCancelled }, now)
    return why ? held(`Not asked before (${reasonOf(existing, now).words}): ${why}.`) : { kind: 'again', requestId: existing.id }
  }
  return held('This order’s request is in a state Nexus cannot send from.')
}

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────

const ORDER_SELECT = {
  id: true, channel: true, channelOrderId: true, marketplace: true, deliveredAt: true, deliveredAtSource: true, customerEmail: true, customerId: true,
  status: true, cancelledAt: true, deletedAt: true, totalPrice: true, fulfillmentMethod: true, shippingAddress: true, shippingAddressOverride: true,
  returns: { select: { status: true, refundStatus: true } },
  buyerThreads: { where: WITH_THE_BUYER, select: { topic: true, state: true } },
  financialTransactions: { where: { transactionType: 'Refund' }, select: { id: true } },
  items: { take: 1, select: { product: { select: { productType: true } } } },
  reviewRequests: {
    select: {
      id: true, channel: true, marketplace: true, status: true, scheduledFor: true, sentAt: true, providerResponseCode: true,
      errorMessage: true, suppressedReason: true, attemptCount: true, lastAttemptAt: true, nextRetryAt: true,
      sentimentCheck: { select: { sentimentEmailSentAt: true, response: true } },
      rule: { select: { id: true, name: true, sendDelayDays: true, useSentimentDiversion: true } },
    },
  },
} as const

type OrderRow = Awaited<ReturnType<typeof readOrders>>[number]

async function readOrders(ids: string[]) {
  return prisma.order.findMany({ where: { id: { in: ids }, deletedAt: null }, select: ORDER_SELECT })
}

function factsOfOrder(o: OrderRow): AskOrderFacts {
  // What the sender asks again right before it writes: held here in words, before anything is made.
  const stop = stopBeforeSend(o)
  return {
    id: o.id, channel: o.channel, channelOrderId: o.channelOrderId, marketplace: o.marketplace, deliveredAt: o.deliveredAt,
    customerEmail: o.customerEmail,
    hasOpenReturn: stop === 'has_active_return' || o.returns.some((r) => (ACTIVE_RETURN_STATUSES as readonly string[]).includes(r.status)),
    hasRefund: stop === 'has_refund',
    isCancelled: stop === 'is_cancelled',
  }
}

/** The order's request on its own channel, or none. */
const requestOf = (o: OrderRow) => o.reviewRequests.find((x) => x.channel === o.channel) ?? null

function existingOf(o: OrderRow): (HeldFacts & { id: string }) | null {
  const r = requestOf(o)
  if (!r) return null
  return {
    id: r.id, status: r.status, channel: r.channel, marketplace: r.marketplace ?? o.marketplace, scheduledFor: r.scheduledFor,
    sentAt: r.sentAt, providerResponseCode: r.providerResponseCode, errorMessage: r.errorMessage, suppressedReason: r.suppressedReason,
    attemptCount: r.attemptCount, lastAttemptAt: r.lastAttemptAt, nextRetryAt: r.nextRetryAt, deliveredAt: o.deliveredAt,
    customerEmail: o.customerEmail, sentimentCheck: r.sentimentCheck,
  }
}

/** One order's answer: what happened, in words. `requestId` is set once a request exists. */
export interface OrderAskResult {
  orderId: string
  channelOrderId: string | null
  channel: string | null
  requestId: string | null
  /** sent = Amazon accepted / our e-mail went out; waiting = queued (a "How was it?" check went first, Amazon said too early…); not_sent = recorded as not asked (e.g. sending switched off on this server); failed = it failed (tries again where it can); held = nothing was done. */
  outcome: 'sent' | 'waiting' | 'not_sent' | 'failed' | 'held'
  words: string
}

export interface AskAnswer {
  results: OrderAskResult[]
  counts: Record<OrderAskResult['outcome'], number>
}

const count = (results: OrderAskResult[]): AskAnswer['counts'] => {
  const c = { sent: 0, waiting: 0, not_sent: 0, failed: 0, held: 0 }
  for (const r of results) c[r.outcome] += 1
  return c
}

/** Parse the order ids (distinct, non-empty, at most ASK_MAX_ORDERS). */
export function parseAskIds(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : []
  const ids = [...new Set(list.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean))]
  if (ids.length === 0) throw Object.assign(new Error('Pick at least one order (orderIds).'), { statusCode: 400 })
  if (ids.length > ASK_MAX_ORDERS) throw Object.assign(new Error(`At most ${ASK_MAX_ORDERS} orders at once.`), { statusCode: 400 })
  return ids
}

/** Which way asks (see the head): `page` the Orders page, `one` and `many` Claude's two tools. */
export type AskWay = 'page' | 'one' | 'many'
interface AskRule { id: string; name: string; useSentimentDiversion: boolean; sendDelayDays: number | null }
interface Planned { plan: AskPlan; rule: AskRule | null }

const ruleOf = (r: { id: string; name: string; useSentimentDiversion?: boolean | null; sendDelayDays?: number | null } | null | undefined): AskRule | null =>
  (r ? { id: r.id, name: r.name, useSentimentDiversion: r.useSentimentDiversion === true, sendDelayDays: r.sendDelayDays ?? null } : null)

/** Why a request that was not asked stays so when MANY are asked at once: somebody, or the buyer, said no. One order alone can still be asked. */
const SAID_NO: Record<string, string> = {
  SKIPPED_BY_HAND: 'A person took this order out — ask for it alone if you want it after all.',
  DIVERTED_NEGATIVE: 'The buyer answered “How was it?” unhappily.',
  NO_RESPONSE_NO_FALLBACK: 'No answer to “How was it?” — the rule does not ask then.',
}

/** What asking does with each of these orders, read now; nothing is written. */
async function planAsks(orders: OrderRow[], now: Date, way: AskWay): Promise<Map<string, Planned>> {
  const out = new Map<string, Planned>()
  const hold = (o: OrderRow, words: string) => out.set(o.id, { plan: { kind: 'held', words }, rule: out.get(o.id)?.rule ?? null })
  const going = (...kinds: AskPlan['kind'][]) => orders.filter((o) => { const kind = out.get(o.id)!.plan.kind; return kinds.length ? kinds.includes(kind) : kind !== 'held' })
  for (const o of orders) out.set(o.id, { plan: orderAskPlan(factsOfOrder(o), existingOf(o), now), rule: ruleOf(requestOf(o)?.rule) })

  if (way !== 'page') {
    const [amazonOff, mailOff] = way === 'many' ? [amazonSolicitationMode() !== 'live', await mailsHeldWords()] : [false, null]
    for (const o of going()) {
      const request = requestOf(o)
      const no = way === 'many' ? SAID_NO[request?.providerResponseCode ?? ''] : undefined
      const chat = chatHoldsWords(o.buyerThreads)
      if (o.channel === 'AMAZON' && amazonOff) hold(o, 'Sending to Amazon is switched off on this server.')
      else if (o.channel !== 'AMAZON' && mailOff) hold(o, `No mail can leave now: ${mailOff}`)
      else if (chat) hold(o, chat)
      else if (request && NOT_ASKED.has(request.status) && no) hold(o, no)
      else if (o.channel !== 'AMAZON' && request?.sentimentCheck && request.sentimentCheck.response !== 'NONE') hold(o, `${ANSWERED_WORDS}.`)
    }
  }

  const undecided = going(...(way === 'many' ? ['create', 'again'] as const : ['create'] as const))
  const decided = await decideFor(undecided)
  for (const o of undecided) {
    const d = decided.get(o.id)!
    const { plan, rule } = out.get(o.id)!
    if (d.held) hold(o, d.held)
    else if (plan.kind === 'create') out.set(o.id, { plan, rule: ruleOf(d.rule) })
    else out.set(o.id, { plan, rule })
  }
  if (way === 'page') return out

  // The sender ends our own mail after its last day, whoever pressed for it.
  for (const o of going()) if (o.channel !== 'AMAZON' && ownMailTooLate(o.deliveredAt, out.get(o.id)!.rule?.sendDelayDays, now)) hold(o, `${TOO_LATE_WORDS}.`)
  if (way === 'many') await askEachBuyerOnce(going(), now, hold)
  return out
}

/** Many at once: a buyer who was asked for another order in 90 days, or who will be, is not asked again; of two orders here the first one goes. */
async function askEachBuyerOnce(orders: OrderRow[], now: Date, hold: (o: OrderRow, words: string) => void): Promise<void> {
  if (orders.length === 0) return
  const rows = await requestsOfBuyers(orders, new Date(now.getTime() - ASKED_BUYER_DAYS * DAY_MS))
  const here = new Set(orders.map((o) => o.id))
  const go: OrderRow[] = []
  for (const o of orders) {
    // A request that waits for another order of this very list goes now or stays out here: it is no second question.
    const other = rows.find((r) => r.orderId !== o.id && sameBuyer(r.order, o) && (r.status === 'SENT' || !here.has(r.orderId)))
    if (other) hold(o, other.status === 'SENT' ? `This buyer was asked for another order in the last ${ASKED_BUYER_DAYS} days.` : 'This buyer is asked for another order already: that request waits for its day.')
    else if (go.some((one) => sameBuyer(one, o))) hold(o, 'Another order of the same buyer is in this list — a buyer is asked once.')
    else go.push(o)
  }
}

/** What `orderAskPlan` says for one order, read now (no write): Claude's `request-review` preview. An open chat holds it (AskWay `one`). */
export async function askPreview(orderId: string, now = new Date()): Promise<{ order: OrderRow; plan: AskPlan; rule: { id: string; name: string; useSentimentDiversion: boolean } | null } | null> {
  const [order] = await readOrders([orderId])
  if (!order) return null
  const { plan, rule } = (await planAsks([order], now, 'one')).get(order.id)!
  return { order, plan, rule: plan.kind === 'create' ? rule : null }
}

/** One order for a list of many: can its buyer be asked now, since when and until when, and why not. No name, address or word of the buyer. */
export interface AskLine {
  orderId: string
  order: string | null
  channel: string
  market: string | null
  deliveredAt: Date | null
  /** The day of the delivery is counted, not told by the carrier or the channel. */
  estimate: boolean
  goes: boolean
  why: string | null
  /** The first and the last day this order can be asked. */
  from: Date | null
  until: Date | null
  /** Nexus asks by itself on this day; null = it does not. */
  planned: Date | null
  /** The order's request as it stands ("Sent", "Our email went out"); null = Nexus made none. */
  request: { state: string; words: string; sentAt: Date | null } | null
  /** "How was it?" goes out first, the request after the answer. */
  checkFirst: boolean
  rule: { id: string; name: string } | null
  /** The language of our own mail (the review mail, or "How was it?"); null = only Amazon writes. */
  language: BuyerLanguage | null
}

const day = (from: Date | null, days: number): Date | null => (from ? new Date(from.getTime() + days * DAY_MS) : null)

/** The lines of these orders (ids of Nexus, or numbers of the channel), in the order they were named, and what was not found. */
export async function askLines(refs: readonly string[], now = new Date()): Promise<{ lines: AskLine[]; notFound: string[] }> {
  const list = [...new Set(refs)]
  const numbered = await prisma.order.findMany({ where: { deletedAt: null, OR: [{ id: { in: list } }, { channelOrderId: { in: list } }] }, select: { id: true, channelOrderId: true } })
  const idOf = (ref: string) => numbered.find((o) => o.id === ref || o.channelOrderId === ref)?.id ?? null
  const ids = [...new Set(list.map(idOf).filter((id): id is string => !!id))]
  const byId = new Map((await readOrders(ids)).map((o) => [o.id, o]))
  // In the order of the list: of two orders of one buyer the first one goes, today and when the request runs.
  const orders = ids.map((id) => byId.get(id)).filter((o): o is OrderRow => !!o)
  const planned = await planAsks(orders, now, 'many')
  const lines = orders.map((o): AskLine => {
    const { plan, rule } = planned.get(o.id)!
    const request = requestOf(o)
    const amazon = o.channel === 'AMAZON'
    const existing = existingOf(o)
    const waits = !!request && WAITING.has(request.status) ? (request.status === 'FAILED' ? request.nextRetryAt : request.scheduledFor) : null
    const checkFirst = plan.kind !== 'held' && !!(o.customerEmail ?? '').trim() && (request?.sentimentCheck ? !request.sentimentCheck.sentimentEmailSentAt : plan.kind === 'create' && !!rule?.useSentimentDiversion)
    return {
      orderId: o.id, order: o.channelOrderId, channel: o.channel, market: o.marketplace,
      deliveredAt: o.deliveredAt, estimate: !!o.deliveredAt && deliveryIsEstimate(o.deliveredAtSource),
      goes: plan.kind !== 'held', why: plan.kind === 'held' ? plan.words : null,
      from: amazon ? day(o.deliveredAt, AMAZON_FIRST_DAY) : o.deliveredAt,
      until: amazon ? day(o.deliveredAt, AMAZON_LAST_DAY) : day(o.deliveredAt, Math.max(OWN_LAST_DAY, (rule?.sendDelayDays ?? 0) + 14)),
      planned: waits,
      request: existing ? { state: QUEUE_STATUS_WORDS[queueStatusOf(existing, now)], words: reasonOf(existing, now).words, sentAt: existing.sentAt ?? null } : null,
      checkFirst,
      rule: rule ? { id: rule.id, name: rule.name } : null,
      language: amazon && !checkFirst ? null : buyerLanguageOf(o),
    }
  })
  return { lines, notFound: list.filter((ref) => { const id = idOf(ref); return !id || !byId.has(id) }) }
}

/** What "all that can be asked" looks at. Dates are of the delivery. */
export interface AskScope { channel?: string; market?: string; deliveredFrom?: Date; deliveredTo?: Date; /** Also those that Nexus asks by itself later. */ alsoPlanned?: boolean }
/**
 * The delivered orders whose buyer nobody asked, and that no request of Nexus waits for: the one whose last day comes first stands first.
 * Whether each one can be asked, `askLines` says.
 */
export async function ordersNobodyAsked(scope: AskScope, take: number, now = new Date()): Promise<{ ids: string[]; more: boolean }> {
  const channels = scope.channel ? [scope.channel.toUpperCase()].filter((c) => ASKED_CHANNELS.includes(c)) : [...ASKED_CHANNELS]
  const window = (channel: string) => {
    const oldest = day(now, -(channel === 'AMAZON' ? AMAZON_LAST_DAY : OWN_LAST_DAY + 14))!
    const newest = channel === 'AMAZON' ? day(now, -AMAZON_FIRST_DAY)! : now
    return { gte: scope.deliveredFrom && scope.deliveredFrom > oldest ? scope.deliveredFrom : oldest, lte: scope.deliveredTo && scope.deliveredTo < newest ? scope.deliveredTo : newest }
  }
  const waits: Prisma.ReviewRequestWhereInput[] = scope.alsoPlanned ? [] : [{ status: { in: ['SCHEDULED', 'ELIGIBLE'] } }, { status: 'FAILED', nextRetryAt: { not: null } }]
  const rows = channels.length === 0 ? [] : await prisma.order.findMany({
    where: {
      deletedAt: null,
      ...(scope.market ? { marketplace: scope.market.toUpperCase() } : {}),
      OR: channels.map((channel) => ({ channel: channel as 'AMAZON', deliveredAt: window(channel) })),
      reviewRequests: { none: { OR: [{ status: 'SENT' }, ...waits] } },
    },
    select: { id: true },
    orderBy: [{ deliveredAt: 'asc' }, { id: 'asc' }],
    take: take + 1,
  })
  return { ids: rows.slice(0, take).map((r) => r.id), more: rows.length > take }
}

/**
 * The deciding rule of each order to be made (the scheduler's choice), and the words when that rule skips it — or when
 * a running timing test puts the order in its holdout (PR J: held, never asked; the scheduler records it as not asked).
 */
async function decideFor(orders: OrderRow[]): Promise<Map<string, { rule: any | null; held: string | null }>> {
  const out = new Map<string, { rule: any | null; held: string | null }>()
  if (orders.length === 0) return out
  const rules = await prisma.reviewRule.findMany({ where: { isActive: true } })
  const asked = rules.some((r) => (r.exclusions ?? []).includes('asked_buyer_90d'))
    ? await buyersAskedSince(orders, new Date(Date.now() - ASKED_BUYER_DAYS * DAY_MS))
    : null
  const { tests, rulesById } = await runningTestsWithRules(rules)
  for (const o of orders) {
    const recently = asked ? buyerAskedIn(asked, { customerId: o.customerId, customerEmail: o.customerEmail }) : false
    const matchable = matchableOrderOf(o, recently)
    const { rule, skip } = decideRuleForOrder(rules, matchable)
    let held = rule && skip ? `The rule “${rule.name}” skips this order: ${REASON_FACET_WORDS[EXCLUSION_REASON[skip] ?? 'rule_skips'].toLowerCase()}.` : null
    if (!held && tests.length) {
      const group = groupForOrder(tests, { id: o.id, channel: o.channel, channelOrderId: o.channelOrderId, marketplace: o.marketplace, productType: matchable.productType }, rule, rulesById)
      if (group?.arm.holdout) held = `${HOLDOUT_HELD}.`
    }
    out.set(o.id, { rule, held })
  }
  return out
}

/**
 * Ask these orders' buyers for a review now, through the one sender. Held (nothing written) while sending is paused
 * or a run is going on. Answers each order in words.
 */
export async function askForReviews(orderIdsRaw: unknown, now = new Date(), way: AskWay = 'page'): Promise<AskAnswer> {
  const ids = parseAskIds(orderIdsRaw)
  const byId = new Map((await readOrders(ids)).map((o) => [o.id, o]))
  const orders = ids.map((id) => byId.get(id)).filter((o): o is OrderRow => !!o)
  const results = new Map<string, OrderAskResult>()
  const base = (id: string): Omit<OrderAskResult, 'outcome' | 'words' | 'requestId'> => {
    const o = byId.get(id)
    return { orderId: id, channelOrderId: o?.channelOrderId ?? null, channel: o?.channel ?? null }
  }
  const hold = (id: string, words: string, requestId: string | null = null) => results.set(id, { ...base(id), requestId, outcome: 'held', words })

  const planned = await planAsks(orders, now, way)
  // Asked after the read, never before it: a run that took one of these requests before the read still goes on (held here) or is over
  // (then the read says SENT); one that takes it after the read changes it, and `asRead` below finds nothing.
  const blocked = await sendHeldNow(now)
  if (blocked) {
    for (const id of ids) hold(id, `${blocked.replace(/\.$/, '')}. Nothing was sent.`)
    const list = ids.map((id) => results.get(id)!)
    return { results: list, counts: count(list) }
  }

  const requestIds = new Map<string, string>()
  const MOVED = 'The request changed meanwhile — open the order again.'
  for (const id of ids) {
    const o = byId.get(id)
    if (!o) { hold(id, 'Order not found.'); continue }
    const { plan, rule } = planned.get(id)!
    if (plan.kind === 'held') hold(id, plan.words)
    else if (plan.kind === 'create') {
      try {
        requestIds.set(id, (await createScheduledRequest(o, rule, now)).id)
      } catch (err) {
        // One request per order: somebody else made it a moment ago.
        if ((err as { code?: string }).code !== 'P2002') throw err
        hold(id, MOVED)
      }
    } else if (plan.kind === 'due') {
      const read = requestOf(o)!
      const asRead = { scheduledFor: read.scheduledFor, attemptCount: read.attemptCount }
      const done = await prisma.reviewRequest.updateMany({
        where: { id: plan.requestId, status: { in: [...PENDING_REVIEW_REQUEST_STATUSES] }, ...asRead },
        data: { status: 'SCHEDULED', scheduledFor: now, nextRetryAt: null },
      })
      if (done.count === 0) hold(id, MOVED, plan.requestId)
      else requestIds.set(id, plan.requestId)
    } else {
      const done = await prisma.reviewRequest.updateMany({
        // A timing test's holdout row is never put back (PR J), even if it changed after the plan was read.
        where: { id: plan.requestId, status: { in: ['SKIPPED', 'SUPPRESSED'] }, OR: [{ providerResponseCode: null }, { providerResponseCode: { not: HOLDOUT_CODE } }] },
        data: { ...ALLOW_AGAIN_DATA, scheduledFor: now },
      })
      if (done.count === 0) hold(id, MOVED, plan.requestId)
      else requestIds.set(id, plan.requestId)
    }
  }

  const onlyIds = [...requestIds.values()]
  if (onlyIds.length > 0) {
    const ran = await runReviewQueueNow({ onlyIds }, now)
    if ('held' in ran) {
      for (const [orderId, requestId] of requestIds) hold(orderId, `${ran.held.replace(/\.$/, '')}. It is queued and goes at the next run.`, requestId)
    } else {
      const rows = await prisma.reviewRequest.findMany({
        where: { id: { in: onlyIds } },
        select: {
          id: true, status: true, channel: true, marketplace: true, scheduledFor: true, sentAt: true, providerResponseCode: true,
          errorMessage: true, suppressedReason: true, attemptCount: true, lastAttemptAt: true, nextRetryAt: true,
          sentimentCheck: { select: { sentimentEmailSentAt: true, response: true } },
          order: { select: { deliveredAt: true } },
        },
      })
      const rowById = new Map(rows.map((r) => [r.id, r]))
      const after = new Date()
      for (const [orderId, requestId] of requestIds) {
        const r = rowById.get(requestId)
        if (!r) { hold(orderId, 'The request could not be read back — open the order again.', requestId); continue }
        const facts: HeldFacts = { ...r, deliveredAt: r.order.deliveredAt }
        const { words } = reasonOf(facts, after)
        const outcome: OrderAskResult['outcome'] = r.status === 'SENT' ? 'sent'
          : r.status === 'FAILED' ? 'failed'
            : r.status === 'SKIPPED' || r.status === 'SUPPRESSED' ? 'not_sent' : 'waiting'
        results.set(orderId, { ...base(orderId), requestId, outcome, words })
      }
    }
  }
  const list = ids.map((id) => results.get(id)!)
  return { results: list, counts: count(list) }
}

/** The bulk answer in one line ("3 sent, 1 waiting, 2 held"). */
export function askSummaryWords(counts: AskAnswer['counts']): string {
  const parts: string[] = []
  if (counts.sent) parts.push(`${counts.sent} sent`)
  if (counts.waiting) parts.push(`${counts.waiting} waiting`)
  if (counts.not_sent) parts.push(`${counts.not_sent} not sent`)
  if (counts.failed) parts.push(`${counts.failed} failed`)
  if (counts.held) parts.push(`${counts.held} held`)
  return parts.join(', ') || 'Nothing to ask'
}
