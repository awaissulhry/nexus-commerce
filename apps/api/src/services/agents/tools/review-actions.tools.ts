/**
 * MCP full control 07 O13 — `request-review` and `reply-to-review`. Each runs the service the Nexus page runs
 * (services/reviews/review-request.service.ts, services/reviews/review-reply-send.service.ts), in the caller's business
 * only. Both reach a buyer or the public and cannot be taken back: they always wait for a person's approval in Nexus
 * (never confirm, never auto), the preview says whether the channel call is live, and a run whose approval no longer
 * describes the order or the review is refused (stale).
 *
 *   - request-review: asks the order's buyer NOW through the ONE sender (review-request.service.ts askForReviews, as the
 *     Orders page does; audit E5, 2026-10-27): Amazon's own "Request a Review" (5–30 days after Amazon's delivery date;
 *     Nexus first tries on day 4 of its own), Nexus's review e-mail for Shopify buyers (the rules' text), the rule's
 *     "How was it?" check first where the rule has one. Held for an eBay order: Nexus e-mails no eBay buyer, eBay asks
 *     its buyers for feedback itself (Owner, 2026-10-27). Held while sending is paused on Reviews › Requests; never
 *     with an open return, a refund or a chat that nobody answered; once per order. Many at once: request-reviews
 *     (review-request.tools.ts).
 *   - reply-to-review: an eBay feedback (RespondToFeedback: public, one reply per feedback, at most 500 characters), and since
 *     round 37 a review of the shop read from Judge.me or Okendo while that app is connected (public in the store, mailed to
 *     the buyer; always a person's yes). Every other channel is said with its own rule (@nexus/shared review-reply-rules):
 *     where a person posts the words by hand; the review desk can then record it.
 *   - leave-buyer-feedback (Reviews eBay REST, PR G): POSITIVE feedback from the seller for the buyer of one eBay sale
 *     that eBay lists as waiting for it (eBay's REST leaveFeedback; at most 500 characters, within 90 days of the sale,
 *     never while the order has an open return). The Reviews › eBay page asks for it (one request, or one change plan for
 *     several sales); Claude may ask for it too. Either way a person approves each one in Nexus.
 */

import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { lintBuyerCopy } from '../../comms/message-lint.js'
import { amazonSolicitationMode, askForReviews, askPreview, reviewEmailMode } from '../../reviews/review-request.service.js'
import { sendHeldNow } from '../../reviews/review-queue.service.js'
import { appReplyUnclear, ebayReplyMode, REPLY_REVIEW_SELECT, replyRulesOf, sendReviewReply } from '../../reviews/review-reply-send.service.js'
import { channelName } from '@nexus/shared/messages'
import { EBAY_BUYER_FEEDBACK_LIMIT, buyerFeedbackDaysLeft, buyerFeedbackLineHeld, buyerFeedbackTextHeld, replyRefusal, type ReplyRules } from '@nexus/shared/review-reply-rules'
import { staleRefusal } from './stale-preview.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'

async function freshOrStale(preview: () => Promise<ToolResult>, ctx: ToolContext, fields: string[], what: string) {
  const fresh = await preview()
  if (!fresh.ok) return { refusal: fresh }
  const stale = staleRefusal(ctx.approvedPreview, fresh.preview, fields, what)
  return stale ? { refusal: { ok: false, error: stale } as ToolResult } : { fresh }
}

// ── request-review ──────────────────────────────────────────────────────────────────────────────────

const requestInput = z.object({
  orderId: z.string().trim().min(1).max(64).describe('Nexus order id (from order-search): an Amazon or Shopify order that was delivered (eBay asks its buyers itself)'),
})
type RequestArgs = z.infer<typeof requestInput>

