/**
 * SR.4 — Post-purchase review request mailer cron.
 *
 * Runs every hour (NEXUS_REVIEW_MAILER_SCHEDULE) under NEXUS_ENABLE_REVIEW_INGEST=1.
 *
 * Tick:
 *   1. Schedule any newly-delivered orders that have no ReviewRequest yet
 *      (delegates to review-scheduler.service.ts).
 *   2. Find ReviewRequest rows with status='SCHEDULED' and scheduledFor ≤ now().
 *   3. For Shopify: send the email template and mark SENT (or FAILED). Its review button goes to the business's own
 *      shop (review-links.service.ts); without a shop it has no button.
 *      eBay: never e-mailed (Owner, 2026-10-27 — eBay's rules restrict contacting buyers outside eBay, and eBay asks
 *      its buyers for feedback itself): an eBay request ends not asked (EBAY_ASKS) before any e-mail, the "How was
 *      it?" check included.
 *   4. For Amazon: fire the Solicitations API call; check the 4-30d window
 *      is still valid first (before day 4 the row waits for day 4).
 *
 * Amazon Solicitations is still gated by NEXUS_ENABLE_AMAZON_SOLICITATIONS=true
 * (D.7 gate). Non-Amazon email is gated by NEXUS_ENABLE_OUTBOUND_EMAILS=true.
 *
 * Reviews area PR C (B9) — this is the ONE sender. The hourly cron, the Requests page's "Run now"
 * (POST /review-queue/run), its "Send now" (POST /review-queue/bulk, `onlyIds`), the Orders page's "Request review"
 * (single and bulk) and Claude's `request-review` (review-request.service.ts, `onlyIds`) all run runReviewMailerOnce(); the old POST /review-engine/tick (no pause, no "How was it?" check, every
 * non-Amazon request marked skipped) is gone. Each run says what it did per channel and per market.
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { schedulePendingOrders } from '../services/reviews/review-scheduler.service.js'
import { readShopReviewPage, reviewLinkFor, type ShopReviewPage } from '../services/reviews/review-links.service.js'
import { sendReviewRequestEmail } from '../services/reviews/review-request-email.service.js'
import { ruleTextFor } from '@nexus/shared/review-request-text'
import {
  AMAZON_SOLICITATION_MAX_DAYS,
  AMAZON_SOLICITATION_MIN_DAYS,
  sendAmazonSolicitation,
  isBenignFailure,
  benignSuppressedReason,
  outsideWindowUpdate,
} from '../services/reviews/amazon-solicitations.service.js'
import { sendSentimentCheckEmail } from '../services/reviews/sentiment-check-email.service.js'
import { buyerMailsByThemselves, type SendResult } from '../services/email/transport.js'
import { nameForBuyer } from '../services/messages/automation/compose.js'
import { WITH_THE_BUYER } from '../services/messages/thread-rules.js'
import { buyerLanguageOf } from '../services/outside/buyer-language.js'
import { readNumberForBuyer } from '../services/orders/number-for-buyer.js'
import { readReviewMailerState } from '../services/reviews/review-mailer-state.service.js'
import {
  ANSWERED_CODE, ANSWERED_WORDS, CHAT_OPEN_CODE, chatIsOpen, EBAY_ASKS_CODE, EBAY_ASKS_WORDS, MAX_TRIES, ownMailTooLate, RETRY_BACKOFF_HOURS, RULE_EXCLUSION_PREFIX, stopBeforeSend, TOO_LATE_CODE, TOO_LATE_WORDS,
} from '../services/reviews/review-queue-words.js'
import { nextDaySendSlot, nextSendSlot, type SendHourContext, type SendWindowRow } from '../services/reviews/review-timing.service.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
let lastSummary: string | null = null

// RV.3.3 — App-level retry policy.
// SP-API client retries 429/5xx with 1s/2s/4s backoff per-request. After
// that exhausts, the mailer reschedules at a longer timescale (hours):
//   attempt 0 → on FAILED: nextRetryAt = +4h
//   attempt 1 → on FAILED: nextRetryAt = +8h
//   attempt 2 → on FAILED: nextRetryAt = +16h
//   attempt 3 → terminal: row stays FAILED, no nextRetryAt
const MAX_RETRIES = MAX_TRIES
const BACKOFF_HOURS = RETRY_BACKOFF_HOURS
function backoffNextRetryAt(attemptCount: number, sendHours?: { ctx: SendHourContext; latest: Date | null }): Date | null {
  if (attemptCount >= MAX_RETRIES) return null
  const hours = BACKOFF_HOURS[attemptCount] ?? 24
  const plain = new Date(Date.now() + hours * 60 * 60 * 1000)
  if (!sendHours) return plain
  // Live audit B05: the retry waits for the send hour after its back-off (never a night), unless that passes the
  // request's last day — then the plain back-off keeps its try.
  const slot = nextSendSlot(plain, sendHours.ctx)
  return !sendHours.latest || slot <= sendHours.latest ? slot : plain
}

/** The business's Timing table (active rows), read once per run; none = no send hour holds anything. */
async function readSendWindows(): Promise<SendWindowRow[]> {
  try {
    return await prisma.reviewSendWindow.findMany({ where: { isActive: true }, select: { marketplace: true, dayOfWeek: true, hourLocal: true, dayRank: true, isActive: true } })
  } catch (err) {
    logger.warn('[review-mailer] send hours could not be read (nothing held for the hour)', { error: err instanceof Error ? err.message : String(err) })
    return []
  }
}

