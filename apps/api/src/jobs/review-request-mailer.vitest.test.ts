/**
 * Reviews area PR C (B9) — the ONE sender. `runReviewMailerOnce({ onlyIds })` ("Send now" on the Requests page) sends
 * only those requests: no delivery sweep, no scheduling of new orders, no other failed request brought back. Every
 * run says what it did per channel and per market; a paused business sends nothing.
 *
 * Everything outside is mocked: the database is a fake, Amazon's "Request a Review" and our e-mail are spies.
 * Nothing is sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  /** The name Shopify gave the order (orders/number-for-buyer.ts). */
  $queryRaw: vi.fn(async () => [] as Array<{ name: string | null }>),
  // An updateMany is the hourly run bringing retries back, or a run that takes ONE request before it writes (count 1 = it is the only one).
  reviewRequest: { updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) },
  reviewSentimentCheck: { update: vi.fn(async () => ({})) },
  reviewSendWindow: { findMany: vi.fn(async () => [] as unknown[]) },
  // The shop's own review page (review-links.service.ts): no store, no website.
  channelConnection: { findMany: vi.fn(async () => [] as unknown[]) },
  brandSettings: { findFirst: vi.fn(async () => null) },
  // No mail service of its own (Settings › Mail): the lines of the server count.
  businessMail: { findFirst: vi.fn(async () => null) },
}))
const spies = vi.hoisted(() => ({
  schedulePendingOrders: vi.fn(async () => ({ examined: 0, scheduled: 0, skipped: 0, errors: 0 })),
  sendAmazonSolicitation: vi.fn(),
  sendReviewRequestEmail: vi.fn(),
  sendSentimentCheckEmail: vi.fn(),
  readReviewMailerState: vi.fn(async () => ({ isPaused: false, pausedReason: null, pausedAt: null, pausedBy: null })),
  applyShipDeliveryHeuristic: vi.fn(async () => ({ scanned: 0, updated: 0 })),
}))

vi.mock('../db.js', () => ({ default: db }))
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: vi.fn(() => true) } }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../utils/cron-observability.js', () => ({ recordCronRun: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()) }))
vi.mock('../services/reviews/review-scheduler.service.js', () => ({ schedulePendingOrders: spies.schedulePendingOrders, buildReviewUrl: vi.fn(() => 'https://review.example/leave') }))
vi.mock('../services/reviews/amazon-solicitations.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendAmazonSolicitation: spies.sendAmazonSolicitation,
}))
vi.mock('../services/reviews/review-request-email.service.js', () => ({ sendReviewRequestEmail: spies.sendReviewRequestEmail }))
vi.mock('../services/reviews/sentiment-check-email.service.js', () => ({ sendSentimentCheckEmail: spies.sendSentimentCheckEmail, resolveLocaleForMarketplace: vi.fn(() => 'it') }))
vi.mock('../services/reviews/review-mailer-state.service.js', () => ({ readReviewMailerState: spies.readReviewMailerState }))
vi.mock('../services/reviews/orders-delivered-backfill.service.js', () => ({ applyShipDeliveryHeuristic: spies.applyShipDeliveryHeuristic }))
vi.mock('../services/reviews/review-pipeline-health.service.js', () => ({
  computeReviewPipelineFreshness: vi.fn(async () => ({ deliveryStale: false, schedulingStalled: false, warnings: [] })),
}))

import { runReviewMailerCron, runReviewMailerOnce } from './review-request-mailer.job.js'

const DAY = 86_400_000
const due = (id: string, channel: string, marketplace: string | null, deliveredDaysAgo: number, over: Record<string, unknown> = {}) => ({
  id, status: 'SCHEDULED', attemptCount: 0, sentimentCheck: null, rule: { fallbackOnNoResponse: true },
  order: {
    id: `o-${id}`, channel, channelOrderId: `ORDER-${id}`, marketplace, deliveredAt: new Date(Date.now() - deliveredDaysAgo * DAY),
    customerEmail: `${id}@example.com`, customerName: 'Test Buyer', items: [{ product: { name: 'Test jacket', productType: 'jacket' } }],
    status: 'DELIVERED', cancelledAt: null as Date | null, returns: [] as { status: string; refundStatus: string }[], financialTransactions: [] as { id: string }[], buyerThreads: [] as { topic: string | null; state: string }[],
  },
  ...over,
})
/** The requests a run took before it wrote to their buyers. */
const takenIds = () => db.reviewRequest.updateMany.mock.calls.filter(([arg]) => arg.where.status === 'SCHEDULED').map(([arg]) => arg.where.id)
const TOO_EARLY = "HTTP 403 — You can't use this feature to request a review outside the 5-30 day range after the order delivery date."

