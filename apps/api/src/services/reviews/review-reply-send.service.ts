/**
 * MCP full control 07 O13 — sending a public reply to a review, moved out of routes/reviews.routes.ts
 * (POST /reviews/:id/reply/send) so the review desk and Claude's `reply-to-review` run the same code. It answers as the
 * route did (RouteAnswer), proven by routes/review-actions-parity.vitest.test.ts.
 *
 * eBay: the real RespondToFeedback (Trading API, behind NEXUS_EBAY_REAL_API; one public reply per feedback; REST
 * respondToFeedback for feedback first read by eBay's REST Feedback API, whose id is REST's). Amazon
 * and Shopify have no public reply API: the reply is recorded MANUAL (the operator posts it on the platform). A reply
 * that went out marks the review RESPONDED and raises review.responded.
 *
 * Reviews Inbox (2026-10-26): the channel's reply rules (`reviewReplyRules`, @nexus/shared) decide, and this send
 * refuses what they refuse, before anything is posted or stored: a second reply where the channel allows one (409
 * already_replied), a closed reply window (409 window_closed), a reply over the limit (400 too_long). Only a rule in
 * 'send' mode posts through the channel (eBay feedback read from eBay); an imported row is recorded MANUAL.
 *
 * Reviews PR I (2026-10-27; Okendo 2026-10-28): a Shopify review read from Judge.me or Okendo is answered through that app
 * (review-app-connection.service.ts `sendReviewAppReply`) while it is connected (otherwise it is copied and marked, MANUAL);
 * Yotpo and Loox take no replies from apps, so their reviews are copied and marked too; an Etsy review's
 * 100 days count from the buyer's last edit (`channelEditedAt`) — Etsy has no reply API, so it is recorded MANUAL.
 *
 * Round 37: a review app takes a second reply without a word (eBay refuses it), shows both in the store and mails both to the buyer. So a
 * reply to an app is written down BEFORE it is sent, under a lock of its review (`claimAppReply`): of two at the same moment one goes. The
 * row says "not sure" until the answer is there, so it is right too when the process dies in the middle.
 */

import { REVIEW_APP_NAME, REVIEW_APP_REPLIES, replyRefusal, reviewAppOf, reviewReplyRules, type ReplyRules, type ReviewApp } from '@nexus/shared/review-reply-rules'
import { Prisma } from '@nexus/database'
import prisma from '../../db.js'
import { AnswerReply, RouteAnswer } from '../../lib/route-answer.js'
import { reviewKindOf } from './review-visibility.js'

/** The store's myshopify address a review app's answer named (Loox's product URL), for the "Reply in …" link. */
export function shopDomainOf(rawPayload: unknown): string | null {
  const v = rawPayload && typeof rawPayload === 'object' ? (rawPayload as { shopDomain?: unknown }).shopDomain : null
  return typeof v === 'string' && v ? v : null
}

/** Live or off, from the switch respondToEbayFeedback reads. */
export function ebayReplyMode(): 'live' | 'off' {
  return process.env.NEXUS_EBAY_REAL_API === 'true' ? 'live' : 'off'
}

/**
 * Feedback read with a seller reply already on it: eBay's GetFeedback `FeedbackResponse` or REST `replyComment.commentText`,
 * or the "Your Response" column of Amazon's seller feedback report (amazon-seller-feedback.service.ts stores it as
 * `yourResponse`), or a Shopify review whose app already shows the store's reply (`storeReply`, Okendo and Loox).
 */
export function repliedOnChannel(channel: string, rawPayload: unknown): boolean {
  if (!rawPayload || typeof rawPayload !== 'object') return false
  if (channel === 'SHOPIFY') {
    // The store's reply already on the review in its app (Okendo's and Loox's answers carry it).
    const reply = (rawPayload as { storeReply?: unknown }).storeReply
    return typeof reply === 'string' && reply.trim().length > 0
  }
  if (channel === 'EBAY') {
    const response = (rawPayload as { FeedbackResponse?: unknown }).FeedbackResponse
    if (typeof response === 'string' && response.trim().length > 0) return true
    const rest = (rawPayload as { replyComment?: { commentText?: unknown } | null }).replyComment?.commentText
    return typeof rest === 'string' && rest.trim().length > 0
  }
  if (channel !== 'AMAZON') return false
  const response = (rawPayload as Record<string, unknown>).yourResponse
  return typeof response === 'string' && response.trim().length > 0
}

