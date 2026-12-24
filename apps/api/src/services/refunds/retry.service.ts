/**
 * R5.3 — the next try of a refund, by a person ("Send again") or by the hourly job.
 *
 * Until 24 December 2026 a refund without an answer (30 seconds, a broken line) was stored as failed and sent again, so
 * a buyer could be paid twice; a retry also skipped the cap and the order lock. Now:
 *
 *   1. `resolveEarlierTry` looks at the channel first when an earlier try has no clear no. It reads the order's
 *      refunds (channel-refunds-read.service.ts) and compares amount and time. Found → the try is confirmed as paid
 *      and nothing is sent. Not readable → refused, with words a person understands. Not there → it may be sent again,
 *      but only NOT_THERE_YET_MINUTES after the try (a channel books a refund some time after it took it).
 *   2. The refund goes out by `sendRefund`, the same door as the first try: the same cap, lock and checks.
 *   3. `force` skips only the waiting time between tries. Never the cap, never the look at the channel.
 *
 * `checkRefund` does step 1 alone: a look, never a send. The returns read runs it for every open "unknown".
 *
 * Backoff (per Return, across all RefundAttempts): 30 m · 2 h · 6 h · 24 h, then a person has to look (5 tries).
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import type { ReturnWho } from '../returns/return-actions.service.js'
import { findRefund, NOT_THERE_YET_MINUTES, readChannelRefunds, type SeenRefund } from './channel-refunds-read.service.js'
import { channelName, noteLostSends, sendRefund } from './issue-refund.service.js'
import { confirmFoundRefund, recordChannelRefund } from './settle-refund.service.js'
import { refundDryRunMessage } from './refund-publisher.service.js'

const BACKOFF_MINUTES_BY_ATTEMPT = [30, 120, 360, 1440] // attempts 1..4
const MAX_ATTEMPTS = 5
/** Channels whose refunds Nexus can read back. */
const READABLE = ['EBAY', 'SHOPIFY']
const SYSTEM: ReturnWho = { userId: null, ip: null }
const jobLog: RouteLog = { warn: (...args) => logger.warn('[refund retry]', { detail: String(args[1] ?? args[0]) }), error: (...args) => logger.error('[refund retry]', { detail: String(args[1] ?? args[0]) }) }

export interface RetryDecision {
  ready: boolean
  /** Total attempts already made for this Return. */
  priorAttempts: number
  /** Earliest UTC time the next retry is allowed. null if ready. */
  nextEligibleAt: Date | null
  /** Reason a retry is NOT allowed, when ready=false. */
  reason?: 'max_attempts' | 'backoff' | 'not_failed'
  /** The last try has no clear answer: Nexus looks at the channel before it sends again. */
  unknown?: boolean
}

/**
 * Decide whether a Return is ready for retry now. Pure-ish: only
 * reads from DB, no writes.
 */
export async function isRetryReady(returnId: string): Promise<RetryDecision> {
  const ret = await prisma.return.findUnique({
    where: { id: returnId },
    select: { refundStatus: true },
  })
  if (!ret || !['CHANNEL_FAILED', 'CHANNEL_UNKNOWN'].includes(ret.refundStatus)) {
    return { ready: false, priorAttempts: 0, nextEligibleAt: null, reason: 'not_failed' }
  }
  const unknown = ret.refundStatus === 'CHANNEL_UNKNOWN'
  // Count all RefundAttempts across this Return's Refunds. Falls back to 0 when no Refund row exists yet (refunds that
  // failed before the rows existed).
  const attempts = await prisma.refundAttempt.findMany({
    where: { refund: { returnId } },
    orderBy: { attemptedAt: 'desc' },
    select: { attemptedAt: true },
  })
  const priorAttempts = attempts.length

  if (priorAttempts >= MAX_ATTEMPTS) {
    return { ready: false, priorAttempts, nextEligibleAt: null, reason: 'max_attempts', unknown }
  }

  // First retry has no prior attempt → ready immediately.
  if (priorAttempts === 0) return { ready: true, priorAttempts, nextEligibleAt: null, unknown }

  const backoffIdx = Math.min(priorAttempts - 1, BACKOFF_MINUTES_BY_ATTEMPT.length - 1)
  const nextEligibleAt = new Date(attempts[0].attemptedAt.getTime() + BACKOFF_MINUTES_BY_ATTEMPT[backoffIdx] * 60_000)
  return Date.now() < nextEligibleAt.getTime()
    ? { ready: false, priorAttempts, nextEligibleAt, reason: 'backoff', unknown }
    : { ready: true, priorAttempts, nextEligibleAt, unknown }
}

