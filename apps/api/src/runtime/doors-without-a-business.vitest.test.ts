/**
 * 🔴 Work that starts by itself, or that somebody outside starts, has no business: no request, no cron and no queued job gave it one.
 * With business profiles on (live) the database client then stops it with "Select a business profile.", and nobody sees it. So each of
 * these doors goes to every active business itself. Every one is opened here as the process opens it: bare.
 *
 * The real tables (PGlite, production policies) with two businesses and a closed one. Only the clock, Amazon's queue and the bus of the
 * orders page are stand-ins. (The crons and the timers of the jobs: new-jobs-two-businesses.vitest.test.ts.)
 */
import { createHash } from 'node:crypto'
import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, requireWorkspace, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const seen = vi.hoisted(() => ({ notices: [] as Array<{ business: string; depth: number }> }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('node-cron', () => ({ default: { validate: () => true, schedule: () => ({ stop: () => undefined }) } }))
vi.mock('@aws-sdk/client-sqs', () => ({
  SQSClient: class { send = async () => ({ Attributes: { ApproximateNumberOfMessages: '3', QueueArn: 'arn:test:dead-letters' } }) },
  GetQueueAttributesCommand: class {},
}))
// The real bus refuses an event without a business in the same way (lib/events/bus.ts).
vi.mock('../services/order-events.service.js', async (original) => ({ ...(await original<object>()), publishOrderEvent: (event: { depth: number }) => { seen.notices.push({ business: requireWorkspace().workspaceId, depth: event.depth }) } }))

const A = LEGACY_WORKSPACE_ID, B = 'test_business_two', CLOSED = 'test_business_closed'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now()), ('${CLOSED}', 'Closed business', 'active', 'test', '${CLOSED}', now())`)
  for (const business of [A, B, CLOSED]) await inside(business, async () => {
    await db().stockImportJob.create({ data: { locationCode: 'MAIN', mode: 'SET', target: 'WAREHOUSE', status: 'APPLYING', progressAt: ago(30) } })
    // The look at a mapping change was broken off: its page still says that it is looking.
    await db().marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay Italy', region: 'EU', currency: 'EUR', language: 'it' } })
    await db().bulkOperation.create({ data: { productCount: 0, changeCount: 0, status: 'MAPPING_SCANNING', expiresAt: ago(1), changes: { kind: 'mapping-impact-v1', channel: 'EBAY', market: 'IT', token: 'the-mapping-moved-on' } } })
    await db().digitalAsset.create({ data: { label: 'Photo', mimeType: 'image/jpeg', sizeBytes: 1, storageId: 'shop/photo-1', url: 'https://pictures.example.test/photo-1', metadata: { width: 800 } } })
  })
  await database.db.exec(`UPDATE "Workspace" SET status = 'archived' WHERE id = '${CLOSED}'`)
}, 120_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await database.close() })
/** Read past the policies: a closed business shows its rows to nobody. */
const column = async (table: 'StockImportJob' | 'BulkOperation' | 'DigitalAsset', name: string) => {
  const { rows } = await database.db.query<{ workspaceId: string; value: unknown }>(`SELECT "workspaceId", "${name}" AS value FROM "${table}"`)
  return [A, B, CLOSED].map((business) => rows.find((row) => row.workspaceId === business)?.value)
}

it('the start of the API: a stock import that a restart broke off is closed in every business', async () => {
  const { recoverStuckImportJobs } = await import('../services/stock-import.service.js')
  expect(await recoverStuckImportJobs()).toBe(2)
  expect(await column('StockImportJob', 'status')).toEqual(['PARTIAL', 'PARTIAL', 'APPLYING'])
})

it('the timer of the mapping page: a look that was broken off goes on in every business', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const app = Fastify()
  try {
    await app.register((await import('../routes/channel-mapping.routes.js')).default, { prefix: '/api' })
    await app.ready()
    vi.advanceTimersByTime(30_000)
    // Its first step sees that the mapping is not the one it looked at any more, and says so on the page.
    await vi.waitFor(async () => expect(await column('BulkOperation', 'status')).toEqual(['MAPPING_STALE', 'MAPPING_STALE', 'MAPPING_SCANNING']), 5_000)
  } finally { await app.close(); vi.useRealTimers() }
}, 30_000)

it('the start of the scheduler: messages of Amazon that nobody could read are told to every business, and nothing is thrown', async () => {
  vi.stubEnv('AMAZON_SQS_DLQ_URL', 'https://sqs.eu-west-1.amazonaws.com/1/dead'); vi.stubEnv('AWS_ACCESS_KEY_ID', 'test'); vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test')
  const thrown: unknown[] = [], keep = (error: unknown) => { thrown.push(error) }
  // An error that nobody catches ends the process: the scheduler would never come up while one such message waits.
  const others = process.listeners('unhandledRejection'); process.removeAllListeners('unhandledRejection'); process.on('unhandledRejection', keep)
  const { startDlqMonitorCron, stopDlqMonitorCron } = await import('../jobs/dlq-monitor.job.js')
  try {
    startDlqMonitorCron()
    await vi.waitFor(() => expect(seen.notices.length + thrown.length).toBeGreaterThan(0), 5_000)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(thrown).toEqual([])
    expect(seen.notices).toEqual([{ business: A, depth: 3 }, { business: B, depth: 3 }])
  } finally {
    stopDlqMonitorCron(); process.off('unhandledRejection', keep)
    for (const listener of others) process.on('unhandledRejection', listener as (reason: unknown) => void)
  }
})

it('a message of Cloudinary: a photo that was deleted there is marked in every business that has it', async () => {
  vi.stubEnv('CLOUDINARY_API_SECRET', 'test-secret')
  const app = Fastify()
  try {
    await app.register((await import('../routes/cloudinary-webhook.routes.js')).default)
    const payload = JSON.stringify({ notification_type: 'delete', public_id: 'shop/photo-1', request_id: 'r-1' }), timestamp = '1788883200'
    const answer = await app.inject({ method: 'POST', url: '/assets/_webhooks/cloudinary', payload, headers: { 'content-type': 'application/json', 'x-cld-timestamp': timestamp, 'x-cld-signature': createHash('sha1').update(`${payload}${timestamp}test-secret`).digest('hex') } })
    expect(answer.statusCode, answer.body).toBe(200)
    const mark = { width: 800, cloudinaryDeletedAt: expect.any(String), cloudinaryDeletedRequestId: 'r-1' }
    expect(await column('DigitalAsset', 'metadata')).toEqual([mark, mark, { width: 800 }])
    expect((await database.db.query(`SELECT action FROM "AuditLog" WHERE "entityType" = 'DigitalAsset'`)).rows).toEqual([{ action: 'CLOUDINARY_WEBHOOK_DELETE' }])
  } finally { await app.close() }
})