beforeEach(() => {
  vi.clearAllMocks()
  spies.readReviewMailerState.mockResolvedValue({ isPaused: false, pausedReason: null, pausedAt: null, pausedBy: null })
  db.reviewRequest.findMany.mockResolvedValue([])
  db.reviewSendWindow.findMany.mockResolvedValue([])
})

describe('runReviewMailerOnce', () => {
  it('onlyIds: sends only those requests; no sweep, no scheduling, no retries brought back', async () => {
    db.reviewRequest.findMany.mockResolvedValue([due('r1', 'AMAZON', 'IT', 8)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    const result = await runReviewMailerOnce({ onlyIds: ['r1', 'r1', 'r2'] })

    const where = db.reviewRequest.findMany.mock.calls[0][0].where
    expect(where).toMatchObject({ status: 'SCHEDULED', id: { in: ['r1', 'r2'] } })
    expect(spies.applyShipDeliveryHeuristic).not.toHaveBeenCalled()
    expect(spies.schedulePendingOrders).not.toHaveBeenCalled()
    expect(takenIds()).toEqual(['r1'])
    expect(db.reviewRequest.updateMany).toHaveBeenCalledTimes(1)
    expect(spies.sendAmazonSolicitation).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ sent: 1, scheduled: 0, retried: 0, byChannel: { AMAZON: { sent: 1, failed: 0, skipped: 0, tooEarly: 0 } }, byMarket: { 'AMAZON:IT': { sent: 1 } } })
  })

  it('🔴 a request that another run took a moment ago is left to it: nobody is written to twice; each mail carries one key for all its tries', async () => {
    const check = { sentimentCheck: { id: 'c9', token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null } }
    db.reviewRequest.findMany.mockResolvedValue([due('mine', 'SHOPIFY', null, 12), due('theirs', 'SHOPIFY', null, 12), due('theirs-too', 'AMAZON', 'IT', 8), due('asks', 'SHOPIFY', null, 12, check)])
    db.reviewRequest.updateMany.mockImplementation(async ({ where }: any) => ({ count: String(where.id).startsWith('theirs') ? 0 : 1 }))
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: false })
    const result = await runReviewMailerOnce({ onlyIds: ['mine', 'theirs', 'theirs-too', 'asks'] })
    db.reviewRequest.updateMany.mockImplementation(async () => ({ count: 1 }))
    expect(spies.sendReviewRequestEmail.mock.calls.map(([m]) => [m.channelOrderId, m.onceKey])).toEqual([['ORDER-mine', 'review-request-mine']])
    expect(spies.sendSentimentCheckEmail.mock.calls.map(([m]) => m.onceKey)).toEqual(['review-check-c9'])
    expect(spies.sendAmazonSolicitation).not.toHaveBeenCalled()
    expect(result).toMatchObject({ sent: 1, sentimentEmails: 1, failed: 0, skipped: 0 })
    expect(db.reviewRequest.update.mock.calls.map(([arg]) => arg.where.id)).toEqual(['mine', 'asks'])
  })

  it('onlyIds empty: nothing is read or sent', async () => {
    const result = await runReviewMailerOnce({ onlyIds: [] })
    expect(db.reviewRequest.findMany).not.toHaveBeenCalled()
    expect(spies.sendAmazonSolicitation).not.toHaveBeenCalled()
    expect(result).toMatchObject({ sent: 0, due: 0, byChannel: {}, byMarket: {} })
  })

  it('the hourly run: sweeps, schedules, brings retries back, and counts per channel and market', async () => {
    db.reviewRequest.findMany.mockResolvedValue([
      due('a1', 'AMAZON', 'IT', 8),
      due('a2', 'AMAZON', 'DE', 6),
      due('a3', 'AMAZON', 'DE', 2),
      due('e1', 'EBAY', 'IT', 12),
      due('s1', 'SHOPIFY', null, 12),
    ])
    spies.sendAmazonSolicitation.mockImplementation(async ({ amazonOrderId }: { amazonOrderId: string }) =>
      amazonOrderId === 'ORDER-a2' ? { ok: false, errorCode: 'OUTSIDE_WINDOW', errorMessage: TOO_EARLY } : { ok: true, errorCode: 'OK' })
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: false, dryRun: false, error: 'boom' })

    const result = await runReviewMailerOnce()

    expect(spies.applyShipDeliveryHeuristic).toHaveBeenCalledTimes(1)
    expect(spies.schedulePendingOrders).toHaveBeenCalledTimes(1)
    expect(db.reviewRequest.updateMany.mock.calls.filter(([arg]) => arg.where.status === 'FAILED')).toHaveLength(1)
    expect(db.reviewRequest.findMany.mock.calls[0][0].where.id).toBeUndefined()
    // a3 is before our day 4: not sent, waits.
    expect(spies.sendAmazonSolicitation).toHaveBeenCalledTimes(2)
    // e1 (eBay) is not e-mailed: eBay asks the buyer itself (Owner, 2026-10-27). Only s1 (Shopify) gets our e-mail.
    expect(spies.sendReviewRequestEmail).toHaveBeenCalledTimes(1)
    expect(spies.sendReviewRequestEmail.mock.calls[0][0]).toMatchObject({ channel: 'SHOPIFY' })
    expect(result).toMatchObject({ sent: 1, failed: 1, skipped: 3, tooEarly: 2 })
    expect(result.byChannel).toEqual({
      AMAZON: { sent: 1, failed: 0, skipped: 0, tooEarly: 2 },
      EBAY: { sent: 0, failed: 0, skipped: 1, tooEarly: 0 },
      SHOPIFY: { sent: 0, failed: 1, skipped: 0, tooEarly: 0 },
    })
    expect(result.byMarket).toEqual({
      'AMAZON:IT': { sent: 1, failed: 0, skipped: 0, tooEarly: 0 },
      'AMAZON:DE': { sent: 0, failed: 0, skipped: 0, tooEarly: 2 },
      'EBAY:IT': { sent: 0, failed: 0, skipped: 1, tooEarly: 0 },
      'SHOPIFY:': { sent: 0, failed: 1, skipped: 0, tooEarly: 0 },
    })
    // Amazon's "too early" stays queued for tomorrow; it uses up no try.
    const a2 = db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === 'a2')![0].data
    expect(a2).toMatchObject({ status: 'SCHEDULED', providerResponseCode: 'OUTSIDE_WINDOW' })
    expect(a2.attemptCount).toBeUndefined()
  })

  it('a return, a refund or a cancel since the request was planned: the buyer is not asked, with the reason', async () => {
    const since = (id: string, channel: string, order: Record<string, unknown>, over: Record<string, unknown> = {}) => {
      const row = due(id, channel, channel === 'AMAZON' ? 'IT' : null, 12, over)
      return { ...row, order: { ...row.order, ...order } }
    }
    const check = { id: 'c1', token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null }
    db.reviewRequest.findMany.mockResolvedValue([
      since('open', 'SHOPIFY', { returns: [{ status: 'REQUESTED', refundStatus: 'PENDING' }] }),
      since('open-amazon', 'AMAZON', { returns: [{ status: 'RECEIVED', refundStatus: 'PENDING' }] }),
      since('open-check', 'SHOPIFY', { returns: [{ status: 'IN_TRANSIT', refundStatus: 'PENDING' }] }, { sentimentCheck: check }),
      since('paid-back', 'SHOPIFY', { returns: [{ status: 'REFUNDED', refundStatus: 'REFUNDED' }] }),
      since('paid-back-on-the-shelf', 'SHOPIFY', { returns: [{ status: 'RESTOCKED', refundStatus: 'REFUNDED' }] }),
      since('money-record', 'AMAZON', { financialTransactions: [{ id: 't1' }] }),
      since('cancelled', 'SHOPIFY', { status: 'CANCELLED' }),
      since('sent-back', 'AMAZON', { status: 'RETURNED' }),
      since('refused-return', 'SHOPIFY', { returns: [{ status: 'REJECTED', refundStatus: 'PENDING' }] }),
      since('fine', 'AMAZON', {}),
    ])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: false })

    const result = await runReviewMailerOnce()

    expect(spies.sendAmazonSolicitation.mock.calls.map(([call]) => call.amazonOrderId)).toEqual(['ORDER-fine'])
    // A return that was refused is settled: this buyer is asked as before.
    expect(spies.sendReviewRequestEmail.mock.calls.map(([call]) => call.to)).toEqual(['refused-return@example.com'])
    expect(spies.sendSentimentCheckEmail).not.toHaveBeenCalled()
    const written = Object.fromEntries(db.reviewRequest.update.mock.calls.map(([arg]) => [arg.where.id, arg.data]))
    const why = Object.fromEntries(Object.entries(written).filter(([, data]) => data.status === 'SUPPRESSED').map(([id, data]) => [id, data.suppressedReason]))
    expect(why).toEqual({
      open: 'rule_exclusion:has_active_return', 'open-amazon': 'rule_exclusion:has_active_return', 'open-check': 'rule_exclusion:has_active_return',
      'paid-back': 'rule_exclusion:has_refund', 'paid-back-on-the-shelf': 'rule_exclusion:has_refund', 'money-record': 'rule_exclusion:has_refund', cancelled: 'rule_exclusion:is_cancelled', 'sent-back': 'rule_exclusion:has_active_return',
    })
    expect(result).toMatchObject({ due: 10, sent: 2, skipped: 8, failed: 0 })
    // What decides is really read: without these fields the check would pass everybody.
    expect(db.reviewRequest.findMany.mock.calls[0][0].include.order.select).toMatchObject({ status: true, cancelledAt: true, returns: { select: { status: true, refundStatus: true } }, financialTransactions: { where: { transactionType: 'Refund' } } })
  })

  it('Messages: while a chat about a problem, a return or the size is open the request waits; when it is done the buyer is asked like every buyer', async () => {
    const since = (id: string, channel: string, chats: { topic: string | null; state: string }[], days = 12) => {
      const row = due(id, channel, channel === 'AMAZON' ? 'IT' : null, days)
      return { ...row, order: { ...row.order, buyerThreads: chats } }
    }
    db.reviewRequest.findMany.mockResolvedValue([
      since('broken', 'SHOPIFY', [{ topic: 'PROBLEM', state: 'TO_ANSWER' }]),
      since('size', 'AMAZON', [{ topic: 'SIZE', state: 'WAITING' }]),
      since('shop-weeks-ago', 'SHOPIFY', [{ topic: 'RETURN', state: 'TO_ANSWER' }], 50),
      // Our own mail has a last day too: two months after the delivery nobody is asked any more, open chat or not.
      since('shop-long-ago', 'SHOPIFY', [{ topic: 'RETURN', state: 'TO_ANSWER' }], 200),
      since('amazon-last-day', 'AMAZON', [{ topic: 'PROBLEM', state: 'TO_ANSWER' }], 29.9),
      since('broken-and-settled', 'SHOPIFY', [{ topic: 'PROBLEM', state: 'DONE' }]),
      since('sent-back-and-settled', 'AMAZON', [{ topic: 'RETURN', state: 'DONE' }]),
      since('another-topic', 'SHOPIFY', [{ topic: 'SIZE', state: 'DONE' }, { topic: 'DELIVERY', state: 'TO_ANSWER' }]),
    ])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    const result = await runReviewMailerOnce()
    expect(spies.sendAmazonSolicitation.mock.calls.map(([call]) => call.amazonOrderId)).toEqual(['ORDER-sent-back-and-settled'])
    expect(spies.sendReviewRequestEmail.mock.calls.map(([call]) => call.to)).toEqual(['broken-and-settled@example.com', 'another-topic@example.com'])
    const written = (id: string) => db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === id)![0].data
    for (const id of ['broken', 'size', 'shop-weeks-ago']) {
      expect(written(id)).toEqual({ scheduledFor: expect.any(Date), providerResponseCode: 'CHAT_OPEN' })
      expect(written(id).scheduledFor.getTime()).toBeGreaterThan(Date.now())
    }
    expect(written('amazon-last-day')).toMatchObject({ status: 'SUPPRESSED', providerResponseCode: 'CHAT_OPEN' })
    expect(written('shop-long-ago')).toMatchObject({ status: 'SUPPRESSED', providerResponseCode: 'TOO_LATE' })
    expect(result).toMatchObject({ due: 8, sent: 3, skipped: 2, waitingForChat: 3 })
    expect(db.reviewRequest.findMany.mock.calls[0][0].include.order.select.buyerThreads).toEqual({ where: { kind: 'BUYER', deletedAt: null }, select: { topic: true, state: true } })
  })

  it('one request a person looked at goes out in spite of the chat, never in spite of a refund', async () => {
    const row = due('r1', 'SHOPIFY', null, 12)
    const chat = { ...row, order: { ...row.order, buyerThreads: [{ topic: 'PROBLEM', state: 'TO_ANSWER' }] } }
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    db.reviewRequest.findMany.mockResolvedValue([chat])
    expect(await runReviewMailerOnce({ onlyIds: ['r1'] })).toMatchObject({ sent: 0, waitingForChat: 1 })
    expect(await runReviewMailerOnce({ onlyIds: ['r1'], afterALook: true })).toMatchObject({ sent: 1 })
    db.reviewRequest.findMany.mockResolvedValue([{ ...chat, order: { ...chat.order, returns: [{ status: 'REFUNDED', refundStatus: 'REFUNDED' }] } }])
    expect(await runReviewMailerOnce({ onlyIds: ['r1'], afterALook: true })).toMatchObject({ sent: 0, skipped: 1 })
  })

  it('email sending switched off: our email requests are SKIPPED in words, never SENT', async () => {
    db.reviewRequest.findMany.mockResolvedValue([due('s1', 'SHOPIFY', null, 12), due('s2', 'SHOPIFY', 'IT', 12)])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: true })
    const result = await runReviewMailerOnce({ onlyIds: ['s1', 's2'] })
    expect(result).toMatchObject({ sent: 0, skipped: 2 })
    for (const id of ['s1', 's2']) {
      const data = db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === id)![0].data
      expect(data).toMatchObject({ status: 'SKIPPED', providerResponseCode: 'EMAIL_OFF', suppressedReason: 'Email sending is off' })
      expect(data.sentAt).toBeUndefined()
    }
  })

  it('sending opens after a long time: what is too old is not asked, so nothing old goes out in a wave', async () => {
    const check = { sentimentCheck: { id: 'c1', token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null } }
    db.reviewRequest.findMany.mockResolvedValue([
      due('old', 'SHOPIFY', null, 61), due('old-check', 'SHOPIFY', null, 61, check), due('right', 'SHOPIFY', null, 59),
      due('late-rule', 'SHOPIFY', null, 61, { rule: { fallbackOnNoResponse: true, sendDelayDays: 55 } }), due('a-old', 'AMAZON', 'IT', 40, check),
    ])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    await runReviewMailerOnce({ onlyIds: ['old', 'old-check', 'right', 'late-rule', 'a-old'] })
    expect(spies.sendReviewRequestEmail.mock.calls.map(([m]) => m.channelOrderId)).toEqual(['ORDER-right', 'ORDER-late-rule'])
    expect(spies.sendSentimentCheckEmail).not.toHaveBeenCalled()
    expect(spies.sendAmazonSolicitation).not.toHaveBeenCalled()
    const end = (id: string) => db.reviewRequest.update.mock.calls.filter(([arg]) => arg.where.id === id).at(-1)![0].data
    for (const id of ['old', 'old-check']) expect(end(id)).toMatchObject({ status: 'SUPPRESSED', providerResponseCode: 'TOO_LATE' })
    expect(end('a-old')).toMatchObject({ status: 'SKIPPED' })
  })

  it('one old request a person opened and sent goes out: they looked at it', async () => {
    db.reviewRequest.findMany.mockResolvedValue([due('old', 'SHOPIFY', null, 90)])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    expect(await runReviewMailerOnce({ onlyIds: ['old'], afterALook: true })).toMatchObject({ sent: 1 })
  })

  it('email sending switched off: "How was it?" does not wait and pile up; Amazon\'s request waits', async () => {
    const check = (id: string) => ({ sentimentCheck: { id, token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null } })
    db.reviewRequest.findMany.mockResolvedValue([due('s1', 'SHOPIFY', null, 12, check('c1')), due('a1', 'AMAZON', 'IT', 12, check('c2'))])
    spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: true })
    expect(await runReviewMailerOnce({ onlyIds: ['s1', 'a1'] })).toMatchObject({ sent: 0, skipped: 2, sentimentEmails: 0 })
    expect(db.reviewRequest.update.mock.calls.map(([arg]) => [arg.where.id, arg.data.providerResponseCode])).toEqual([['s1', 'EMAIL_OFF']])
  })

  it('answered "How was it?", happy or not: our own review mail ends the same way; Amazon asks every buyer the same', async () => {
    const answered = (response: string) => ({ sentimentCheck: { id: `c-${response}`, token: 'TOKEN', response, sentimentEmailSentAt: new Date(Date.now() - DAY) } })
    db.reviewRequest.findMany.mockResolvedValue([
      due('happy', 'SHOPIFY', null, 12, answered('POSITIVE')), due('sad', 'SHOPIFY', null, 12, answered('NEGATIVE')),
      due('a-happy', 'AMAZON', 'IT', 12, answered('POSITIVE')), due('a-sad', 'AMAZON', 'IT', 12, answered('NEGATIVE')),
    ])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, status: 'sent' })
    await runReviewMailerOnce({ onlyIds: ['happy', 'sad', 'a-happy', 'a-sad'] })
    expect(spies.sendReviewRequestEmail).not.toHaveBeenCalled()
    expect(spies.sendAmazonSolicitation).toHaveBeenCalledTimes(2)
    const ends = (id: string) => { const { status, providerResponseCode, suppressedReason } = db.reviewRequest.update.mock.calls.filter(([arg]) => arg.where.id === id).at(-1)![0].data; return { status, providerResponseCode, suppressedReason } }
    expect(ends('happy')).toMatchObject({ status: 'SKIPPED', providerResponseCode: 'ANSWERED_ON_PAGE' })
    expect(ends('sad')).toEqual(ends('happy'))
    expect(ends('a-sad')).toEqual(ends('a-happy'))
  })

  it('"How was it?" goes out in the language of the buyer\'s country, the one its page speaks', async () => {
    db.reviewRequest.findMany.mockResolvedValue([due('fr1', 'SHOPIFY', null, 12, { sentimentCheck: { id: 'c1', token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null } })].map((row) => ({ ...row, order: { ...row.order, shippingAddress: { country_code: 'FR' } } })))
    spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: false })
    await runReviewMailerOnce({ onlyIds: ['fr1'] })
    expect(spies.sendSentimentCheckEmail.mock.calls[0][0]).toMatchObject({ locale: 'fr', channelOrderId: 'ORDER-fr1' })
  })

  it('eBay: never e-mailed (Owner, 2026-10-27) — a waiting eBay request ends not asked, before any e-mail, the "How was it?" check included', async () => {
    const check = { id: 'c1', token: 'TOKEN', response: 'NONE', sentimentEmailSentAt: null }
    db.reviewRequest.findMany.mockResolvedValue([due('e1', 'EBAY', 'DE', 12), due('e2', 'EBAY', 'IT', 12, { sentimentCheck: check })])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: false })
    const result = await runReviewMailerOnce({ onlyIds: ['e1', 'e2'] })
    expect(spies.sendReviewRequestEmail).not.toHaveBeenCalled()
    expect(spies.sendSentimentCheckEmail).not.toHaveBeenCalled()
    expect(db.reviewSentimentCheck.update).not.toHaveBeenCalled()
    expect(result).toMatchObject({ sent: 0, failed: 0, skipped: 2, sentimentEmails: 0 })
    for (const id of ['e1', 'e2']) {
      const data = db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === id)![0].data
      expect(data).toEqual({ status: 'SKIPPED', providerResponseCode: 'EBAY_ASKS', suppressedReason: 'Not sent — eBay asks the buyer for feedback itself', nextRetryAt: null })
    }
  })

  it('N3 — our e-mail carries the asking rule’s own text for the buyer’s language; without one, the standard text', async () => {
    const it_ = { subject: 'Com’è {product}?', body: 'Ciao {first_name}\n\n{review_button}\n\nBasta email? {unsubscribe_link}' }
    const en = { subject: 'How is your {product}?', body: 'Hi {first_name}\n\n{review_button}\n\nStop? {unsubscribe_link}' }
    db.reviewRequest.findMany.mockResolvedValue([
      due('it', 'SHOPIFY', 'IT', 12, { rule: { fallbackOnNoResponse: true, emailText: { it: it_ } } }),
      due('uk', 'SHOPIFY', 'UK', 12, { rule: { fallbackOnNoResponse: true, emailText: { it: it_, en } } }),
      // A rule with only Italian text of its own: a French buyer gets the standard French text, never the Italian one.
      due('fr', 'SHOPIFY', 'FR', 12, { rule: { fallbackOnNoResponse: true, emailText: { it: it_ } } }),
      // No rule (asked by hand) and a text the check refuses: the standard text.
      due('none', 'SHOPIFY', 'IT', 12, { rule: null }),
      due('bad', 'SHOPIFY', 'UK', 12, { rule: { fallbackOnNoResponse: true, emailText: { en: { ...en, subject: 'Get a discount' } } } }),
    ])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    await runReviewMailerOnce({ onlyIds: ['it', 'uk', 'fr', 'none', 'bad'] })
    const by = Object.fromEntries(spies.sendReviewRequestEmail.mock.calls.map(([arg]) => [arg.channelOrderId, { locale: arg.locale, ruleText: arg.ruleText }]))
    expect(by).toEqual({
      'ORDER-it': { locale: 'it', ruleText: it_ },
      'ORDER-uk': { locale: 'en', ruleText: en },
      'ORDER-fr': { locale: 'fr', ruleText: null },
      'ORDER-none': { locale: 'it', ruleText: null },
      'ORDER-bad': { locale: 'en', ruleText: null },
    })
  })

  it('🔴 the buyer reads the number that Shopify told them, never our inner one', async () => {
    db.$queryRaw.mockResolvedValue([{ name: '#1499' }])
    db.reviewRequest.findMany.mockResolvedValue([due('n1', 'SHOPIFY', 'IT', 12)])
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false })
    await runReviewMailerOnce({ onlyIds: ['n1'] })
    expect(spies.sendReviewRequestEmail.mock.calls[0][0].channelOrderId).toBe('#1499')
    db.$queryRaw.mockResolvedValue([])
  })

  it('🔴 the hourly job alone writes to no buyer until the switch for it is on; Amazon asks as before; a press sends at once', async () => {
    const both = () => [due('a1', 'AMAZON', 'IT', 8), due('s1', 'SHOPIFY', null, 12), due('s2', 'SHOPIFY', null, 12, { sentimentCheck: { id: 'c1', token: 't', response: 'NONE', sentimentEmailSentAt: null } })]
    db.reviewRequest.findMany.mockImplementation(async () => both())
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    spies.sendReviewRequestEmail.mockResolvedValue({ ok: true, dryRun: false }); spies.sendSentimentCheckEmail.mockResolvedValue({ ok: true, dryRun: false })
    const mails = () => [spies.sendAmazonSolicitation, spies.sendReviewRequestEmail, spies.sendSentimentCheckEmail].map((spy) => spy.mock.calls.length)
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '')
    await runReviewMailerCron()
    expect(mails()).toEqual([1, 0, 0])
    expect(db.reviewRequest.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1' }, data: expect.objectContaining({ status: 'SKIPPED', providerResponseCode: 'EMAIL_OFF' }) }))
    await runReviewMailerOnce()
    expect(mails()).toEqual([2, 1, 1])
    vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', '1')
    await runReviewMailerCron()
    expect(mails()).toEqual([3, 2, 2])
    vi.unstubAllEnvs()
  })

  it('paused: nothing is read or sent, also with onlyIds', async () => {
    spies.readReviewMailerState.mockResolvedValue({ isPaused: true, pausedReason: 'checking a rule', pausedAt: new Date(), pausedBy: 'user-1' })
    const result = await runReviewMailerOnce({ onlyIds: ['r1'] })
    expect(result).toMatchObject({ paused: true, sent: 0, byChannel: {}, byMarket: {} })
    expect(db.reviewRequest.findMany).not.toHaveBeenCalled()
    expect(spies.sendAmazonSolicitation).not.toHaveBeenCalled()
    expect(spies.sendReviewRequestEmail).not.toHaveBeenCalled()
  })
})