export interface EarlierTry {
  /** Set: the answer is given, nothing may be sent. */
  done?: RouteAnswer
  /** What the channel shows as refunded on the order now (0 when it was not read). */
  seenAtChannelCents: number
  /** The unknown try the look proved unpaid. */
  replaces?: { refundId: string; words: string }
}

const time = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(d)

/**
 * What the earlier tries of this return's refund became, asked at the channel. Writes only when the refund is found.
 * Without an earlier try it only reads what the channel shows as refunded, for the cap; not readable is no reason to
 * stop a first try.
 */
export async function resolveEarlierTry(returnId: string, who: ReturnWho = SYSTEM, log: RouteLog = jobLog): Promise<EarlierTry> {
  const ret = await prisma.return.findUniqueOrThrow({
    where: { id: returnId },
    select: {
      channel: true, orderId: true, refundStatus: true, refundCents: true, currencyCode: true, createdAt: true, rmaNumber: true,
      refunds: { orderBy: { createdAt: 'desc' }, include: { attempts: { orderBy: { attemptedAt: 'desc' } } } },
    },
  })
  if (!READABLE.includes(ret.channel)) return { seenAtChannelCents: 0 }
  const name = channelName(ret.channel)
  const saidNo = (attempts: Array<{ rawResponse: unknown }>) => attempts.some((a) => (a.rawResponse as { clearNo?: boolean } | null)?.clearNo === true)
  // No clear no: the unknown ones, and tries stored as failed before "unknown" existed (they could hide a timeout).
  const unsure = ret.refunds.filter((r) => r.channelStatus === 'UNKNOWN' || (r.channelStatus === 'FAILED' && !saidNo(r.attempts) && r.attempts.length > 0))
  const failedWithoutRow = !ret.refunds.length && ['CHANNEL_FAILED', 'CHANNEL_UNKNOWN'].includes(ret.refundStatus)
  const look = unsure.length > 0 || failedWithoutRow

  const read = ret.orderId ? await readChannelRefunds(ret.orderId) : { ok: false as const, reason: 'the return has no order' }
  if (read.ok === false) {
    if (!look) return { seenAtChannelCents: 0 }
    logger.warn('refund: the channel could not be read before a new try', { returnId, reason: read.reason })
    return {
      seenAtChannelCents: 0,
      done: new RouteAnswer(409, { error: `${name} did not answer the first time. Check the order on ${name} before you send it again.`, code: 'CHECK_CHANNEL', detail: read.reason, channelOutcome: 'REFUSED' }),
    }
  }
  if (!look) return { seenAtChannelCents: read.refundedCents }

  const knownIds = ret.orderId
    ? (await prisma.refund.findMany({ where: { return: { orderId: ret.orderId }, channelStatus: 'POSTED' }, select: { channelRefundId: true } })).map((r) => r.channelRefundId)
    : []
  const how = ret.channel === 'EBAY' ? 'EBAY_ORDER' as const : 'SHOPIFY' as const
  const foundAnswer = async (found: SeenRefund, refundId: string | null): Promise<EarlierTry> => {
    const proof = { how, at: found.at ?? new Date(), amountCents: found.amountCents, channelRefundId: found.refundId }
    const marked = refundId ? await confirmFoundRefund(returnId, refundId, proof, who, log) : await recordChannelRefund(returnId, proof)
    const updated = await prisma.return.findUnique({ where: { id: returnId } })
    return {
      seenAtChannelCents: read.refundedCents,
      done: new RouteAnswer(200, {
        ...updated, refundId: marked.refundId, channelOutcome: 'CONFIRMED', channelRefundId: found.refundId, money: 'paid',
        channelMessage: `${name} shows this refund: ${(found.amountCents / 100).toFixed(2)} ${found.currency ?? ret.currencyCode} is paid. Nothing was sent again.`,
      }),
    }
  }
  const sentAt = (r: (typeof unsure)[number]) => (r.attempts.length ? new Date(r.attempts[0].attemptedAt.getTime() - (r.attempts[0].durationMs ?? 0)) : r.createdAt)
  for (const row of unsure) {
    const found = findRefund(read.refunds, { amountCents: row.amountCents, currency: row.currencyCode, sentAt: sentAt(row), knownIds })
    if (found) return foundAnswer(found, row.id)
  }
  if (failedWithoutRow && ret.refundCents) {
    const found = findRefund(read.refunds, { amountCents: ret.refundCents, currency: ret.currencyCode, sentAt: ret.createdAt, knownIds })
    if (found) return foundAnswer(found, null)
  }

  const open = unsure.find((r) => r.channelStatus === 'UNKNOWN')
  if (!open) return { seenAtChannelCents: read.refundedCents }
  const believable = new Date(sentAt(open).getTime() + NOT_THERE_YET_MINUTES * 60_000)
  if (believable.getTime() > Date.now()) {
    return {
      seenAtChannelCents: read.refundedCents,
      done: new RouteAnswer(409, {
        error: `${name} does not show this refund yet. It can need some minutes. Try again after ${time(believable)}.`,
        code: 'TOO_SOON', tryAgainAt: believable.toISOString(), channelOutcome: 'REFUSED',
      }),
    }
  }
  return { seenAtChannelCents: read.refundedCents, replaces: { refundId: open.id, words: `${name} shows no refund for this try. No money moved.` } }
}

