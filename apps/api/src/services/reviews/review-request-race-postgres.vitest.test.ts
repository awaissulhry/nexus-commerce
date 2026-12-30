/**
 * Review requests — nobody is asked twice, on a REAL multi-connection PostgreSQL (one connection cannot show a race). Amazon's request and
 * our mail are spies that take their time, so everybody who would send is still there when the first does.
 *
 *   the hourly run and three presses on the same orders at once · two "ask these" at the same moment, for orders with a request and without ·
 *   a run that died after it took a request
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it. Listed in SUITES of
 * scripts/run-real-postgres-tests.mjs. Invented ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), redis: { connection: null } }))
const wire = vi.hoisted(() => ({ calls: [] as string[] }))
const slowly = async (who: string) => { wire.calls.push(who); await new Promise((done) => setTimeout(done, 80)) }
vi.mock('./amazon-solicitations.service.js', async (original) => ({
  ...(await original<object>()),
  sendAmazonSolicitation: vi.fn(async (args: { amazonOrderId: string }) => { await slowly(args.amazonOrderId); return { ok: true, errorCode: 'OK' } }),
}))
vi.mock('../email/transport.js', async (original) => ({
  ...(await original<object>()),
  mailsLeave: vi.fn(async () => true), mailsHeldWords: vi.fn(async () => null), buyerMailsByThemselves: vi.fn(async () => ({ on: true, since: null })),
  sendEmail: vi.fn(async (mail: { to: string }) => { await slowly(mail.to); return { ok: true, provider: 'resend', dryRun: false } }),
}))

import { runReviewMailerOnce } from '../../jobs/review-request-mailer.job.js'
import { bulkReviewQueue } from './review-queue.service.js'
import { askForReviews } from './review-request.service.js'

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, async () => await work())
const together = (works: (() => Promise<unknown>)[]) => Promise.all(works.map((work) => inside(work)))
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)

describe.skipIf(!serverUrl)(`Review requests at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  let n = 0
  const make = (channel: 'AMAZON' | 'SHOPIFY', waits: Date | null) => inside(async () => {
    const k = ++n
    const order = await (database.client as any).order.create({ data: {
      channel, channelOrderId: `RACE-${k}`, marketplace: channel === 'AMAZON' ? 'IT' : null, status: 'DELIVERED', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Test', customerEmail: `race-${k}@example.test`,
      shippingAddress: { countryCode: 'IT' }, fulfillmentMethod: 'FBM', deliveredAt: daysAgo(10),
    } })
    if (waits) await (database.client as any).reviewRequest.create({ data: { orderId: order.id, channel, marketplace: order.marketplace, status: 'SCHEDULED', scheduledFor: waits } })
    return { id: order.id as string, who: channel === 'AMAZON' ? `RACE-${k}` : `race-${k}@example.test` }
  })
  const rows = () => inside(async () => (await (database.client as any).reviewRequest.findMany({ select: { orderId: true, status: true } })) as Array<{ orderId: string; status: string }>)

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await inside(async () => { await (database.client as any).brandSettings.create({ data: { contactEmail: 'shop@example.test', websiteUrl: 'https://shop.example.test' } }) })
  }, 180_000)
  beforeEach(async () => {
    vi.stubEnv('NEXUS_ENABLE_AMAZON_SOLICITATIONS', 'true')
    wire.calls.length = 0
    await inside(async () => { await (database.client as any).reviewRequest.deleteMany({}); await (database.client as any).order.deleteMany({}); await (database.client as any).cronRun.deleteMany({}) })
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 four senders read the same due requests: each buyer is written to once', async () => {
    const orders = [await make('AMAZON', daysAgo(1)), await make('SHOPIFY', daysAgo(1)), await make('AMAZON', daysAgo(1)), await make('SHOPIFY', daysAgo(1))]
    await together(Array.from({ length: 4 }, () => () => runReviewMailerOnce()))
    expect([...wire.calls].sort()).toEqual(orders.map((o) => o.who).sort())
    expect((await rows()).map((r) => r.status)).toEqual(['SENT', 'SENT', 'SENT', 'SENT'])
  })

  it('🔴 “ask these” three times at once, a “send now” and the hourly run: once each, one request for each order', async () => {
    for (let round = 0; round < 6; round++) {
      wire.calls.length = 0
      const orders = [await make('AMAZON', new Date(Date.now() + 86_400_000)), await make('SHOPIFY', null), await make('AMAZON', null), await make('SHOPIFY', daysAgo(1))]
      const ids = orders.map((o) => o.id)
      const waiting = await inside(async () => (await (database.client as any).reviewRequest.findMany({ where: { orderId: { in: ids } }, select: { id: true } })).map((r: { id: string }) => r.id))
      const later = (ms: number, work: () => Promise<unknown>) => async () => { await new Promise((done) => setTimeout(done, ms)); return work() }
      await together([
        () => askForReviews(ids, new Date(), 'many'), later(round * 5, () => askForReviews(ids, new Date(), 'many')), later(round * 11, () => askForReviews(ids)),
        later(round * 7, () => bulkReviewQueue({ ids: waiting, action: 'send-now' })), later(round * 9, () => runReviewMailerOnce()),
      ])
      // Whoever came second may have left a request for the next run: it goes now, and still nobody hears twice.
      await inside(() => runReviewMailerOnce())
      const times = new Map<string, number>()
      for (const who of wire.calls) times.set(who, (times.get(who) ?? 0) + 1)
      expect([...times.values()].filter((t) => t > 1), `round ${round}: ${wire.calls.join(', ')}`).toEqual([])
      expect((await rows()).filter((r) => ids.includes(r.orderId))).toHaveLength(4)
    }
  })

  it('a run that died after it took a request: nobody writes to the buyer at once, and it is due again later', async () => {
    const order = await make('SHOPIFY', daysAgo(1))
    const { sendEmail } = await import('../email/transport.js')
    vi.mocked(sendEmail).mockImplementationOnce(async () => { wire.calls.push('died'); throw new Error('the process died') })
    await inside(() => runReviewMailerOnce())
    await inside(() => runReviewMailerOnce())
    expect(wire.calls).toEqual(['died'])
    const [row] = await inside(async () => await (database.client as any).reviewRequest.findMany({ where: { orderId: order.id }, select: { status: true, scheduledFor: true } }))
    expect(row.status).toBe('SCHEDULED')
    expect(row.scheduledFor.getTime() - Date.now()).toBeGreaterThan(20 * 60_000)
  })
})