// Live audit B05 — many Amazon requests went out between 22:00 and 06:00, every one a retry: the hourly run sent a
// due row at whatever hour it ran, and "too early" retries were set to now + 24 h (an hour later each day).
describe('send hours (live audit B05)', () => {
  // Every day 19:00 Rome (the Timing table), Mon 26 Oct 2026 — Rome is UTC+1.
  const WINDOWS = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ marketplace: '*', dayOfWeek: d, hourLocal: 19, dayRank: 1, isActive: true }))
  const at = (iso: string) => vi.setSystemTime(new Date(iso))
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    db.reviewSendWindow.findMany.mockResolvedValue(WINDOWS)
  })
  afterEach(() => vi.useRealTimers())

  it('the hourly run sends inside the send hours; a request due at night waits for the next send hour', async () => {
    at('2026-10-26T23:00:00Z') // Tue 00:00 Rome
    db.reviewRequest.findMany.mockResolvedValue([due('n1', 'AMAZON', 'IT', 8)])
    const result = await runReviewMailerOnce({ sendHours: true })
    expect(spies.sendAmazonSolicitation).not.toHaveBeenCalled()
    expect(db.reviewRequest.update).toHaveBeenCalledWith({ where: { id: 'n1' }, data: { scheduledFor: new Date('2026-10-27T18:00:00Z') } })
    expect(result).toMatchObject({ sent: 0, waitingForSendHour: 1 })

    vi.clearAllMocks()
    db.reviewSendWindow.findMany.mockResolvedValue(WINDOWS)
    at('2026-10-27T18:00:30Z') // Tue 19:00 Rome
    db.reviewRequest.findMany.mockResolvedValue([due('n1', 'AMAZON', 'IT', 9)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    expect(await runReviewMailerOnce({ sendHours: true })).toMatchObject({ sent: 1, waitingForSendHour: 0 })
  })

  it('a person’s run sends what is due at once, whatever the hour', async () => {
    at('2026-10-26T23:00:00Z')
    db.reviewRequest.findMany.mockResolvedValue([due('p1', 'AMAZON', 'IT', 8)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    expect(await runReviewMailerOnce()).toMatchObject({ sent: 1 })
    expect(await runReviewMailerOnce({ onlyIds: ['p1'] })).toMatchObject({ sent: 1 })
  })

  it('Amazon’s "too early" is tried again at tomorrow’s send hour, not now + 24 h', async () => {
    at('2026-10-26T18:00:40Z') // Mon 19:00:40 Rome
    db.reviewRequest.findMany.mockResolvedValue([due('t1', 'AMAZON', 'IT', 5)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: false, errorCode: 'OUTSIDE_WINDOW', errorMessage: TOO_EARLY })
    await runReviewMailerOnce({ sendHours: true })
    const data = db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === 't1')![0].data
    expect(data).toMatchObject({ status: 'SCHEDULED', scheduledFor: new Date('2026-10-27T18:00:00Z') })
  })

  it('a request whose next send hour would pass Amazon’s last day goes now: the hour never costs a request', async () => {
    at('2026-10-26T23:00:00Z')
    // Delivered 29.99 days ago: day 30 ends before tomorrow's 19:00.
    db.reviewRequest.findMany.mockResolvedValue([due('l1', 'AMAZON', 'IT', 29.99)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: true, errorCode: 'OK' })
    expect(await runReviewMailerOnce({ sendHours: true })).toMatchObject({ sent: 1, waitingForSendHour: 0 })
  })

  it('a failed send comes back at the send hour after its back-off, never at night', async () => {
    at('2026-10-26T18:30:00Z') // Mon 19:30 Rome; +4 h = 23:30 → Tue 19:00
    db.reviewRequest.findMany.mockResolvedValue([due('f1', 'AMAZON', 'IT', 8)])
    spies.sendAmazonSolicitation.mockResolvedValue({ ok: false, errorCode: 'HTTP_500', errorMessage: 'Amazon did not answer' })
    await runReviewMailerOnce({ sendHours: true })
    const data = db.reviewRequest.update.mock.calls.find(([arg]) => arg.where.id === 'f1')![0].data
    expect(data).toMatchObject({ status: 'FAILED', nextRetryAt: new Date('2026-10-27T18:00:00Z') })
  })
})
