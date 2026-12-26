/**
 * The month limit of eBay ads: opening a page only reads it. What stops eBay is the check, and it runs where the answer can
 * change: new spend (ebay-ads-report-markets.vitest.test.ts), a limit that is saved, eBay started again, and every hour. The
 * real routes on PGlite. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
let app: FastifyInstance
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/ebay-ads${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Record<string, any> } }
const halt = () => inside(async () => (await db().marketingAutomationState.findFirst({ where: { channel: 'EBAY' } })) ?? null)

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./ebay-ads.routes.js')
  app = Fastify()
  // The owner asks: with business profiles on the server takes money out for who may not see it.
  app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, done) })
  await app.register(routes as never, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => inside(async () => {
  await db().marketingSpendCeiling.deleteMany({}); await db().marketingAutomationState.deleteMany({}); await db().ebayAdsDailyPerformance.deleteMany({})
  const today = new Date(); today.setUTCHours(0, 0, 0, 0)
  await db().ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_CLICK', entityType: 'CAMPAIGN', entityId: 'e1', date: today, adFeesCents: 5_000 } as never })
  await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO', halted: false } as never })
}))

describe('the month limit of eBay ads', () => {
  it('opening the pages says it is used up, and changes nothing', async () => {
    await inside(() => db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 4_000 } as never }))
    const { body } = await call('GET', '/automation/state')
    expect(body).toMatchObject({ state: { halted: false, globalMode: 'AUTO' }, ceilings: [{ marketplace: 'EBAY_IT', mtdCents: 5_000, capCents: 4_000, pct: 125, halted: false }] })
    const { readSpendCeilings } = await import('../services/marketing/ebay-ads-automation.service.js'); await inside(() => readSpendCeilings())
    expect(await halt()).toMatchObject({ halted: false })
  })

  it('the hourly check stops eBay, also when nobody opens a page; then the page says so', async () => {
    await inside(() => db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_IT', monthlyCapCents: 4_000 } as never }))
    const { checkSpendCeilings } = await import('../services/marketing/ebay-ads-automation.service.js')
    await inside(() => checkSpendCeilings())
    expect(await halt()).toMatchObject({ halted: true, haltedBy: 'auto:spend-ceiling' })
    expect((await call('GET', '/automation/state')).body.ceilings).toMatchObject([{ halted: true }])
  })

  it('a limit saved below what is spent stops eBay now; one above it does not', async () => {
    await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 9_000 }); expect(await halt()).toMatchObject({ halted: false })
    const { body } = await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 4_000 })
    expect(body).toMatchObject({ marketplace: 'EBAY_IT', monthlyCapCents: 4_000 }); expect(await halt()).toMatchObject({ halted: true })
  })

  it('eBay started again while the limit is still used up: it stops again, and the answer says why', async () => {
    await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 4_000 })
    expect((await call('POST', '/automation/state', { halted: false })).body).toMatchObject({ halted: true, haltReason: expect.stringContaining('EBAY_IT') })
    await call('POST', '/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 9_000 })
    expect((await call('POST', '/automation/state', { halted: false })).body).toMatchObject({ halted: false, globalMode: 'AUTO' })
  })
})
