/**
 * An Excel file with a changed keyword AND a changed portfolio, in one piece: the upload, the look, the press, the person's
 * seconds to stop it, "Take back". Both lines are line 2 of their sheet. A portfolio is only to read in a file for now: its
 * line was left out and nobody said so, and in a file that another program saved the two lines clashed and the whole file
 * was refused.
 *
 * PGlite with the production schema and the real advertising routes. The gate lets every write through; Amazon is a recorder.
 * Every id and name is made up.
 */
import multipart from '@fastify/multipart'
import ExcelJS from 'exceljs'
import Fastify, { type FastifyInstance } from 'fastify'
import JSZip from 'jszip'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import type { GateDecision } from '../services/advertising/ads-write-gate.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never) as object), p) }) }
})
vi.mock('../services/outbound-destination.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveDestinations: async (_db: unknown, rows: unknown[]) => rows.map(() => ({ connectionId: null, reason: 'NO_ACCOUNT' })),
}))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: null,
  }
})
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../services/advertising/ads-write-gate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/advertising/ads-write-gate.js')>()),
  checkAdsWriteGate: async (): Promise<GateDecision> => ({ allowed: true, mode: 'live', profileId: 'P-IT-TEST' }),
  logGateDeny: () => undefined,
  recordSuccessfulWrite: async () => undefined,
  recordCampaignLiveWrite: async () => undefined,
}))
vi.mock('../services/advertising/ads-api-client.js', () => {
  const update = async () => ({ ok: true, mode: 'live', rawResponse: {} })
  const listCampaignsV3 = async (_ctx: unknown, q: { campaignIds: string[] }) =>
    q.campaignIds.map((campaignId) => ({ campaignId, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: [] } }))
  return { adsMode: () => 'live', updateCampaign: update, updateAdGroup: update, updateTarget: update, updateProductAd: update, updatePortfolio: update, listCampaignsV3 }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const { landAdWrites } = await import('../test-support/land-ad-writes.js')
let app: FastifyInstance

const send = async (method: 'POST' | 'GET', url: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api/advertising/${url}`, ...(payload ? { payload } : {}) })
  return { status: res.statusCode, body: res.json() as Record<string, never> }
}
const bidOf = (id: string) => inside(async () => (await database.client.adTarget.findUniqueOrThrow({ where: { id } })).bidCents)
const portfolio = () => inside(async () => { const p = await database.client.amazonAdsPortfolio.findUniqueOrThrow({ where: { id: 'pf-1' } }); return [p.name, Number(p.budgetAmount)] })
const queued = () => inside(() => database.client.outboundSyncQueue.findMany({ orderBy: { createdAt: 'asc' }, select: { syncType: true, syncStatus: true } }))

/** Our download, with one line changed on each sheet. `change`: how the program that saved it writes its addresses. */
async function upload(keyword: string, bid: number, change: (xml: string) => string): Promise<string> {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('README').addRows([['Read this first']])
  wb.addWorksheet('Sponsored Products Campaigns').addRows([['Product', 'Entity', 'Operation', 'Campaign ID', 'Ad group ID', 'Keyword ID', 'Bid'], ['Sponsored Products', 'Keyword', 'Update', '900000000001', '910000000001', keyword, bid]])
  wb.addWorksheet('Lists').addRows([['Entity', 'State'], ['Campaign', 'enabled']])
  wb.addWorksheet('Portfolios').addRows([['Product', 'Entity', 'Operation', 'Portfolio ID', 'Portfolio name', 'Budget amount'], ['Portfolios', 'Portfolio', 'Update', '700000000001', 'Lamps for winter', 120]])
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer()), rels = 'xl/_rels/workbook.xml.rels'
  zip.file(rels, change(await zip.file(rels)!.async('string')))
  const edge = '----test-edge', file = await zip.generateAsync({ type: 'nodebuffer' })
  const payload = Buffer.concat([Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="file"; filename="changed.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`), file, Buffer.from(`\r\n--${edge}--\r\n`)])
  const res = await app.inject({ method: 'POST', url: '/api/advertising/bulk/upload', headers: { 'content-type': `multipart/form-data; boundary=${edge}` }, payload })
  expect(res.statusCode, res.body.slice(0, 300)).toBe(202)
  const job = (res.json() as { importJobId: string }).importJobId
  await vi.waitFor(async () => expect((await inside(() => database.client.importJob.findUniqueOrThrow({ where: { id: job } }))).status).toBe('PENDING_PREVIEW'), { timeout: 30_000, interval: 200 })
  return job
}

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: advertisingRoutes } = await import('./advertising.routes.js')
  app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set() }, authUser: { id: 'kim-test' } }); withWorkspace(business, done) })
  await app.register(advertisingRoutes, { prefix: '/api' })
  await app.ready()
  await inside(async () => {
    const db = database.client
    await db.campaign.create({ data: { id: 'pf-c', name: 'Blue lamps, exact', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', externalCampaignId: '900000000001', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
    await db.adGroup.create({ data: { id: 'pf-g', campaignId: 'pf-c', name: 'Blue lamps', externalAdGroupId: '910000000001', defaultBidCents: 40 } as never })
    for (const n of [1, 2]) await db.adTarget.create({ data: { id: `pf-k${n}`, adGroupId: 'pf-g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `blue lamp ${n}`, bidCents: 40, externalTargetId: `80000000000${n}` } as never })
    await db.amazonAdsPortfolio.create({ data: { id: 'pf-1', profileId: 'P-TEST', externalPortfolioId: '700000000001', name: 'Lamps', budgetAmount: 100, budgetCurrencyCode: 'EUR' } as never })
  })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })

it.each([['Excel', '1', (x: string) => x], ['another program', '2', (x: string) => x.replaceAll('Target="worksheets/', 'Target="/xl/worksheets/')]] as const)('kept by %s: the bid goes, can be stopped and taken back; the portfolio is shown as skipped and nothing of it goes', async (_, n, change) => {
  const key = `pf-k${n}`, job = await upload(`80000000000${n}`, 0.5, change), before = (await queued()).length
  const press = async () => {
    const look = await send('POST', `bulk/import/${job}/preview`, {})
    expect(look.body).toMatchObject({ counts: { update: 1, unsupported: 1 }, rows: [{ rowIndex: 2, entity: 'Keyword', label: `blue lamp ${n}` }, { rowIndex: 4, entity: 'Portfolio', label: 'Lamps', status: 'UNSUPPORTED' }] })
    const sent = await send('POST', `bulk/import/${job}/apply`, { planToken: look.body.planToken, stopWindow: 'person' })
    expect(sent.body).toMatchObject({ applied: 1, skipped: 1, failed: 0, queued: [{ stopUntil: expect.any(String) }] })
    expect(await bidOf(key)).toBe(50)
    expect(await portfolio()).toEqual(['Lamps', 100])
  }
  await press()
  expect((await send('POST', 'mutations/stop', { importJobId: job })).body).toMatchObject({ ok: true })
  expect(await bidOf(key)).toBe(40)

  await press() // the same file once more: what was stopped may go now
  expect(await inside(() => landAdWrites(database.client))).toBe(1)
  await inside(() => database.client.advertisingActionLog.updateMany({ where: { entityId: key, amazonResponseStatus: 'PENDING' }, data: { amazonResponseStatus: 'SUCCESS' } }))
  expect((await send('POST', `bulk/import/${job}/rollback`, {})).body).toMatchObject({ reversed: 1 })
  expect(await bidOf(key)).toBe(40)
  expect(await portfolio()).toEqual(['Lamps', 100])
  expect((await queued()).slice(before).map((q) => q.syncType)).toEqual(['AD_BID_UPDATE', 'AD_BID_UPDATE', 'AD_BID_UPDATE'])
  await inside(() => landAdWrites(database.client))
})