/** What a run did with the requests of one channel or one market. `tooEarly` stay queued (Amazon's day 5 not reached). */
export interface MailerOutcome { sent: number; failed: number; skipped: number; tooEarly: number }

export interface MailerTickResult {
  deliverySwept?: number
  scheduled: number
  due: number
  sent: number
  failed: number
  skipped: number
  retried: number
  /** Amazon said too early (or our day 4 not reached): they stay queued; counted in `skipped` too. */
  tooEarly?: number
  sentimentEmails?: number
  paused?: boolean
  durationMs: number
  /** Per channel ('AMAZON', 'EBAY', 'SHOPIFY'). */
  byChannel: Record<string, MailerOutcome>
  /** Per channel and market ('AMAZON:IT', 'EBAY:DE', 'SHOPIFY:'). */
  byMarket: Record<string, MailerOutcome>
  /** Due outside their send hours: moved to the next send hour (the hourly run only). */
  waitingForSendHour?: number
  /** Due, but the buyer's chat about a problem, a return or the size is open: looked at again tomorrow. */
  waitingForChat?: number
}

/**
 * A run takes a request before it writes to the buyer: the request's day moves this far ahead, only as the run read it. A second run that
 * read the same request finds nothing to take, and one that starts now does not find it due. When the run dies in between, the request is
 * due again after this time: Amazon answers "already asked", and our mail carries the same key, so the mail service sends it once.
 */
const TAKEN_MS = 30 * 60_000
async function takeRequest(req: { id: string; scheduledFor: Date | null }): Promise<boolean> {
  const taken = await prisma.reviewRequest.updateMany({
    where: { id: req.id, status: 'SCHEDULED', scheduledFor: req.scheduledFor },
    data: { scheduledFor: new Date(Date.now() + TAKEN_MS) },
  })
  return taken.count === 1
}

/** The answer of a mail that was not sent because nobody pressed for it: the same as when sending is off. */
const NOT_BY_ITSELF: SendResult & { suppressed?: boolean } = { ok: true, provider: 'mock', dryRun: true }

export interface MailerRunOptions {
  /**
   * The hourly run: a due request goes out only inside its send hours (the rule's fixed hour, else Timing's hour for
   * that weekday, and the 3 hours after it); one due at another time waits for the next send hour (live audit B05).
   * A person's run ("Run now", "Send now", the order page, Claude) sends what is due at once.
   */
  sendHours?: boolean
  /** The hourly run, for which nobody pressed: our own mails to buyers wait for the switch in Settings › Mail. */
  byItself?: boolean
  /**
   * Only these requests (the Requests page's "Send now", which first makes them due). The run then neither sweeps
   * delivery dates, nor schedules new orders, nor brings other failed requests back: it sends these, if due.
   */
  onlyIds?: string[]
  /**
   * A person looked at this one request and sends it all the same (the Requests page, one row): the buyer's chats do not
   * hold it. A return, a refund and a cancel hold it always.
   */
  afterALook?: boolean
}

