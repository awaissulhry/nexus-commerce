/**
 * 🔴 The jobs of the rebuild do their work in EVERY business, each inside its own, with business profiles on, as in production.
 * A job without a business stops with "Select a business profile", and nobody sees it: the page just stays as it was.
 *
 * The real registrations, the real clustered cron and the real tables (PGlite, production policies). Only the clock, Redis and the
 * way out (`fetch`) are stand-ins: no channel, no carrier and no mail server is asked. Every name is made up.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace, workspaceIdForQuery } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const seen = vi.hoisted(() => ({ ticks: [] as Array<() => unknown>, photos: [] as string[], aplus: [] as string[] }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('node-cron', () => ({ default: { validate: () => true, schedule: (_when: string, run: () => unknown) => { seen.ticks.push(run); return { stop: () => undefined } } } }))
vi.mock('../lib/queue.js', async () => {
  const { fakeQueueModule } = await import('../test-support/fake-queue-module.js')
  const queue = fakeQueueModule()
  // A Redis that gives every lease it is asked for: who gets one is tested in lib/cron/workspace-lease.
  return { ...queue, buyerMessageSendQueue: queue.outboundSyncQueue, redis: { connection: { status: 'ready', eval: async () => 1 } } }
})
vi.mock('../services/images/media-publish.service.js', async (original) => ({ ...(await original<object>()), processPhotoPublishes: async () => { seen.photos.push(workspaceIdForQuery()); return 0 }, confirmSentPhotos: async () => 0 }))
vi.mock('../services/aplus/aplus-send.service.js', async (original) => ({ ...(await original<object>()), processAplusSends: async () => { seen.aplus.push(workspaceIdForQuery()); return 0 } }))

const A = LEGACY_WORKSPACE_ID, B = 'test_business_two', CLOSED = 'test_business_closed'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

/** `n` of each thing that is due, so that a count says whose it was. */
const due = (workspaceId: string, n: number) => inside(workspaceId, async () => {
  for (let i = 0; i < n; i++) {
    await db().aiTextRun.create({ data: { requestKey: `run-${i}`, expiresAt: ago(1) } })
    await db().buyerThread.create({ data: { channel: 'EMAIL', threadKey: `chat-${i}`, snoozedUntil: ago(1) } })
    const order = await db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: `N-${i}`, status: 'SHIPPED', totalPrice: '10', customerName: 'Prova', customerEmail: '', shippingAddress: {} } })
    const back = await db().return.create({ data: { orderId: order.id, channel: 'SHOPIFY', status: 'REQUESTED' } })
    const step = await db().returnChannelStep.create({ data: { returnId: back.id, channel: 'SHOPIFY', kind: 'YES', state: 'SENDING' } })
    await db().$executeRaw`UPDATE "ReturnChannelStep" SET "updatedAt" = now() - interval '1 day' WHERE id = ${step.id}`
    const list = await db().poTemplate.create({ data: { name: `list-${i}`, deletedAt: ago(1) } })
    await db().poSchedule.create({ data: { templateId: list.id, cadence: 'WEEKLY', startsAt: ago(60), nextRunAt: ago(1) } })
  }
})
const runs = (workspaceId: string) => inside(workspaceId, async () => Object.fromEntries(((await db().cronRun.findMany({ select: { jobName: true, status: true, outputSummary: true, errorMessage: true } })) as Array<{ jobName: string; status: string; outputSummary: string | null; errorMessage: string | null }>)
  .map((r) => [r.jobName, r.status === 'SUCCESS' ? r.outputSummary ?? '' : `${r.status}: ${r.errorMessage}`])))