async function previewRequest(a: RequestArgs): Promise<ToolResult> {
  const order = await prisma.order.findFirst({ where: { id: a.orderId, deletedAt: null }, select: { id: true, channel: true, channelOrderId: true, marketplace: true } })
  if (!order) return { ok: false, error: 'Order not found' }
  const which = `Order ${order.channelOrderId}`
  const blocked = await sendHeldNow()
  if (blocked) return { ok: false, error: `${which}: ${blocked.replace(/\.$/, '')}. Nothing was queued.` }
  const asked = await askPreview(order.id)
  if (!asked) return { ok: false, error: 'Order not found' }
  if (asked.plan.kind === 'held') return { ok: false, error: `${which}: ${asked.plan.words.replace(/\.$/, '')}. Nothing was queued.` }
  const amazon = order.channel === 'AMAZON'
  const existing = asked.order.reviewRequests.find((r) => r.channel === order.channel) ?? null
  const live = amazon ? amazonSolicitationMode() === 'live' : (await reviewEmailMode()) === 'live'
  const check = asked.rule?.useSentimentDiversion
    ? `The rule “${asked.rule.name}” asks “How was it?” first: the buyer gets that e-mail now, and the review request after their answer (or after 5 days).`
    : null
  return {
    ok: true,
    preview: {
      action: 'request-review',
      order: { id: order.id, channel: order.channel, marketplace: order.marketplace, channelOrderId: order.channelOrderId },
      deliveredDaysAgo: asked.order.deliveredAt ? Math.floor((Date.now() - asked.order.deliveredAt.getTime()) / 86_400_000) : null,
      earlier: existing ? existing.status : null,
      request: amazon
        ? 'Amazon\'s "Request a Review" e-mail (product review and seller feedback), written and sent by Amazon in the buyer\'s language'
        : 'Nexus\'s review e-mail (the review rules\' text, in the language of the buyer: Italian, German, French, Spanish, else English), asking for an honest review',
      ...(asked.rule ? { rule: asked.rule.name } : {}),
      ...(check ? { check } : {}),
      mode: amazon
        ? (live ? 'live: Amazon sends it to the buyer' : 'dry run: sending to Amazon is switched off on this server; Nexus records the request as not sent')
        : (live ? 'live: Nexus e-mails the buyer' : 'dry run: e-mail sending is switched off on this server; Nexus records the request as not sent'),
      note: 'Goes through Reviews › Requests (the same sender as "Send now"): one request per order; it cannot be taken back.',
    },
  }
}

