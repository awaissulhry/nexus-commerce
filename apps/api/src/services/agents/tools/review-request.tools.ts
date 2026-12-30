/**
 * Review requests for Claude: who was asked and who can be asked (`review-requests`), asking many at once (`request-reviews`), and the
 * rules behind it (`set-review-requests`, review-request-rules.tools.ts). One order alone is `request-review` (review-actions.tools.ts); a
 * timing test is `start-review-timing-test`.
 *
 * Everything goes through what the pages under Reviews › Requests use (services/reviews/**): the one sender, its pause, its rules. A request
 * cannot be taken back and a buyer is asked once, so `request-reviews` always waits for a person, whatever the business lets Claude do
 * alone, and an order that changed between the yes and the run stays out.
 *
 * No name, address or word of a buyer stands in an answer, a preview or a record here: ids, numbers, days, counts and our own words.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { MESSAGE_LANGUAGE_NAMES, type MessageLanguage } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import { buyerMailsByThemselves, mailsHeldWords } from '../../email/transport.js'
import { basisOf } from '../../automation/row-basis.js'
import { listReviewQueue, reviewEmailPreview, reviewSendingState, sendHeldNow } from '../../reviews/review-queue.service.js'
import type { QueueStatus } from '../../reviews/review-queue-words.js'
import { rateOf, ratePercent, readRateFacts, readRateRequests } from '../../reviews/review-rate.service.js'
import { amazonSolicitationMode, askForReviews, askLines, askSummaryWords, ordersNobodyAsked, type AskLine, type AskScope } from '../../reviews/review-request.service.js'
import { visibleReviewWhere } from '../../reviews/review-visibility.js'
import { staleRefusal } from './stale-preview.js'
import { rulesForReading, setReviewRequestsTool } from './review-request-rules.tools.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'

const MAX_ASKED = 100
/** So many orders that nobody asked are looked at for "all that can be asked", the one whose last day comes first at the top. */
const LOOKED_AT = 1000
const DAY_MS = 86_400_000