const switches = ['NEXUS_ENABLE_SHOPIFY_RETURNS_READ', 'NEXUS_ENABLE_EBAY_MESSAGES_READ', 'NEXUS_ENABLE_SCHEDULED_PO', 'NEXUS_ENABLE_REFUND_RETRY']
let before: string | undefined
let starts: Array<() => void>
beforeAll(async () => {
  before = process.env.NEXUS_WORKSPACES_ENABLED
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  for (const name of switches) process.env[name] = '1'
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nothing may leave the machine') }))
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now()), ('${CLOSED}', 'Closed business', 'active', 'test', '${CLOSED}', now())`)
  await due(A, 1); await due(B, 2); await due(CLOSED, 1)
  await database.db.exec(`UPDATE "Workspace" SET status = 'archived' WHERE id = '${CLOSED}'`)
  // Loading the jobs is the slow part on a busy machine, so it is not in the time of a test.
  starts = await Promise.all([
    import('../jobs/ai-texts-retention.job.js').then((m) => m.startAiTextsRetentionCron), import('../jobs/channel-cancel-look.job.js').then((m) => m.startChannelCancelLookCron),
    import('../jobs/messages-tick.job.js').then((m) => m.startMessagesTickCron), import('../jobs/messages-retention.job.js').then((m) => m.startMessagesRetentionCron),
    import('../jobs/messages-automation.job.js').then((m) => m.startMessagesAutomationCron), import('../jobs/messages-ebay-read.job.js').then((m) => m.startMessagesEbayReadCron), import('../jobs/messages-meta-read.job.js').then((m) => m.startMessagesMetaReadCron),
    import('../jobs/price-sales.job.js').then((m) => m.startPriceSalesCron), import('../jobs/returns-desk.job.js').then((m) => m.startReturnsDeskCrons),
    // Not new, but the rebuild gave them new work.
    import('../jobs/repricing-evaluator.job.js').then((m) => m.startRepricingEvaluatorCron), import('../jobs/cert-expiry-alert.job.js').then((m) => m.startCertExpiryAlertCron),
    import('../jobs/rfm-scoring.job.js').then((m) => m.startRFMScoringCron), import('../jobs/readiness-pending.job.js').then((m) => m.startReadinessPendingCron), import('../jobs/refund-retry.job.js').then((m) => m.startRefundRetryCron),
    import('../jobs/my-mails.job.js').then((m) => m.startMyMailsCron), import('../jobs/mail-setup.job.js').then((m) => m.startMailSetupCron),
  ])
}, 300_000)
afterAll(async () => {
  for (const name of switches) delete process.env[name]
  if (before === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = before
  vi.unstubAllGlobals(); vi.useRealTimers()
  await database?.close()
})

describe('🔴 with business profiles on', () => {
  it('every new job of the clock runs in both businesses, and each counts only its own', async () => {
    for (const start of starts) start()
    for (const tick of seen.ticks) await tick()
    const [a, b] = [await runs(A), await runs(B)]
    const names = ['ai-texts-retention', 'channel-cancel-look', 'messages-tick', 'messages-retention', 'messages-automation', 'messages-ebay-read', 'messages-meta-read', 'price-sales', 'returns-tick', 'returns-claims', 'shopify-returns', 'cert-expiry-alert', 'refund-retry', 'my-mails', 'mail-setup']
    for (const one of [a, b]) {
      expect(Object.keys(one)).toEqual(expect.arrayContaining(names))
      expect(Object.entries(one).filter(([, words]) => /^(FAILED|RUNNING)/.test(words))).toEqual([])
    }
    expect([a['ai-texts-retention'], b['ai-texts-retention']]).toEqual(['deleted=1', 'deleted=2'])
    expect([a['messages-tick'], b['messages-tick']]).toEqual([expect.stringContaining('awake=1'), expect.stringContaining('awake=2')])
    expect([a['returns-tick'], b['returns-tick']]).toEqual([expect.stringContaining('unsure=1'), expect.stringContaining('unsure=2')])
    // A business that was closed is left alone. (Read as the owner of the tables: nobody may enter it any more.)
    expect((await database.db.query(`SELECT (SELECT count(*)::int FROM "CronRun" WHERE "workspaceId" = '${CLOSED}') AS runs, (SELECT count(*)::int FROM "AiTextRun" WHERE "workspaceId" = '${CLOSED}') AS drafts`)).rows).toEqual([{ runs: 0, drafts: 1 }])
  }, 120_000)

  it('the two senders of the worker ask in both businesses, never without one', async () => {
    const stops = [(await import('../workers/media-publish.worker.js')).startMediaPublishWorker(), (await import('../workers/aplus-send.worker.js')).startAplusSendWorker()]
    await vi.waitFor(() => expect([[...new Set(seen.photos)].sort(), [...new Set(seen.aplus)].sort()]).toEqual([[A, B].sort(), [A, B].sort()]), { timeout: 20_000 })
    for (const stop of stops) await stop()
  }, 60_000)

  it('the clock of repeated orders looks in both businesses', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { startScheduledPoCron, stopScheduledPoCron } = await import('../jobs/scheduled-po.job.js')
    startScheduledPoCron()
    vi.advanceTimersByTime(5 * 60_000)
    // A list in the bin ends its schedule: the smallest thing this clock does.
    await vi.waitFor(async () => expect((await database.db.query('SELECT DISTINCT "workspaceId" AS open FROM "PoSchedule" WHERE "isActive"')).rows).toEqual([{ open: CLOSED }]), { timeout: 20_000 })
    stopScheduledPoCron()
  }, 60_000)
})