export async function runReviewMailerOnce(opts: MailerRunOptions = {}): Promise<MailerTickResult> {
  const startedAt = Date.now()
  const onlyIds = opts.onlyIds ? [...new Set(opts.onlyIds)] : null
  // Our own mails to buyers go when a person presses; by itself only with the switch for it. Amazon's own request is no mail of ours.
  const itself = opts.byItself === true ? await buyerMailsByThemselves() : null
  /** With the switch of Settings › Mail: only orders that arrived after it was switched on, so nothing old goes out in a wave. */
  const mailHeld = (order: { deliveredAt: Date | null }) => !!itself && (!itself.on || (!!itself.since && !(order.deliveredAt && order.deliveredAt >= itself.since)))
  const heldWords = itself?.on ? 'The parcel came before our mails by themselves were switched on' : 'Email sending is off'
  const byChannel: Record<string, MailerOutcome> = {}
  const byMarket: Record<string, MailerOutcome> = {}
  const tally = (order: { channel: string; marketplace: string | null }, what: keyof MailerOutcome) => {
    const marketKey = `${order.channel}:${order.marketplace ?? ''}`
    for (const [book, key] of [[byChannel, order.channel], [byMarket, marketKey]] as const) {
      book[key] ??= { sent: 0, failed: 0, skipped: 0, tooEarly: 0 }
      book[key][what] += 1
    }
  }

  // RV.4.2 — operational kill switch. When paused, log + bail before
  // doing any work. The cron tick still runs (no harm) but produces a
  // no-op result so the dashboard reflects the paused state.
  // R1 — one switch per business (review-mailer-state.service.ts).
  const state = await readReviewMailerState()
  if (state.isPaused) {
    const durationMs = Date.now() - startedAt
    lastRunAt = new Date()
    lastSummary = `PAUSED — reason="${state.pausedReason ?? 'unspecified'}" durationMs=${durationMs}`
    logger.info('[review-mailer] paused — skipping tick', {
      pausedReason: state.pausedReason,
      pausedAt: state.pausedAt,
      pausedBy: state.pausedBy,
    })
    return { scheduled: 0, due: 0, sent: 0, failed: 0, skipped: 0, retried: 0, paused: true, durationMs, byChannel, byMarket }
  }
  if (onlyIds && onlyIds.length === 0) {
    return { scheduled: 0, due: 0, sent: 0, failed: 0, skipped: 0, retried: 0, durationMs: Date.now() - startedAt, byChannel, byMarket }
  }

  // RRL.2 — advance deliveredAt INSIDE the hourly mailer tick, before
  // scheduling. The scheduler keys entirely off Order.deliveredAt, and the
  // only sync-window-independent writer was the orders-delivered-backfill
  // cron — which runs once daily at a fixed 03:30 UTC. node-cron is
  // in-memory and does NOT replay missed ticks, so a container restart
  // across that minute silently skips the whole day and the scheduler
  // starves (observed: deliveredAt frozen 3d, zero new requests). Folding
  // the cheap, idempotent delivery-estimate sweep into the proven hourly
  // mailer guarantees deliveredAt keeps advancing every hour. We call the
  // heuristic directly (not runOrdersDeliveredBackfill) so the hang-prone
  // SP-API report fetch can never block the tick, regardless of
  // NEXUS_ENABLE_DELIVERED_REPORT_FETCH. The daily cron stays as a backstop.
  let deliverySwept = 0
  // Not on a "Send now" of chosen requests (onlyIds): that run touches only them.
  if (!onlyIds) {
    try {
      const { applyShipDeliveryHeuristic } = await import('../services/reviews/orders-delivered-backfill.service.js')
      const swept = await applyShipDeliveryHeuristic()
      deliverySwept = swept.updated
      if (swept.updated > 0) {
        logger.info('[review-mailer] delivery sweep advanced deliveredAt', swept)
      }
    } catch (err) {
      // Never let a delivery-sweep failure stop the rest of the tick.
      logger.warn('[review-mailer] delivery sweep failed (scheduling continues)', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // Step 1: schedule newly delivered orders (not on a "Send now" of chosen requests)
  const scheduleResult = onlyIds
    ? { examined: 0, scheduled: 0, skipped: 0, errors: 0 }
    : await schedulePendingOrders()

  // RV.3.3 — pull rows ready for app-level retry back to SCHEDULED before
  // the main due query. nextRetryAt has elapsed and attemptCount < MAX_RETRIES,
  // so we get one more shot. The mailer then processes them as normal SCHEDULED.
  const retriedRows = onlyIds ? { count: 0 } : await prisma.reviewRequest.updateMany({
    where: {
      status: 'FAILED',
      nextRetryAt: { lte: new Date() },
      attemptCount: { lt: MAX_RETRIES },
    },
    data: {
      status: 'SCHEDULED',
      scheduledFor: new Date(),
      nextRetryAt: null,
      errorMessage: null,
    },
  })

  // Step 2: find due requests
  const due = await prisma.reviewRequest.findMany({
    where: {
      status: 'SCHEDULED',
      scheduledFor: { lte: new Date() },
      ...(onlyIds ? { id: { in: onlyIds } } : {}),
    },
    include: {
      order: {
        select: {
          id: true,
          channel: true,
          channelOrderId: true,
          marketplace: true,
          deliveredAt: true,
          customerEmail: true,
          customerName: true,
          // An own shop's order names no market: the country of the parcel says the buyer's language.
          shippingAddress: true,
          shippingAddressOverride: true,
          // Asked again right before the send (stopBeforeSend, chatIsOpen): a return nearly always comes after the planning.
          status: true,
          cancelledAt: true,
          returns: { select: { status: true, refundStatus: true } },
          financialTransactions: { where: { transactionType: 'Refund' }, select: { id: true } },
          buyerThreads: { where: WITH_THE_BUYER, select: { topic: true, state: true } },
          items: {
            take: 1,
            select: {
              product: { select: { id: true, name: true, productType: true, parentId: true, parent: { select: { name: true } } } },
            },
          },
        },
      },
      // RV.6.4 — pre-load any linked sentiment check so we can branch on
      // its response before firing Solicitations / writing emails.
      sentimentCheck: true,
      // RX.6 — the rule's no-response fallback preference. N3 — its own e-mail text per language (null = standard).
      rule: { select: { fallbackOnNoResponse: true, sendHourLocal: true, sendDelayDays: true, emailText: true } },
    },
    take: 200,
  })

  let sent = 0, failed = 0, skipped = 0, tooEarly = 0, waitingForSendHour = 0, waitingForChat = 0
  const windows = due.length > 0 ? await readSendWindows() : []
  const DAY_MS = 24 * 60 * 60 * 1000
  let sentimentEmailsSent = 0
  // The business's own shop review page, read once per run when a Shopify buyer is e-mailed (review-links.service.ts).
  let shopPage: ShopReviewPage | null = null
  const reviewLink = async (channel: string) => {
    if (channel === 'SHOPIFY' && !shopPage) shopPage = await readShopReviewPage().catch(() => ({ url: null, source: null }))
    return reviewLinkFor(channel, shopPage ?? { url: null, source: null })
  }

  for (const req of due) {
    const order = req.order
    const attemptCount = req.attemptCount + 1
    const sentimentCheck = req.sentimentCheck
    const hourCtx: SendHourContext = { marketplace: order.marketplace, ruleHour: req.rule?.sendHourLocal ?? null, windows }
    // Amazon's last day (our day 30): no send hour may push a request past it.
    const latest = order.channel === 'AMAZON' && order.deliveredAt ? new Date(order.deliveredAt.getTime() + AMAZON_SOLICITATION_MAX_DAYS * DAY_MS) : null
    const retryHours = { ctx: hourCtx, latest }

    // Nexus e-mails no eBay buyer (Owner, 2026-10-27): eBay asks them for feedback itself. A request queued before that
    // (or one put back by hand) ends not asked here, before any e-mail — the "How was it?" check included.
    if (order.channel === 'EBAY') {
      await prisma.reviewRequest.update({
        where: { id: req.id },
        data: { status: 'SKIPPED', providerResponseCode: EBAY_ASKS_CODE, suppressedReason: EBAY_ASKS_WORDS, nextRetryAt: null },
      })
      skipped += 1
      tally(order, 'skipped')
      continue
    }

    // The buyer opened a return, got the money back, or the order was cancelled since the request was planned: nobody is
    // asked, before any e-mail (the "How was it?" check included). The reason is the one the planner writes.
    const drop = async (data: { suppressedReason: string; providerResponseCode: string | null }) => {
      await prisma.reviewRequest.update({ where: { id: req.id }, data: { status: 'SUPPRESSED', errorMessage: null, nextRetryAt: null, ...data } })
      skipped += 1
      tally(order, 'skipped')
    }
    const stop = stopBeforeSend(order)
    if (stop) {
      await drop({ suppressedReason: `${RULE_EXCLUSION_PREFIX}${stop}`, providerResponseCode: null })
      continue
    }
    // Sending was off, paused or broken for long: what waited too long is not asked any more, so nothing old goes out in a
    // wave. A person who opens ONE request and sends it decides themselves. Amazon has its own day 30, below.
    if (!opts.afterALook && order.channel !== 'AMAZON' && ownMailTooLate(order.deliveredAt, req.rule?.sendDelayDays, new Date())) {
      await drop({ suppressedReason: TOO_LATE_WORDS, providerResponseCode: TOO_LATE_CODE })
      continue
    }
    // Messages: while the buyer's chat about a problem, a return or the size is open, the request waits. When it is done
    // the buyer is asked like every buyer (never only the happy ones). Amazon's last day may pass meanwhile: not sent then.
    if (!opts.afterALook && chatIsOpen(order.buyerThreads)) {
      const tomorrow = nextDaySendSlot(new Date(), hourCtx)
      if (latest && tomorrow > latest) await drop({ suppressedReason: 'The chat of the buyer was open until the last day', providerResponseCode: CHAT_OPEN_CODE })
      else {
        await prisma.reviewRequest.update({ where: { id: req.id }, data: { scheduledFor: tomorrow, providerResponseCode: CHAT_OPEN_CODE } })
        waitingForChat += 1
      }
      continue
    }

    // Live audit B05 — the hourly run sends only inside the request's send hours; a request due at another time (a
    // retry, a late catch-up) waits for the next one. Never past Amazon's last day: then it goes now.
    if (opts.sendHours) {
      const now = new Date()
      const slot = nextSendSlot(now, hourCtx)
      if (slot.getTime() > now.getTime() && (!latest || slot <= latest)) {
        await prisma.reviewRequest.update({ where: { id: req.id }, data: { scheduledFor: slot, ...(req.providerResponseCode === CHAT_OPEN_CODE ? { providerResponseCode: null } : {}) } })
        waitingForSendHour += 1
        continue
      }
    }

    // From here on the buyer may be written to: only the run that takes the request goes on.
    if (!(await takeRequest(req))) continue

    // RV.6.4 — sentiment diversion branch. Fires BEFORE any Solicitations
    // call. State machine:
    //   - response=NONE + email never sent  → send "How was it?", defer 5d
    //   - response=NONE + email sent + 5d elapsed → fallback to Solicitations
    //   - answered, happy or not → the page after the answer showed the link to a public review, so our own mail does not
    //     go out (defensive; the page did this already). Never only the happy ones are asked.
    //   - Amazon asks every buyer the same way: the answer changes nothing there.
    if (sentimentCheck) {
      if (sentimentCheck.response !== 'NONE' && order.channel !== 'AMAZON') {
        await prisma.reviewRequest.update({
          where: { id: req.id },
          data: {
            status: 'SKIPPED',
            suppressedReason: ANSWERED_WORDS,
            providerResponseCode: ANSWERED_CODE,
            attemptCount,
            lastAttemptAt: new Date(),
          },
        })
        skipped += 1
        tally(order, 'skipped')
        continue
      }

      if (sentimentCheck.response === 'NONE') {
        // Past Amazon's last day no "How was it?" goes out either: the window check below ends the request.
        if (!sentimentCheck.sentimentEmailSentAt && !(latest && latest < new Date())) {
          // First processing — send the "How was it?" email.
          if (!order.customerEmail) {
            // Can't divert without an email. Fall back to direct Solicitations
            // path below (don't continue — let normal flow handle).
          } else {
            const baseUrl = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
            const result = mailHeld(order) ? NOT_BY_ITSELF : await sendSentimentCheckEmail({
              to: order.customerEmail,
              customerName: order.customerName,
              productName: await nameForBuyer(order.items[0]?.product, buyerLanguageOf(order)),
              baseUrl: `${baseUrl}/r/${sentimentCheck.token}`,
              channelOrderId: await readNumberForBuyer(order),
              // The same rule as the page behind its links (services/outside/buyer-language.ts).
              locale: buyerLanguageOf(order),
              onceKey: `review-check-${sentimentCheck.id}`,
            })
            // Email sending switched off answers ok + dryRun: nothing went out, so it never counts as sent. Our own request
            // ends here like every other mail then (it does not wait and pile up); Amazon's waits until its day 30.
            if (result.dryRun) {
              if (order.channel !== 'AMAZON') {
                await prisma.reviewRequest.update({
                  where: { id: req.id },
                  data: { status: 'SKIPPED', suppressedReason: heldWords, providerResponseCode: 'EMAIL_OFF', lastAttemptAt: new Date(), nextRetryAt: null },
                })
              }
              skipped += 1
              tally(order, 'skipped')
              continue
            } else if (result.ok) {
              await prisma.reviewSentimentCheck.update({
                where: { id: sentimentCheck.id },
                data: { sentimentEmailSentAt: new Date() },
              })
              // Defer the ReviewRequest by 5d — that's our fallback window.
              await prisma.reviewRequest.update({
                where: { id: req.id },
                data: {
                  scheduledFor: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
                  lastAttemptAt: new Date(),
                },
              })
              sentimentEmailsSent += 1
              continue
            } else if (result.suppressed) {
              // RV.9.5 — recipient is on the suppression list. Mark
              // SKIPPED, never retry.
              await prisma.reviewRequest.update({
                where: { id: req.id },
                data: {
                  status: 'SKIPPED',
                  suppressedReason: `Suppressed: ${result.error ?? 'unsubscribed'}`,
                  providerResponseCode: 'SUPPRESSED',
                  attemptCount,
                  lastAttemptAt: new Date(),
                },
              })
              skipped += 1
              tally(order, 'skipped')
              continue
            } else {
              // Sentiment email failed → retry on backoff like any other send.
              const nextRetryAt = backoffNextRetryAt(attemptCount, retryHours)
              await prisma.reviewRequest.update({
                where: { id: req.id },
                data: {
                  status: 'FAILED',
                  errorMessage: `sentiment_email: ${result.error ?? 'send failed'}`,
                  attemptCount,
                  lastAttemptAt: new Date(),
                  nextRetryAt,
                },
              })
              failed += 1
              tally(order, 'failed')
              continue
            }
          }
        }
        // Email sent ≥5d ago, no response. RX.6 — honor the rule's
        // fallback preference: default fall through to a direct
        // Solicitation; when fallbackOnNoResponse=false, skip entirely
        // (never solicit a customer who didn't engage).
        if (req.rule && req.rule.fallbackOnNoResponse === false) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SKIPPED',
              suppressedReason: 'No diversion response in 5d; rule fallback disabled',
              providerResponseCode: 'NO_RESPONSE_NO_FALLBACK',
            },
          })
          skipped += 1
          tally(order, 'skipped')
          continue
        }
        // Fall through to the normal Amazon/email branch below.
      }
      // Amazon, answered → its own request, as for every buyer.
    }

    try {
      if (order.channel === 'AMAZON') {
        // Verify 4-30d window still valid
        const daysSinceDelivery = order.deliveredAt
          ? (Date.now() - order.deliveredAt.getTime()) / (24 * 60 * 60 * 1000)
          : Infinity
        if (daysSinceDelivery < AMAZON_SOLICITATION_MIN_DAYS) {
          // Too early (the delivery date moved later): wait for day 4 — at its send hour (live audit B05).
          const day4 = new Date(order.deliveredAt!.getTime() + AMAZON_SOLICITATION_MIN_DAYS * DAY_MS)
          const at = nextSendSlot(day4, hourCtx)
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: { scheduledFor: latest && at > latest ? day4 : at },
          })
          skipped += 1 // stays SCHEDULED
          tooEarly += 1
          tally(order, 'tooEarly')
          continue
        }
        if (daysSinceDelivery > AMAZON_SOLICITATION_MAX_DAYS) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: { status: 'SKIPPED', suppressedReason: `Outside Amazon 4-30d window (${Math.round(daysSinceDelivery)}d)` },
          })
          skipped += 1
          tally(order, 'skipped')
          continue
        }
        if (!order.channelOrderId) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: { status: 'SKIPPED', suppressedReason: 'No channelOrderId for Amazon solicitation' },
          })
          skipped += 1
          tally(order, 'skipped')
          continue
        }
        const result = await sendAmazonSolicitation({
          amazonOrderId: order.channelOrderId,
          marketplaceCode: order.marketplace ?? 'IT',
        })
        if (result.ok) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SENT',
              sentAt: new Date(),
              providerRequestId: result.providerRequestId ?? null,
              attemptCount,
              lastAttemptAt: new Date(),
              nextRetryAt: null,
            },
          })
          sent += 1
          tally(order, 'sent')
        } else if (result.errorCode === 'OUTSIDE_WINDOW') {
          // Amazon's delivery date can be later than ours: tomorrow again, until our day 30.
          const update = outsideWindowUpdate(order.deliveredAt!, result.errorMessage, new Date(), nextDaySendSlot(new Date(), hourCtx))
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: update,
          })
          skipped += 1
          if (update.status === 'SCHEDULED') {
            tooEarly += 1
            tally(order, 'tooEarly')
          } else tally(order, 'skipped')
        } else if (isBenignFailure(result.errorCode)) {
          // NOT_IMPLEMENTED / UNKNOWN_MARKETPLACE / ALREADY_SOLICITED →
          // SKIPPED, no retry (permanent / config / dup-protect).
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SKIPPED',
              providerResponseCode: result.errorCode ?? null,
              suppressedReason: benignSuppressedReason(result.errorCode),
              attemptCount,
              lastAttemptAt: new Date(),
              nextRetryAt: null,
            },
          })
          skipped += 1
          tally(order, 'skipped')
        } else {
          // Genuine failure → schedule a retry if we haven't exhausted attempts.
          const nextRetryAt = backoffNextRetryAt(attemptCount, retryHours)
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'FAILED',
              providerResponseCode: result.errorCode ?? null,
              errorMessage: result.errorMessage ?? result.errorCode ?? 'unknown',
              attemptCount,
              lastAttemptAt: new Date(),
              nextRetryAt,
            },
          })
          failed += 1
          tally(order, 'failed')
        }
      } else {
        // Shopify — send our own email (eBay never gets here: above)
        if (!order.customerEmail) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: { status: 'SKIPPED', suppressedReason: 'No customer email on order' },
          })
          skipped += 1
          tally(order, 'skipped')
          continue
        }
        const firstProduct = order.items[0]?.product ?? null
        // The language of the order, as the "How was it?" mail and the pages behind it. N3 — the asking rule's own text for that
        // language when it has one that passes the check (side B of an A/B split asks with B's); else the standard text.
        const locale = buyerLanguageOf(order)
        const result = mailHeld(order) ? NOT_BY_ITSELF : await sendReviewRequestEmail({
          to: order.customerEmail,
          customerName: order.customerName,
          channelOrderId: await readNumberForBuyer(order),
          channel: order.channel,
          marketplace: order.marketplace,
          productName: await nameForBuyer(firstProduct, locale),
          productType: firstProduct?.productType ?? null,
          reviewUrl: await reviewLink(order.channel),
          locale,
          ruleText: ruleTextFor(req.rule?.emailText, locale),
          onceKey: `review-request-${req.id}`,
        })
        if (result.dryRun) {
          // Email sending switched off answers ok + dryRun: nothing went out, so the request is not marked sent.
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SKIPPED',
              suppressedReason: heldWords,
              providerResponseCode: 'EMAIL_OFF',
              lastAttemptAt: new Date(),
              nextRetryAt: null,
            },
          })
          skipped += 1
          tally(order, 'skipped')
        } else if (result.ok) {
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SENT',
              sentAt: new Date(),
              attemptCount,
              lastAttemptAt: new Date(),
              nextRetryAt: null,
            },
          })
          sent += 1
          tally(order, 'sent')
        } else if (result.suppressed) {
          // RV.9.5 — recipient is suppressed; SKIPPED, no retry.
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'SKIPPED',
              suppressedReason: `Suppressed: ${result.error ?? 'unsubscribed'}`,
              providerResponseCode: 'SUPPRESSED',
              attemptCount,
              lastAttemptAt: new Date(),
            },
          })
          skipped += 1
          tally(order, 'skipped')
        } else {
          const nextRetryAt = backoffNextRetryAt(attemptCount, retryHours)
          await prisma.reviewRequest.update({
            where: { id: req.id },
            data: {
              status: 'FAILED',
              errorMessage: result.error ?? 'email_send_failed',
              attemptCount,
              lastAttemptAt: new Date(),
              nextRetryAt,
            },
          })
          failed += 1
          tally(order, 'failed')
        }
      }
    } catch (err) {
      logger.warn('[review-mailer] unexpected error processing request', {
        requestId: req.id,
        error: err instanceof Error ? err.message : String(err),
      })
      failed += 1
      tally(order, 'failed')
    }
  }

  // RRL.3 — self-monitor. This tick already swept deliveredAt and
  // scheduled. If the pipeline's OUTPUT is still starved (deliveredAt not
  // advancing while orders ship, or a scheduling backlog), something
  // upstream broke — emit a loud, dated, actionable log.error EVERY HOUR
  // so a silent stall (the failure that hid for days) becomes immediately
  // visible in observability without anyone opening the dashboard.
  let pipelineWarn = ''
  try {
    const { computeReviewPipelineFreshness } = await import('../services/reviews/review-pipeline-health.service.js')
    const f = await computeReviewPipelineFreshness()
    if (f.deliveryStale || f.schedulingStalled) {
      pipelineWarn = ` PIPELINE_ALERT[${f.warnings.join(' | ')}]`
      logger.error('[review-mailer] pipeline starvation detected after tick', {
        deliveryStale: f.deliveryStale,
        schedulingStalled: f.schedulingStalled,
        maxDeliveredAgeDays: f.maxDeliveredAgeDays,
        schedulingBacklog: f.schedulingBacklog,
        recentShipped: f.recentShipped,
        warnings: f.warnings,
      })
    }
  } catch (err) {
    logger.warn('[review-mailer] freshness self-check failed', {
      error: err instanceof Error ? err.message : String(err),
    })
  }

  const durationMs = Date.now() - startedAt
  lastRunAt = new Date()
  const retried = retriedRows.count
  lastSummary = `deliverySwept=${deliverySwept} scheduled=${scheduleResult.scheduled} retried=${retried} due=${due.length} sent=${sent} sentimentEmails=${sentimentEmailsSent} failed=${failed} skipped=${skipped} tooEarly=${tooEarly} waitingForSendHour=${waitingForSendHour} waitingForChat=${waitingForChat}${onlyIds ? ` only=${onlyIds.length}` : ''} durationMs=${durationMs}${pipelineWarn}`
  return { deliverySwept, scheduled: scheduleResult.scheduled, retried, due: due.length, sent, sentimentEmails: sentimentEmailsSent, failed, skipped, tooEarly, durationMs, byChannel, byMarket, waitingForSendHour, waitingForChat }
}