const id = (what: string) => z.string().trim().min(1).max(64).describe(what)
const market = z.string().trim().min(2).max(20).optional().describe('one market: IT, DE, FR, ES, UK …; leave out for all')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const dateOf = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null)
const failed = (error: unknown): ToolResult => {
  const status = (error as { statusCode?: unknown }).statusCode
  if (typeof status === 'number' && status < 500) return { ok: false, error: (error as Error).message }
  throw error
}
/** What was named and is not there: only what looks like a number or an id is said back, never words that somebody typed. */
const missing = (refs: string[]) => refs.map((ref) => (/^[\w#.:-]{1,64}$/.test(ref) ? ref : '(not a number of an order)'))

// ── review-requests ─────────────────────────────────────────────────────────────────────────────────────────────

const SHOW = ['overview', 'can-ask', 'cannot', 'planned', 'due', 'tries-again', 'asked', 'failed', 'not-asked', 'rules'] as const
const QUEUE_OF: Partial<Record<(typeof SHOW)[number], { status: QueueStatus; sort: string }>> = {
  planned: { status: 'SCHEDULED', sort: 'nextTry:asc' }, due: { status: 'DUE', sort: 'nextTry:asc' }, 'tries-again': { status: 'RETRYING', sort: 'updatedAt:desc' },
  asked: { status: 'SENT', sort: 'sentAt:desc' }, failed: { status: 'FAILED', sort: 'updatedAt:desc' }, 'not-asked': { status: 'SKIPPED', sort: 'updatedAt:desc' },
}
const readInput = z.object({
  show: z.enum(SHOW).default('overview').describe('overview (counts, is sending on or paused, how many reviews came, the rules in short) · can-ask (nobody asked them, and they can be asked now) · cannot (nobody asked them, and why they cannot be asked) · planned · due (go at the next run) · tries-again · asked · failed · not-asked (left out before now, with the reason) · rules (every setting: rules, days by product type, send hours)'),
  orderIds: z.array(id('an order id of Nexus or the order number of the channel')).min(1).max(50).optional().describe('only these orders: asked or not, can be asked now or why not, from and until which day'),
  channel: z.enum(['AMAZON', 'SHOPIFY', 'EBAY']).optional().describe('one channel; leave out for all (eBay asks its buyers itself)'),
  market,
  days: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(30).describe('how far back the counts and lists look: 7, 30, 90 or 365 days'),
  ruleId: id('only the requests of this rule').optional().describe('only the requests of this rule (planned, due, asked, failed, not-asked)'),
  limit: z.number().int().min(1).max(50).default(25).describe('rows in one answer, 50 at most'),
  cursor: z.string().max(10).optional().describe('nextCursor of the answer before'),
})
type ReadArgs = z.infer<typeof readInput>

/** One order, for Claude: days and reasons, nothing of the buyer. */
const orderLine = (line: AskLine) => ({
  orderId: line.orderId, order: line.order, channel: line.channel, market: line.market,
  delivered: dateOf(line.deliveredAt), ...(line.estimate ? { deliveredIsCounted: true } : {}),
  canBeAskedNow: line.goes, ...(line.why ? { why: line.why } : {}),
  canBeAskedFrom: dateOf(line.from), lastDay: dateOf(line.until),
  ...(line.request ? { request: line.request.state, about: line.request.words, ...(line.request.sentAt ? { askedOn: dateOf(line.request.sentAt) } : {}) } : { request: 'none yet' }),
  ...(line.planned ? { nexusAsksItselfOn: dateOf(line.planned) } : {}),
  ...(line.checkFirst ? { first: 'the mail “How was it?”, the request after the answer (or after 5 days)' } : {}),
  ...(line.rule ? { rule: line.rule.name } : {}),
})

async function sending() {
  const [state, mailHeld, itself] = await Promise.all([reviewSendingState(), mailsHeldWords(), buyerMailsByThemselves()])
  return {
    paused: state.paused ? { since: state.paused.at, by: state.paused.by, why: state.paused.reason } : null,
    amazon: state.switchedOff.amazon ? 'off: sending to Amazon is switched off on this server, nobody is asked there' : 'on: Nexus asks Amazon to send its own request',
    ourMail: mailHeld ? `off: ${mailHeld}` : 'on: our own mail can leave',
    ourMailByItself: mailHeld ? 'off' : itself.on ? 'on: the hourly run sends it' : 'off: our own mail goes only when somebody asks for it (the switch is in Settings › Mail)',
    nextRun: state.nextRunAt, hourly: state.hourly, lastRun: state.lastRun ? { at: state.lastRun.at, what: state.lastRun.words } : null,
    howToPause: 'set-review-requests with action pause; go-on starts it again (a person decides)',
  }
}

async function nobodyAsked(scope: AskScope) {
  const found = await ordersNobodyAsked(scope, LOOKED_AT)
  const { lines } = await askLines(found.ids)
  return { can: lines.filter((l) => l.goes), cannot: lines.filter((l) => !l.goes), more: found.more }
}
const byReason = (lines: AskLine[]) => {
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line.why!, (counts.get(line.why!) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([why, orders]) => ({ why, orders }))
}
const byPlace = (lines: AskLine[]) => {
  const counts: Record<string, number> = {}
  for (const line of lines) { const key = [line.channel, line.market].filter(Boolean).join(' '); counts[key] = (counts[key] ?? 0) + 1 }
  return counts
}

async function readRequests(a: ReadArgs): Promise<ToolResult> {
  if (a.orderIds) {
    const { lines, notFound } = await askLines(a.orderIds)
    return { ok: true, data: { orders: lines.map(orderLine), ...(notFound.length ? { notFound: missing(notFound) } : {}) } }
  }
  const page = Math.max(1, Math.floor(Number(a.cursor) || 1))
  const scope: AskScope = { channel: a.channel, market: a.market }
  if (a.show === 'rules') return { ok: true, data: await rulesForReading() }
  if (a.show === 'can-ask' || a.show === 'cannot') {
    const found = await nobodyAsked(scope)
    const rows = found[a.show === 'can-ask' ? 'can' : 'cannot']
    const from = (page - 1) * a.limit
    return {
      ok: true,
      data: {
        total: rows.length, ...(found.more ? { note: `Only the ${LOOKED_AT} orders whose last day comes first were looked at.` } : {}),
        ...(a.show === 'cannot' ? { reasons: byReason(rows) } : { places: byPlace(rows), toAskThem: 'request-reviews (a person says yes)' }),
        orders: rows.slice(from, from + a.limit).map(orderLine), nextCursor: rows.length > from + a.limit ? String(page + 1) : null,
      },
    }
  }
  const query = { channel: a.channel, market: a.market, rule: a.ruleId, period: ({ 7: '7d', 30: '30d', 90: '90d', 365: '12m' } as const)[a.days] }
  const list = QUEUE_OF[a.show]
  if (list) {
    const found = await listReviewQueue({ ...query, ...list, page, pageSize: a.limit })
    const came = a.show === 'asked' ? await prisma.review.findMany({ where: visibleReviewWhere({ attributedRequestId: { in: found.rows.map((r) => r.id) } }), select: { attributedRequestId: true, rating: true } }) : []
    return {
      ok: true,
      data: {
        total: found.total,
        orders: found.rows.map((r) => {
          const review = came.find((c) => c.attributedRequestId === r.id)
          return {
            orderId: r.orderId, order: r.orderLabel, channel: r.channel, market: r.market, sku: r.sku, delivered: dateOf(r.deliveredAt),
            state: r.reasonWords, ...(r.sentAt ? { askedOn: dateOf(r.sentAt) } : {}), ...(r.nextTryAt ? { goesOn: dateOf(r.nextTryAt) } : {}), ...(r.tries ? { tries: r.tries } : {}), rule: r.ruleName,
            ...(a.show === 'asked' ? { reviewCame: review ? (review.rating != null ? `yes, ${plural(review.rating, 'star')}` : 'yes') : 'none that Nexus knows' } : {}),
          }
        }),
        nextCursor: found.total > page * a.limit ? String(page + 1) : null,
      },
    }
  }
  const now = new Date()
  const [found, state, open, asked, facts, rules] = await Promise.all([
    listReviewQueue({ ...query, page: 1, pageSize: 1 }), sending(), nobodyAsked(scope),
    readRateRequests({ from: new Date(now.getTime() - a.days * DAY_MS), to: now, channel: a.channel, market: a.market, ruleId: a.ruleId }), readRateFacts(), rulesForReading(true),
  ])
  const rate = rateOf(asked, facts)
  const { tiles } = found
  return {
    ok: true,
    data: {
      sending: state,
      counts: { lastDays: a.days, asked: tiles.sent, planned: tiles.scheduled, goAtTheNextRun: tiles.dueNow, tryAgain: tiles.retrying, failed: tiles.failed, notAsked: tiles.skipped },
      failures: found.failures7d.words,
      reviewsThatCame: { asked: rate.sent, askedWhereAReviewCanBeSeen: rate.measured, reviews: rate.followed, percent: ratePercent(rate), ...(rate.words ? { note: rate.words } : {}) },
      canBeAskedNow: { orders: open.can.length, places: byPlace(open.can), firstLastDay: dateOf(open.can[0]?.until), ...(open.more ? { note: `There are more than ${LOOKED_AT} orders that nobody asked.` } : {}) },
      cannotBeAsked: { orders: open.cannot.length, reasons: byReason(open.cannot) },
      ...rules,
    },
  }
}

const reviewRequestsTool: AgentTool = {
  name: 'review-requests',
  title: 'Review requests',
  category: 'orders',
  riskTier: 'low',
  readOnly: true,
  requires: [F.reviewsView],
  input: readInput,
  description:
    'Who was asked for a review and who can be asked: for Amazon (Amazon sends its own request, 5–30 days after the delivery) and the shop '
    + '(our own mail); eBay asks its buyers itself. The overview says if sending is on, paused or switched off, how many were asked, are planned or '
    + 'failed, how many reviews came of it, how many orders can be asked now and why the others cannot. show lists the orders behind each number; '
    + 'show rules gives every setting (rules, days by product type, send hours). With orderIds: these orders, each with asked or not, since when and until when it can be '
    + 'asked, and why not. An order with an open return, a refund or a chat that nobody answered is never asked. '
    + 'Next: request-reviews (many), request-review (one), set-review-requests (rules, pause). The text of reviews: review-search.',
  handler: async (args) => {
    try { return await readRequests(args as ReadArgs) } catch (error) { return failed(error) }
  },
}

// ── request-reviews ─────────────────────────────────────────────────────────────────────────────────────────────

const theDay = (what: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe(what)
const askInput = z.object({
  orderIds: z.array(id('an order id of Nexus or the order number of the channel')).min(1).max(MAX_ASKED).optional().describe(`the orders whose buyers are asked, ${MAX_ASKED} at most; or leave it out and give all`),
  all: z.object({
    channel: z.enum(['AMAZON', 'SHOPIFY']).describe('the channel'),
    market,
    deliveredFrom: theDay('delivered on or after this day, 2026-12-01').optional(),
    deliveredTo: theDay('delivered on or before this day').optional(),
    alsoPlanned: z.boolean().default(false).describe('also the orders that Nexus asks by itself on a later day; without it only those that nobody will ask'),
  }).optional().describe(`instead of orderIds: every order that can be asked now, the one whose last day comes first at the top, ${MAX_ASKED} in one request`),
})
type AskArgs = z.infer<typeof askInput>

const endOfDay = (day: string | undefined) => (day ? new Date(`${day}T23:59:59.999Z`) : undefined)

/** How each channel would send now, and the words our mails go out with: a yes stands only while these are the same. */
async function howItGoes(): Promise<{ how: Record<string, string>; basis: string }> {
  const [held, texts] = await Promise.all([
    mailsHeldWords(),
    prisma.reviewRule.findMany({ where: { scope: 'SHOPIFY' }, orderBy: { id: 'asc' }, select: { id: true, isActive: true, emailText: true, useSentimentDiversion: true } }),
  ])
  const amazon = amazonSolicitationMode()
  return {
    how: {
      amazon: amazon === 'live' ? 'Amazon writes and sends its own request, in the buyer’s language' : 'off: sending to Amazon is switched off on this server',
      shop: held ? `off: ${held}` : 'Nexus sends our own review mail, in the buyer’s language',
    },
    basis: basisOf({ amazon, mail: held === null, texts }),
  }
}

/** Our own mails of this request as buyers read them, each text once (the product is an example). */
async function mailTexts(lines: AskLine[]) {
  const kinds = new Map<string, { kind: 'request' | 'check'; ruleId: string | null; language: MessageLanguage; rule: string | null; orders: number }>()
  for (const line of lines) {
    if (!line.language) continue
    for (const kind of [...(line.checkFirst ? ['check' as const] : []), ...(line.channel === 'AMAZON' ? [] : ['request' as const])]) {
      const ruleId = kind === 'request' ? line.rule?.id ?? null : null
      const key = `${kind}|${ruleId ?? ''}|${line.language}`
      const one = kinds.get(key) ?? { kind, ruleId, language: line.language, rule: kind === 'request' ? line.rule?.name ?? null : null, orders: 0 }
      one.orders += 1
      kinds.set(key, one)
    }
  }
  const out = []
  for (const one of [...kinds.values()].sort((a, b) => b.orders - a.orders).slice(0, 6)) {
    const mail = await reviewEmailPreview({ kind: one.kind, channel: 'SHOPIFY', ...(one.ruleId ? { ruleId: one.ruleId } : {}), locale: one.language })
    out.push({
      mail: one.kind === 'check' ? '“How was it?”, sent first' : 'the review request', language: MESSAGE_LANGUAGE_NAMES[one.language], buyers: one.orders,
      ...(one.kind === 'request' ? { whose: mail.textWords } : {}), subject: mail.subject, text: mail.text,
      ...(one.language === 'en' ? {} : { inEnglish: mail.englishSummary ?? 'The rule has words of its own in this language, and no English copy of them stands in Nexus.' }),
    })
  }
  return out
}

async function previewAsk(a: AskArgs, only?: string[]): Promise<ToolResult> {
  if (!only && !a.orderIds === !a.all) return { ok: false, error: 'Give orderIds, or all, one of the two. Nothing was asked.' }
  const held = await sendHeldNow()
  if (held) return { ok: false, error: `${held.replace(/\.$/, '')}. Nobody was asked.` }
  const all = only ? undefined : a.all
  const found = all
    ? await ordersNobodyAsked({ channel: all.channel, market: all.market, alsoPlanned: all.alsoPlanned, deliveredFrom: all.deliveredFrom ? new Date(all.deliveredFrom) : undefined, deliveredTo: endOfDay(all.deliveredTo) }, LOOKED_AT)
    : { ids: only ?? a.orderIds!, more: false }
  const { lines, notFound } = await askLines(found.ids)
  const can = lines.filter((l) => l.goes)
  const out = lines.filter((l) => !l.goes)
  const go = can.slice(0, MAX_ASKED)
  if (go.length === 0) {
    const why = byReason(out).slice(0, 5).map((r) => `${plural(r.orders, 'order')}: ${r.why}`).join(' ')
    return { ok: false, error: `None of these buyers can be asked now. ${why || (all ? 'No delivered order there is without a request.' : 'No such order in this business.')} Nothing was asked.`.replace(/\s+/g, ' ') }
  }
  const onAmazon = go.filter((l) => l.channel === 'AMAZON').length
  const checks = go.filter((l) => l.checkFirst).length
  const early = go.filter((l) => l.planned && l.planned > new Date()).length
  const later = can.length - go.length
  const { how, basis } = await howItGoes()
  const parts = [onAmazon ? `${onAmazon} on Amazon (Amazon writes and sends it)` : null, go.length > onAmazon ? `${go.length - onAmazon} with our own mail` : null].filter(Boolean).join(', ')
  return {
    ok: true,
    preview: {
      action: 'request-reviews',
      summary: `Ask ${plural(go.length, 'buyer')} for a review now: ${parts}.${out.length ? ` ${plural(out.length, 'order stays', 'orders stay')} out.` : ''}`,
      warnings: [
        'A review request cannot be taken back, and each buyer can be asked once.',
        ...(early ? [`${plural(early, 'buyer')} of these Nexus would ask by itself on a later day: they are asked earlier now.`] : []),
        ...(checks ? [`${plural(checks, 'buyer')} get the mail “How was it?” first, and the request after the answer or after 5 days.`] : []),
        ...(later || found.more ? [`${later ? `${plural(later, 'more buyer')} can be asked` : 'More orders were not looked at'}: ask again after this one.`] : []),
      ],
      totals: { buyersAsked: go.length, onAmazon, withOurMail: go.length - onAmazon, howWasItFirst: checks, askedEarlierThanPlanned: early, ordersThatStayOut: out.length },
      how, basis,
      orders: go.map((l) => ({
        orderId: l.orderId, order: l.order, channel: l.channel, market: l.market, delivered: dateOf(l.deliveredAt), lastDay: dateOf(l.until),
        ...(l.checkFirst ? { first: 'How was it?' } : {}), ...(l.planned ? { wasPlannedFor: dateOf(l.planned) } : {}),
      })),
      leftOut: out.slice(0, MAX_ASKED).map((l) => ({ orderId: l.orderId, order: l.order ?? l.orderId, why: l.why })),
      ...(notFound.length ? { notFound: missing(notFound) } : {}),
      texts: await mailTexts(go),
      note: 'At the run every order is looked at again: one with a new return, refund, cancel or a chat that nobody answered stays out. It goes through the same sender as Reviews › Requests.',
    },
  }
}

/** The ids of the orders a person said yes to: an order that came later is never asked by an old yes. */
const approvedIds = (ctx: ToolContext): string[] => {
  const orders = (ctx.approvedPreview as { orders?: Array<{ orderId?: unknown }> } | undefined)?.orders
  return Array.isArray(orders) ? orders.map((o) => o.orderId).filter((v): v is string => typeof v === 'string') : []
}

const requestReviewsTool: AgentTool = {
  name: 'request-reviews',
  title: 'Ask many buyers for a review',
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  requires: [F.reviewsManage],
  input: askInput,
  description:
    `Ask the buyers of up to ${MAX_ASKED} orders for a review at once: named orders (orderIds), or all that can be asked on a channel, in a market and between two days of delivery (all). `
    + 'Amazon sends its own request (5–30 days after the delivery); shop buyers get our own mail; eBay asks its buyers itself. '
    + 'Each order that stays out is named with the reason: asked already, another order of the same buyer, an open return, a refund, a cancel, a chat that nobody answered, a rule that skips it, too early or too late, sending switched off. '
    + 'A buyer is asked once and it cannot be taken back, so a person always approves it in Nexus, also when Claude\'s other changes need no approval; at the run each order is looked at again. '
    + 'Refused while sending is paused. For one order use request-review. See first who can be asked with review-requests.',
  handler: async (args) => {
    try { return await previewAsk(args as AskArgs) } catch (error) { return failed(error) }
  },
  async execute(args, ctx) {
    const approved = approvedIds(ctx)
    const fresh = await previewAsk(args as AskArgs, approved.length ? approved : undefined)
    if (!fresh.ok) return fresh
    const stale = staleRefusal(ctx.approvedPreview, fresh.preview, ['basis'], 'how the requests are sent, or the text of our mail,')
    if (stale) return { ok: false, error: stale }
    const now = fresh.preview as { orders: Array<{ orderId: string; order: string | null }>; leftOut: Array<{ order: string; why: string | null }> }
    const { results, counts } = await askForReviews(now.orders.map((o) => o.orderId), new Date(), 'many')
    const since = approved.length ? now.leftOut.map((o) => ({ order: o.order, why: o.why })) : []
    const data = {
      words: askSummaryWords(counts), counts,
      orders: results.map((r) => ({ order: r.channelOrderId, outcome: r.outcome, words: r.words })),
      ...(since.length ? { stayedOutSinceTheYes: since } : {}),
    }
    if (counts.sent + counts.waiting === 0) return { ok: false, error: `No buyer was asked: ${[...new Set(results.map((r) => r.words.replace(/\.$/, '')))].slice(0, 5).join('. ')}.`, data }
    return {
      ok: true, data,
      change: { before: { asked: 0 }, after: { asked: counts.sent, waiting: counts.waiting, orderIds: results.filter((r) => r.outcome === 'sent' || r.outcome === 'waiting').map((r) => r.orderId) } },
    }
  },
}

export const REVIEW_REQUEST_TOOLS: AgentTool[] = [reviewRequestsTool, requestReviewsTool, setReviewRequestsTool]