/**
 * A reply through a review app of which nobody knows whether it is in the store: no answer came, a fault of the app's server came after it took
 * the reply, or the process died while it was being sent. A person looks in the app before anything is sent again.
 */
export const appReplyUnclear = (code: string | null | undefined): boolean => /^(?:JUDGEME|OKENDO)_(?:SENDING|NO_ANSWER|5\d\d)$/.test(code ?? '')
/** How long a reply may be on its way: longer than the app gets to answer (20 seconds). */
const ON_ITS_WAY_MS = 60_000
export const REPLY_ON_ITS_WAY = 'A reply to this review is being sent right now. Look again in a minute.'

/** Takes the one place for a reply to this review, or says why not. */
async function claimAppReply(reviewId: string, app: ReviewApp, data: { channel: string; body: string; createdBy: string }, responseId?: string, lastTryId?: string | null): Promise<{ rowId: string } | { taken: 'SENT' | 'ON_ITS_WAY' | 'TRIED' }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Review" WHERE id = ${reviewId} FOR UPDATE`)
    const rows = await tx.reviewResponse.findMany({ where: { reviewId, status: { in: ['SENT', 'FAILED'] } }, orderBy: { updatedAt: 'desc' }, select: { id: true, status: true, providerResponseCode: true, updatedAt: true } })
    if (rows.some((row) => row.status === 'SENT')) return { taken: 'SENT' }
    if (rows.some((row) => row.providerResponseCode?.endsWith('_SENDING') && row.updatedAt.getTime() > Date.now() - ON_ITS_WAY_MS)) return { taken: 'ON_ITS_WAY' }
    if (lastTryId !== undefined && (rows[0]?.id ?? null) !== lastTryId) return { taken: 'TRIED' }
    const row = { ...data, status: 'FAILED', providerResponseCode: `${app}_SENDING`, errorMessage: null, sentAt: null }
    const { id } = responseId ? await tx.reviewResponse.update({ where: { id: responseId }, data: row }) : await tx.reviewResponse.create({ data: { reviewId, ...row } })
    return { rowId: id }
  })
}

export interface ReplyBody {
  body?: string
  /** A DRAFT ReviewResponse to send (it becomes the sent one). */
  responseId?: string
  actor?: string
  /** The last try that whoever said yes knew of (null: none). Another one since: nothing is sent, it may be in the store. Left out: not asked. */
  lastTryId?: string | null
}

/** What the rules need to know of a review. */
export const REPLY_REVIEW_SELECT = { id: true, channel: true, externalReviewId: true, marketplace: true, postedAt: true, ingestSource: true, kind: true, rawPayload: true, authorName: true, channelEditedAt: true } as const
export type ReplyReview = Prisma.ReviewGetPayload<{ select: typeof REPLY_REVIEW_SELECT }>

/** How a reply to this review works now: the channel's rules, with what was answered and whether its review app is connected. */
export async function replyRulesOf(review: ReplyReview): Promise<{ rules: ReplyRules; app: ReviewApp | null }> {
  const sent = await prisma.reviewResponse.count({ where: { reviewId: review.id, status: 'SENT' } })
  const app = review.channel === 'SHOPIFY' ? reviewAppOf(review.ingestSource) : null
  const appConnected = app && REVIEW_APP_REPLIES[app]
    ? await import('./review-app-connection.service.js').then((m) => m.reviewAppConnected(app))
    : undefined
  const rules = reviewReplyRules(review.channel, {
    kind: reviewKindOf(review.channel, review.kind),
    marketplace: review.marketplace,
    postedAt: review.postedAt,
    imported: (review.ingestSource ?? '').toUpperCase().startsWith('IMPORT'),
    replied: sent > 0 || repliedOnChannel(review.channel, review.rawPayload),
    buyerId: review.authorName,
    lastEditedAt: review.channelEditedAt,
    app,
    appConnected,
    shopDomain: shopDomainOf(review.rawPayload),
  })
  return { rules, app }
}