const requestReviewTool: AgentTool = {
  name: 'request-review',
  title: 'Ask a buyer for a review',
  input: requestInput,
  requires: [F.reviewsManage],
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Ask the buyer of an order of this business for a review now, through Reviews › Requests (the same sender as its '
    + '"Send now"): Amazon orders get Amazon\'s own "Request a Review" (Amazon writes and sends it; 5–30 days after its '
    + 'delivery date), Shopify orders get Nexus\'s review e-mail (an honest-review request, the rules\' text). eBay '
    + 'orders are not asked: eBay asks its buyers for feedback itself, and Nexus e-mails no eBay buyer. '
    + 'Where the order\'s rule asks "How was it?" first, that e-mail goes first. Held while sending is paused; never with '
    + 'an open return, a refund or a chat that nobody answered yet; once per order; live or a dry run, as the preview says. '
    + 'Many buyers at once: request-reviews. Who was asked and who can be: review-requests. '
    + 'Always waits for a person to approve it in Nexus; it cannot be undone.',
  handler: (args) => previewRequest(args as RequestArgs),
  async execute(args, ctx) {
    const a = args as RequestArgs
    const checked = await freshOrStale(() => previewRequest(a), ctx, ['order', 'earlier', 'mode'], 'the order')
    if ('refusal' in checked) return checked.refusal
    const before = (checked.fresh.preview as { earlier: string | null }).earlier
    const { results } = await askForReviews([a.orderId])
    const one = results[0]
    if (one.outcome === 'held') return { ok: false, error: `${one.words.replace(/\.$/, '')}. Nothing was sent.` }
    if (one.outcome === 'failed') return { ok: false, error: `${one.words}. Nothing reached the buyer; it shows as failed on Reviews › Requests.` }
    const row = one.requestId ? await prisma.reviewRequest.findUnique({ where: { id: one.requestId }, select: { status: true } }) : null
    return {
      ok: true,
      data: { orderId: a.orderId, outcome: one.outcome, words: one.words, status: row?.status ?? null },
      change: { before: { orderId: a.orderId, request: before }, after: { orderId: a.orderId, request: row?.status ?? null } },
    }
  },
}

// ── reply-to-review ─────────────────────────────────────────────────────────────────────────────────

const replyInput = z.object({
  reviewId: z.string().trim().min(1).max(64).describe('Nexus review id (from review-search): an eBay feedback, or a review of the shop that Nexus read from Judge.me or Okendo'),
  body: z.string().trim().min(2).max(2000).describe('the public reply, as everybody will read it, in the language of the review (eBay allows at most 500 characters)'),
  english: z.string().trim().min(2).max(2000).nullable().optional().describe('the same in English, for the person who approves; give it whenever the reply is not in English'),
})
type ReplyArgs = z.infer<typeof replyInput>

/** Why Nexus cannot post it, and what a person does instead: the channel's own rule, in the words of the reply box. */
const byHand = (rules: ReplyRules) => `${rules.ruleLine.replace(/[.\s]+$/, '')}. ${rules.open ? `There: ${rules.open.href}. ` : ''}Give the person your words to copy. Nothing was queued.`

async function previewReply(a: ReplyArgs): Promise<ToolResult> {
  const review = await prisma.review.findFirst({ where: { id: a.reviewId }, select: { ...REPLY_REVIEW_SELECT, rating: true, body: true, triageStatus: true } })
  if (!review) return { ok: false, error: 'Review not found' }
  const shop = review.channel === 'SHOPIFY'
  const which = `Review ${review.id} (${channelName(review.channel)}${review.marketplace && !shop ? ` ${review.marketplace}` : ''})`
  const { rules, app } = await replyRulesOf(review)
  // Amazon lets nobody reply to a product review; every other "by hand" says where the person posts it.
  if (rules.heldCode === 'no_reply') return { ok: false, error: `${which}: ${rules.held!.replace(/[.\s]+$/, '')}. Nothing was queued.` }
  if (rules.mode !== 'send') return { ok: false, error: `${which}: ${rules.held ? `${rules.held.replace(/[.\s]+$/, '')}. ` : ''}${byHand(rules)}` }
  if (!shop && ebayReplyMode() !== 'live') return { ok: false, error: `${which}: replies to eBay are switched off on this server, so eBay would not be called. Nothing was queued.` }
  const last = await prisma.reviewResponse.findFirst({ where: { reviewId: review.id, status: { in: ['SENT', 'FAILED'] } }, orderBy: { updatedAt: 'desc' }, select: { id: true, status: true, sentAt: true, providerResponseCode: true } })
  if (rules.heldCode === 'already_replied') return { ok: false, error: `${which}: it was answered already${last?.sentAt ? ` on ${last.sentAt.toISOString().slice(0, 10)}` : ''}; ${shop ? `to change the reply, use ${rules.via}` : 'eBay allows one reply per feedback'}. Nothing was queued.` }
  const refusal = replyRefusal(rules, a.body)
  if (refusal) return { ok: false, error: `${which}: ${refusal.words.replace(/[.\s]+$/, '')}. Nothing was queued.` }
  const warnings = [
    ...(app && appReplyUnclear(last?.providerResponseCode) ? [`The last try got no clear answer from ${rules.via}: that reply may be in the store already. Look there before you say yes, or the buyer gets two.`] : []),
    // Okendo sends the store's reply with the review (repliedOnChannel); Judge.me does not.
    ...(app === 'JUDGEME' ? ['Look in Judge.me first: Nexus does not hear of a reply that was written in Judge.me itself.'] : []),
  ]
  const where = shop ? `the shop's own store (${rules.via})` : `eBay${review.marketplace ? ` ${review.marketplace}` : ''}`
  return {
    ok: true,
    preview: {
      action: 'reply-to-review',
      summary: `A public reply under a ${review.rating == null ? '' : `${review.rating}-star `}${shop ? 'review' : 'feedback'} in ${where}.`,
      review: { id: review.id, channel: review.channel, marketplace: review.marketplace, rating: review.rating, postedAt: review.postedAt.toISOString(), buyerWrote: review.body.slice(0, 200), triageStatus: review.triageStatus },
      reply: a.body,
      ...(a.english ? { english: a.english } : {}),
      lint: lintBuyerCopy(a.body),
      // What a buyer sees in the store waits for a person, whatever the switch says (person-locks.ts `lockedByPreview`). eBay as before.
      ...(shop ? { personDecides: 'every visitor of the store can read this reply' } : {}),
      // A fact of the request, compared before it runs (MATERIAL_PREVIEW_FIELDS) and by the tool: a try after the yes makes it another decision.
      ...(app ? { lastTry: last ? { id: last.id, code: last.providerResponseCode } : null } : {}),
      ...(warnings.length ? { warnings } : {}),
      mode: shop ? `live: ${rules.via} shows it under the review in the store, for everyone to read, and also mails it to the buyer` : 'live: eBay publishes it under the feedback, for everyone to read',
      note: shop ? `One reply from Nexus. It cannot be taken back here; to change it or to take it away later, a person uses ${rules.via}.` : 'One reply per feedback; eBay does not let it be edited or removed.',
    },
  }
}

const replyToReviewTool: AgentTool = {
  name: 'reply-to-review',
  title: 'Reply to a review',
  input: replyInput,
  requires: [F.reviewsManage],
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Post a public reply under an eBay feedback, or under a review of the shop that Nexus read from Judge.me or Okendo while that app is connected. '
    + 'Write in the language of the review and give the English too. eBay: at most 500 characters, one reply, never edited. The shop: one reply from Nexus, the app also '
    + 'mails it to the buyer, and a person changes it later in the app; a reply in the shop is seen by every visitor, so a person decides it even with the switch "no approval" on. '
    + 'Yotpo, Loox, Etsy and Amazon seller feedback take no reply from Nexus: the refusal says where a person posts your words by hand. Nobody can reply to an Amazon product review. '
    + 'The preview shows the copy checks (no incentives, no links, no asking to change a review). It waits for a person to approve it in Nexus; it cannot be undone. '
    + 'If the review changes before the approval runs, nothing is posted.',
  handler: (args) => previewReply(args as ReplyArgs),
  async execute(args, ctx) {
    const a = args as ReplyArgs
    const checked = await freshOrStale(() => previewReply(a), ctx, ['review', 'reply', 'mode', 'lastTry'], 'the review')
    if ('refusal' in checked) return checked.refusal
    const { review: { channel, triageStatus: before }, lastTry } = checked.fresh.preview as { review: { channel: string; triageStatus: string | null }; lastTry?: { id: string } | null }
    const name = channel === 'EBAY' ? 'eBay' : 'the review app'
    const answer = await sendReviewReply(a.reviewId, { body: a.body, actor: `${ctx.via}:${ctx.userId ?? 'unknown'}`, ...(lastTry === undefined ? {} : { lastTryId: lastTry?.id ?? null }) })
    const body = answer.body as { ok?: boolean; response?: { id: string }; code?: string; error?: string | null; message?: string }
    const change = (triageStatus: string | null) => ({ before: { reviewId: a.reviewId, triageStatus: before }, after: { reviewId: a.reviewId, responseId: body.response?.id ?? null, triageStatus } })
    // Nobody knows whether it is in the store: the request is over (a second yes would post it twice), and it says so.
    if (!answer.ok && appReplyUnclear(body.code)) return { ok: false, error: `Not sure: ${name} gave no clear answer. The reply may be in the store. A person looks there before anybody sends it again`, change: change(before) }
    if (!answer.ok) return { ok: false, error: answer.status === 502 ? `${name === 'eBay' ? 'eBay' : 'The review app'} refused the reply (${body.code}): ${body.error ?? 'no detail'}. Nothing was published.` : String(body.message ?? body.error ?? answer.status) }
    return { ok: true, data: { reviewId: a.reviewId, responseId: body.response?.id ?? null, code: body.code }, change: change('RESPONDED') }
  },
}

// ── leave-buyer-feedback ────────────────────────────────────────────────────────────────────────────

const leaveInput = z.object({
  lineId: z.string().trim().min(1).max(64).describe('the eBay sale waiting for the seller\'s feedback (Reviews › eBay › Leave feedback for buyers)'),
  text: z.string().trim().min(2).max(EBAY_BUYER_FEEDBACK_LIMIT).describe('the positive feedback for the buyer, as eBay will show it (at most 500 characters)'),
})
type LeaveArgs = z.infer<typeof leaveInput>

async function previewLeave(a: LeaveArgs, now = new Date()): Promise<ToolResult> {
  // Loaded here: the service reaches the eBay adapters, and the tool registry imports this file.
  const { buyerFeedbackLine } = await import('../../reviews/ebay-buyer-feedback.service.js')
  const line = await buyerFeedbackLine(a.lineId)
  if (!line) return { ok: false, error: 'This eBay sale is not in this business’s list of sales waiting for feedback. Nothing was queued.' }
  const which = `eBay sale ${line.orderLineItemId}${line.title ? ` (${line.title.slice(0, 60)})` : ''}`
  // Its own waiting approval is not a reason to refuse: this preview is that approval's, or the plan's step.
  const held = buyerFeedbackLineHeld({ state: line.state, soldAt: line.soldAt, openReturn: line.openReturn }, now)
  if (held) return { ok: false, error: `${which}: ${held} Nothing was queued.` }
  const textHeld = buyerFeedbackTextHeld(a.text)
  if (textHeld) return { ok: false, error: `${which}: ${textHeld} Nothing was queued.` }
  const daysLeft = buyerFeedbackDaysLeft(line.soldAt, now)
  return {
    ok: true,
    preview: {
      action: 'leave-buyer-feedback',
      line: { id: line.id, orderLineItemId: line.orderLineItemId, state: line.state, title: line.title, buyer: line.buyer, order: line.order?.label ?? null, market: line.order?.market ?? null, soldAt: line.soldAt?.toISOString() ?? null },
      rating: 'Positive (a seller can leave positive feedback only)',
      text: a.text,
      lint: lintBuyerCopy(a.text),
      window: daysLeft == null ? 'Nexus does not have this order, so it cannot count the 90 days; eBay still lists the sale as waiting for feedback.' : `${daysLeft} of 90 days left to leave it`,
      mode: ebayReplyMode() === 'live'
        ? 'live: eBay publishes it on the buyer\'s feedback profile'
        : 'dry run: eBay is not called (eBay posting is off on this server); approving it leaves nothing and the sale keeps waiting',
      note: 'Feedback for a buyer cannot be changed or taken back once it is left; one follow-up can be added on eBay later.',
    },
  }
}

const leaveBuyerFeedbackTool: AgentTool = {
  name: 'leave-buyer-feedback',
  title: 'Leave feedback for an eBay buyer',
  input: leaveInput,
  requires: [F.reviewsManage],
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  // Round 36 — after Claude read words of a buyer a person decides (outside-words.ts): public praise that a buyer can ask for, and it stays for ever.
  afterOutsideWords: 'person',
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Leave positive feedback for the buyer of one eBay sale of this business that eBay lists as waiting for the seller\'s '
    + 'feedback (at most 500 characters, within 90 days of the sale, never while the order has an open return). eBay lets '
    + 'a seller leave positive feedback only. Always waits for a person to approve it in Nexus; it cannot be undone. If the '
    + 'sale changes before the approval runs, nothing is left.',
  handler: (args) => previewLeave(args as LeaveArgs),
  async execute(args, ctx) {
    const a = args as LeaveArgs
    const checked = await freshOrStale(() => previewLeave(a), ctx, ['line', 'text', 'mode'], 'the sale')
    if ('refusal' in checked) return checked.refusal
    const [{ buyerFeedbackLine, markBuyerFeedbackLeft, markBuyerFeedbackRefused }, { leaveEbayBuyerFeedback }] = await Promise.all([
      import('../../reviews/ebay-buyer-feedback.service.js'),
      import('../../reviews/adapters/ebay-feedback-rest.adapter.js'),
    ])
    const line = await buyerFeedbackLine(a.lineId)
    if (!line) return { ok: false, error: 'This eBay sale is no longer in the list. Nothing was left.' }
    const answer = await leaveEbayBuyerFeedback(line.connectionId, { orderLineItemId: line.orderLineItemId, listingId: line.listingId, transactionId: line.transactionId, text: a.text })
    if (!answer.ok) {
      const words = answer.code === 'OPT_IN_OFF' ? answer.error ?? 'eBay posting is off. Nothing was sent.' : `eBay refused the feedback (${answer.code}): ${answer.error ?? 'no detail'}. Nothing was left.`
      await markBuyerFeedbackRefused(line.id, words)
      return { ok: false, error: words }
    }
    await markBuyerFeedbackLeft(line.id, { text: a.text, feedbackId: answer.feedbackId ?? null, by: `${ctx.via}:${ctx.userId ?? 'unknown'}` })
    return {
      ok: true,
      data: { lineId: line.id, orderLineItemId: line.orderLineItemId, feedbackId: answer.feedbackId ?? null },
      change: { before: { lineId: line.id, state: line.state }, after: { lineId: line.id, state: 'LEFT', feedbackId: answer.feedbackId ?? null } },
    }
  },
}

export const REVIEW_ACTION_TOOLS: AgentTool[] = [requestReviewTool, replyToReviewTool, leaveBuyerFeedbackTool]
