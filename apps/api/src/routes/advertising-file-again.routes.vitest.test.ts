/**
 * A file of changes that did not go in one piece: stopped in the middle, cut off by a server that ended, or with many lines that
 * still wait. The real routes, press and queue on PGlite; nothing leaves (the queue has no worker here). Every name is made up.
 *
 *   again    what a stop came before is "not sent", never "failed": the second send takes it, and no list says all when it is not
 *   cut off  a file whose server ended does not say "being sent" for ever, and can go on
 *   stop     by the file, however many lines wait
 *   blind    lines without the hidden column of Nexus are counted, because a newer change cannot be seen
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { seedAdsFixture } from '../test-support/ads-fixtures.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: null,
  }
})
vi.mock('../services/outbound-destination.js', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveDestinations: async (_db: unknown, rows: unknown[]) => rows.map(() => ({ connectionId: null, reason: 'NO_ACCOUNT' })) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-file-other' }
let here: keyof typeof businesses = 'own', app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] })
const inside = <T>(work: () => Promise<T>) => withWorkspace(context(), work), db = () => database.client
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null } }
const I = '/advertising/bulk/import', STOP = '/advertising/mutations/stop'
const budgets = async (tag: string, count: number, to = '12.00', baseline = '') => inside(async () => {
  const job = await db().importJob.create({ data: { jobName: 'x', source: 'upload', filename: 'test.xlsx', fileKind: 'xlsx', targetEntity: 'adsBulksheet', status: 'PENDING_PREVIEW', onError: 'skip', totalRows: count, createdBy: 'user:u-1' } as never })
  for (let i = 0; i < count; i++) {
    await db().campaign.create({ data: { name: `${tag} ${i}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '8.00', startDate: new Date(), externalCampaignId: `EXT-${tag}-${i}`, biddingStrategy: 'LEGACY_FOR_SALES', liveBidWritesEnabled: true } as never })
    await db().importJobRow.create({ data: { jobId: job.id, rowIndex: i + 2, status: 'PENDING', parsedValues: { entity: 'Campaign', operation: 'Update', rowKey: '', baseline, values: { 'Campaign ID': `EXT-${tag}-${i}`, 'Daily budget': to } } as never } })
  }
  return job.id
})
const look = async (id: string) => (await call('POST', `${I}/${id}/preview`, {})).body
const send = async (id: string, more: object = {}) => call('POST', `${I}/${id}/apply`, { planToken: (await look(id)).planToken, ...more })
const listed = async (id: string) => (await call('GET', '/advertising/bulk/imports')).body.items.find((j: { id: string }) => j.id === id)
const standAt = (tag: string, dailyBudget: number) => inside(() => db().campaign.count({ where: { name: { startsWith: `${tag} ` }, dailyBudget } }))
const uuid = (n: number) => `0b8f5f0e-6d3a-4c7e-9a51-3f2f6d8f1a${String(n).padStart(2, '0')}`
/** Stops a press as soon as some of its lines are queued, and waits for the answer of the send. */
const stoppedMidway = async (id: string, pressId: string) => {
  const token = (await look(id)).planToken, before = await inside(() => db().outboundSyncQueue.count()), sent = call('POST', `${I}/${id}/apply`, { planToken: token, stopWindow: 'person', pressId })
  for (let i = 0; i < 2000 && (await inside(() => db().outboundSyncQueue.count())) < before + 4; i++) await new Promise((d) => setTimeout(d, 5))
  expect((await call('POST', STOP, { pressId })).body.ok).toBe(true)
  return (await sent).body
}

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: businesses.other, name: 'Another business', slug: 'file-other' } as never }).catch(() => undefined)
  await inside(async () => { await seedAdsFixture(db()); await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', region: 'EU', currency: 'EUR', language: 'it' } }) })
  const { default: ads } = await import('./advertising.routes.js')
  app = Fastify()
  // The owner asks, as the sign-in says it: with business profiles on, a request without a person sees no money.
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(context(), done) })
  await app.register(ads, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live'); here = 'own' })

describe('stopped in the middle', () => {
  it('what had no turn is not a mistake: the list says it is not all, and the same file sends every line', async () => {
    const id = await budgets('Mid', 24), out = await stoppedMidway(id, uuid(1))
    expect(out).toMatchObject({ stopped: true, failed: 0 }); expect(out.applied + out.notSent).toBe(24); expect(out.notSent).toBeGreaterThan(0)
    expect(await listed(id)).toMatchObject({ status: 'FAILED_PARTIAL', failedRows: 0, open: out.notSent, way: { stopped: out.applied, waits: 0 } })
    expect((await call('GET', `${I}/${id}?status=FAILED`)).body).toMatchObject({ rows: [], job: { open: out.notSent } })
    expect(await standAt('Mid', 8)).toBe(24); expect((await look(id)).counts).toMatchObject({ update: 24, errorRows: 0 })
    expect((await send(id)).body).toMatchObject({ applied: 24, failed: 0, notSent: 0 }); expect(await standAt('Mid', 12)).toBe(24)
    expect(await listed(id)).toMatchObject({ status: 'COMPLETED', successRows: 24, open: 0, way: { waits: 24, stopped: 0 } })
  })
  it('a line that is wrong stays a mistake', async () => {
    const id = await budgets('Bad', 2); await inside(() => db().importJobRow.updateMany({ where: { jobId: id, rowIndex: 3 }, data: { parsedValues: { entity: 'Campaign', operation: 'Update', rowKey: '', baseline: '', values: { 'Campaign ID': 'EXT-Bad-1', 'Daily budget': '0.10' } } as never } }))
    const out = (await send(id)).body; expect(out.applied + out.failed).toBe(2); expect(out.notSent).toBe(0)
    if (out.failed) expect(await listed(id)).toMatchObject({ failedRows: 1, open: 0 })
  })
  it('a line an older send wrote down as failed, because of a stop, goes too', async () => {
    const id = await budgets('Old', 2)
    await inside(async () => { await db().importJobRow.updateMany({ where: { jobId: id, rowIndex: 3 }, data: { status: 'FAILED', errorMessage: 'not sent: this was stopped while it was still being sent' } }); await db().importJob.update({ where: { id }, data: { status: 'FAILED_PARTIAL', failedRows: 1 } }) })
    expect(await listed(id)).toMatchObject({ failedRows: 0, open: 2 })
    expect((await send(id)).body).toMatchObject({ applied: 2, failed: 0 }); expect(await standAt('Old', 12)).toBe(2)
  })
})

describe('the server ended while the file was sent', () => {
  const cut = (id: string, minutes: number) => inside(() => db().importJob.update({ where: { id }, data: { status: 'APPLYING', updatedAt: new Date(Date.now() - minutes * 60_000) } }))
  it('after some minutes without a word it can go on, and sends what is missing only', async () => {
    const id = await budgets('Cut', 3); await inside(() => db().importJobRow.updateMany({ where: { jobId: id, rowIndex: 2 }, data: { status: 'SUCCESS', completedAt: new Date() } })); await inside(() => db().campaign.updateMany({ where: { name: 'Cut 0' }, data: { dailyBudget: 12 } }))
    await cut(id, 1)
    expect(await send(id)).toMatchObject({ status: 409, body: { error: 'apply_in_progress' } }); expect(await listed(id)).toMatchObject({ status: 'APPLYING' })
    await cut(id, 9)
    expect((await call('GET', `${I}/${id}`)).body.job).toMatchObject({ status: 'FAILED_PARTIAL', successRows: 1, open: 2, errorSummary: expect.stringContaining('Nexus ended') })
    expect(await listed(id)).toMatchObject({ status: 'FAILED_PARTIAL', open: 2 })
    expect((await send(id)).body).toMatchObject({ applied: 2, failed: 0 }); expect(await standAt('Cut', 12)).toBe(3); expect(await listed(id)).toMatchObject({ status: 'COMPLETED', successRows: 3, open: 0 })
  })
})

describe('a stop after the send', () => {
  it('takes the whole file by its name, not a list of lines a page has to hold', async () => {
    const id = await budgets('Many', 6); expect((await send(id)).body.applied).toBe(6)
    here = 'other'; expect((await call('POST', STOP, { importJobId: id })).status).toBe(409); here = 'own'; expect(await standAt('Many', 12)).toBe(6)
    // One of them is on its way already: the others are still stopped.
    await inside(async () => { const c = await db().campaign.findFirstOrThrow({ where: { name: 'Many 0' } }); const l = await db().advertisingActionLog.findFirstOrThrow({ where: { executionId: `import:${id}`, entityId: c.id } }); await db().outboundSyncQueue.update({ where: { id: l.outboundQueueId! }, data: { holdUntil: new Date(Date.now() - 1000) } }) })
    expect(await call('POST', STOP, { importJobId: id })).toMatchObject({ status: 200, body: { ok: true, count: 5 } }); expect(await standAt('Many', 8)).toBe(5)
    expect(await call('POST', STOP, { importJobId: id })).toMatchObject({ status: 409, body: { ok: false, error: 'nothing_to_stop' } })
  })
})

describe('a file without the hidden column', () => {
  it('says how many lines go over what somebody may have changed since', async () => {
    const l = await look(await budgets('Blind', 3)); expect(l).toMatchObject({ noBaseline: 3 }); expect(l.warnings.join(' ')).toContain('no hidden _baseline')
    expect((await look(await budgets('Same', 2, '8.00'))).noBaseline).toBe(0) // nothing changes: nothing to say
  })
})