/** POST /reviews/:id/reply/send. */
export async function sendReviewReply(id: string, b: ReplyBody): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const review = await prisma.review.findUnique({ where: { id }, select: REPLY_REVIEW_SELECT })
  if (!review) return reply.code(404).send({ error: 'not_found' })
  const text = (b.body ?? '').trim()
  if (!text) return reply.code(400).send({ error: 'empty_body' })
  // A saved draft is sent only from its own review (2026-10-02): another review's draft, or an unknown id, is refused
  // before eBay is called, and nothing changes.
  if (b.responseId) {
    const draft = await prisma.reviewResponse.findFirst({ where: { id: b.responseId, reviewId: id }, select: { id: true } })
    if (!draft) return reply.code(404).send({ error: 'response_not_found' })
  }

  const { rules, app } = await replyRulesOf(review)
  const refusal = replyRefusal(rules, text)
  if (refusal) return reply.code(refusal.code === 'too_long' || refusal.code === 'empty_body' ? 400 : 409).send({ error: refusal.code, message: refusal.words })

  let code = 'MANUAL'
  let ok = true
  let errorMessage: string | null = null
  let claimed: string | undefined

  if (rules.mode === 'send' && review.channel === 'EBAY') {
    // Loaded here: the adapter builds the eBay auth service when imported, and the tool registry imports this file.
    // Feedback first read by eBay's REST API carries REST's feedback id: it is answered by REST respondToFeedback.
    const { respondToEbayFeedback, respondToEbayFeedbackByRest } = await import('./adapters/ebay-feedback.adapter.js')
    const res = review.ingestSource === 'EBAY_REST'
      ? await respondToEbayFeedbackByRest(review.externalReviewId, text, review.authorName ?? '')
      : await respondToEbayFeedback(review.externalReviewId, text, review.authorName ?? '')
    ok = res.ok
    code = res.code
    errorMessage = res.error ?? null
  }
  if (rules.mode === 'send' && review.channel === 'SHOPIFY' && app) {
    const claim = await claimAppReply(id, app, { channel: review.channel, body: text, createdBy: b.actor ?? 'user:anonymous' }, b.responseId, b.lastTryId)
    if ('taken' in claim && claim.taken === 'TRIED') return reply.code(409).send({ error: 'tried_since', message: `Somebody tried to send a reply to this review since you looked. Nothing was sent. Look in ${REVIEW_APP_NAME[app]}, then look at the review again.` })
    if ('taken' in claim) return reply.code(409).send(claim.taken === 'SENT' ? { error: 'already_replied', message: `This review already has a reply. To change it, use ${REVIEW_APP_NAME[app]}.` } : { error: 'already_sending', message: REPLY_ON_ITS_WAY })
    claimed = claim.rowId
    const { sendReviewAppReply } = await import('./review-app-connection.service.js')
    const res = await sendReviewAppReply(app, review.externalReviewId, text)
    ok = res.ok
    code = res.code
    errorMessage = res.error ?? null
  }
  // Amazon, Etsy, Shopify without a connected app: no public reply API — stored as MANUAL (a person posts it on the
  // platform and confirms here).

  const baseData = {
    channel: review.channel,
    body: text,
    status: ok ? 'SENT' : 'FAILED',
    providerResponseCode: code,
    errorMessage,
    sentAt: ok ? new Date() : null,
    createdBy: b.actor ?? 'user:anonymous',
  }
  let row
  if (claimed ?? b.responseId) {
    row = await prisma.reviewResponse.update({ where: { id: claimed ?? b.responseId }, data: baseData })
  } else {
    row = await prisma.reviewResponse.create({ data: { reviewId: id, ...baseData } })
  }

  if (ok) {
    await prisma.review.update({
      where: { id },
      data: { triageStatus: 'RESPONDED', triageUpdatedAt: new Date() },
    })
    // Loaded here, not at the top: the review bus opens its cross-replica connection when it is first imported, and
    // the tool registry (which imports this file) must load without one.
    const { publishReviewEvent } = await import('../review-events.service.js')
    publishReviewEvent({
      type: 'review.responded',
      reviewId: id,
      channel: review.channel,
      ts: Date.now(),
    })
  }

  if (!ok) reply.code(502)
  return reply.send({ ok, response: row, code, error: errorMessage })
}