export async function runReviewMailerCron(): Promise<void> {
  try {
    await recordCronRun('review-request-mailer', async () => {
      // The hourly run keeps to the send hours (live audit B05).
      const result = await runReviewMailerOnce({ sendHours: true, byItself: true })
      logger.info('review-request-mailer cron: completed', { result })
      return lastSummary ?? 'no-summary'
    })
  } catch (err) {
    logger.error('review-request-mailer cron: failure', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

export function startReviewMailerCron(): void {
  if (scheduledTask) {
    logger.warn('review-request-mailer cron already started')
    return
  }
  // Hourly so a request's targeted send-hour (STO send windows / per-rule hour)
  // is actually honored — at every-4h it snapped to a 4-hour slot. The cron only
  // sends DUE requests (scheduledFor <= now), so running more often is safe.
  const schedule = process.env.NEXUS_REVIEW_MAILER_SCHEDULE ?? '0 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('review-request-mailer cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runReviewMailerCron()
  })
  logger.info('review-request-mailer cron: scheduled', { schedule })
}

export function stopReviewMailerCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getReviewMailerStatus(): {
  scheduled: boolean
  lastRunAt: Date | null
  lastSummary: string | null
} {
  return { scheduled: scheduledTask != null, lastRunAt, lastSummary }
}