export interface RetryResult {
  outcome: 'OK' | 'OK_MANUAL_REQUIRED' | 'NOT_IMPLEMENTED' | 'FAILED' | 'UNKNOWN' | 'CONFIRMED' | 'REFUSED' | 'SKIPPED' | 'DRY_RUN'
  reason?: 'max_attempts' | 'backoff' | 'not_failed'
  refundId?: string
  channelRefundId?: string
  channelMessage?: string
  error?: string
  /** Why nothing was sent (outcome REFUSED): CHECK_CHANNEL, TOO_SOON, OVER_REFUNDABLE, RETURN_REJECTED, … */
  code?: string
  tryAgainAt?: string
  priorAttempts: number
}

function resultOf(answer: RouteAnswer, priorAttempts: number): RetryResult {
  const body = answer.body as Record<string, any>
  const said = body.channelOutcome as RetryResult['outcome'] | undefined
  return {
    outcome: answer.ok || answer.status === 502 ? said ?? 'FAILED' : 'REFUSED',
    refundId: body.refundId ?? undefined,
    channelRefundId: body.channelRefundId ?? undefined,
    channelMessage: body.channelMessage ?? undefined,
    error: answer.ok ? undefined : body.channelError ?? body.error,
    code: body.code,
    tryAgainAt: body.tryAgainAt,
    priorAttempts,
  }
}

/** Try the refund of one return again. `force` (a person's press) skips the waiting time between tries, nothing else. */
export async function retryRefund(
  returnId: string,
  opts: { force?: boolean; actor?: string | null; who?: ReturnWho; log?: RouteLog } = {},
): Promise<RetryResult> {
  const who = opts.who ?? SYSTEM
  const log = opts.log ?? jobLog
  await noteLostSends(returnId)
  const decision = await isRetryReady(returnId)
  const { priorAttempts } = decision
  if (!decision.ready && !(opts.force && decision.reason === 'backoff')) {
    return { outcome: 'SKIPPED', reason: decision.reason, priorAttempts }
  }

  const ret = await prisma.return.findUniqueOrThrow({
    where: { id: returnId },
    select: { channel: true, refundCents: true, refunds: { orderBy: { createdAt: 'desc' }, take: 1 } },
  })
  const last = ret.refunds[0]
  const amountCents = last?.amountCents ?? ret.refundCents
  if (!amountCents || amountCents <= 0) {
    return { outcome: 'FAILED', error: 'Return missing refundCents — cannot retry without an amount', priorAttempts }
  }

  // A channel whose refund switch is off: a dry run moves no money, so nothing is written and the return stays failed
  // (2026-10-02, 100 % honest UI).
  const dryRun = refundDryRunMessage(ret.channel)
  if (dryRun) return { outcome: 'DRY_RUN', channelMessage: dryRun, priorAttempts }

  const earlier = await resolveEarlierTry(returnId, who, log)
  if (earlier.done) return resultOf(earlier.done, priorAttempts)

  const answer = await sendRefund({
    returnId, amountCents, kind: last?.kind ?? 'CASH', reason: last?.reason ?? null, perLineAmounts: (last?.perLineAmounts as Record<string, number> | null) ?? null,
    notes: opts.force ? 'Manual retry' : 'Auto retry', actor: opts.actor ?? null, who,
    seenAtChannelCents: earlier.seenAtChannelCents, replaces: earlier.replaces,
    audit: { action: opts.force ? 'refund-retry-manual' : 'refund-retry-auto', metadata: { attemptNumber: priorAttempts + 1 } },
  }, log)
  return resultOf(answer, priorAttempts + 1)
}

/** Look at the channel for a refund without a clear answer. Never sends anything. */
export async function checkRefund(returnId: string, who: ReturnWho = SYSTEM, log: RouteLog = jobLog): Promise<RouteAnswer> {
  await noteLostSends(returnId)
  const ret = await prisma.return.findUnique({ where: { id: returnId }, select: { refundStatus: true, channel: true } })
  if (!ret) return new RouteAnswer(404, { error: 'Return not found' })
  const name = channelName(ret.channel)
  if (!['CHANNEL_UNKNOWN', 'CHANNEL_FAILED'].includes(ret.refundStatus)) return new RouteAnswer(409, { error: 'No refund of this return waits for a check.', code: 'NOTHING_TO_CHECK' })
  if (!READABLE.includes(ret.channel)) return new RouteAnswer(409, { error: `Nexus cannot read refunds on ${name}. Look there yourself.`, code: 'CHECK_CHANNEL' })
  const earlier = await resolveEarlierTry(returnId, who, log)
  return earlier.done ?? new RouteAnswer(200, { channelOutcome: 'NOT_FOUND', money: ret.refundStatus === 'CHANNEL_UNKNOWN' ? 'unknown' : 'failed', channelMessage: `${name} shows no refund for this return. No money moved. You can send it again.` })
}

/** Every "unknown" refund on a channel Nexus can read: looked at, confirmed when found. Sends nothing. */
export async function checkUnknownRefunds(limit = 25): Promise<{ looked: number; confirmed: number }> {
  await noteLostSends()
  const rows = await prisma.return.findMany({ where: { refundStatus: 'CHANNEL_UNKNOWN', channel: { in: READABLE } }, select: { id: true }, orderBy: { updatedAt: 'asc' }, take: limit })
  const counters = { looked: rows.length, confirmed: 0 }
  for (const { id } of rows) {
    try {
      const answer = await checkRefund(id)
      if (answer.ok && answer.body.channelOutcome === 'CONFIRMED') counters.confirmed++
    } catch (err) {
      logger.warn('refund check failed for one return', { returnId: id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return counters
}

/**
 * Sweep: find all Returns ready for retry and process them
 * sequentially. Caller controls the concurrency by setting `limit`
 * — default 25 per tick keeps the cron's wall time bounded even
 * when a backlog has accumulated. Channels rate-limit us anyway,
 * so serial is the right shape.
 */
export async function processRetryQueue(limit = 25): Promise<{
  scanned: number
  retried: number
  succeeded: number
  failed: number
  skipped: number
  givenUp: number
}> {
  const counters = { scanned: 0, retried: 0, succeeded: 0, failed: 0, skipped: 0, givenUp: 0 }
  await noteLostSends()

  // Pull a wider window than `limit` to give the per-row eligibility
  // check room to filter — some rows will be in backoff and skipped.
  const candidates = await prisma.return.findMany({
    where: { refundStatus: { in: ['CHANNEL_FAILED', 'CHANNEL_UNKNOWN'] } },
    select: { id: true },
    orderBy: { updatedAt: 'asc' }, // oldest-failure-first
    take: limit * 4,
  })

  for (const c of candidates) {
    if (counters.retried >= limit) break
    counters.scanned++
    const decision = await isRetryReady(c.id)
    if (!decision.ready) {
      if (decision.reason === 'max_attempts') counters.givenUp++
      else counters.skipped++
      continue
    }
    counters.retried++
    try {
      const r = await retryRefund(c.id, { actor: 'refund-retry-cron' })
      if (r.outcome === 'FAILED' || r.outcome === 'UNKNOWN') counters.failed++
      else if (r.outcome === 'SKIPPED' || r.outcome === 'REFUSED' || r.outcome === 'DRY_RUN') counters.skipped++
      else counters.succeeded++
    } catch (err) {
      counters.failed++
      logger.warn('refund-retry: per-return retry failed', {
        returnId: c.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  logger.info('refund-retry: sweep complete', counters)
  return counters
}
