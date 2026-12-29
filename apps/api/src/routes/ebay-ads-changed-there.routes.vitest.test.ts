/**
 * What was changed at eBay itself, as the page Trust and the page of one campaign read it: who may not see the money of the ads hears
 * that it differs, never from what to what. The real routes on PGlite. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withoutTimes } from '../test-support/without-times.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client
let app: FastifyInstance, sees: string[] = []
const drifts = async (url: string) => { const r = await app.inject({ method: 'GET', url: `/api/ebay-ads${url}` }); expect(r.statusCode, r.body.slice(0, 200)).toBe(200); return { body: r.body, rows: (r.json() as { drifts: Array<Record<string, unknown>> }).drifts.sort((a, b) => String(a.kind).localeCompare(String(b.kind))) } }

beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  database = await formulaDatabase()
  await inside(async () => {
    const seller = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } as never })
    await db().ebayCampaign.create({ data: { id: 'e', channelConnectionId: seller.id, externalCampaignId: 'E-9', name: 'Lamps', marketplace: 'EBAY_IT', status: 'RUNNING', fundingStrategy: 'COST_PER_SALE', fundingModel: 'COST_PER_SALE', dailyBudget: '61.90', startDate: new Date('2026-01-01') } as never })
    await db().ebayAd.create({ data: { campaignId: 'e', marketplace: 'EBAY_IT', externalAdId: 'a-1', listingId: '900', bidPercentage: '13.70', status: 'ACTIVE' } as never })
    const said = (actionType: string, payloadAfter: object) => db().campaignAction.create({ data: { channel: 'EBAY', actionType, entityType: 'CAMPAIGN', entityId: 'E-9', payloadBefore: {}, payloadAfter, channelResponseStatus: 'SUCCESS' } as never })
    await said('set_campaign_budget', { dailyBudgetCents: 7_530 }); await said('bulk_update_ad_rates', { rates: { 900: 17.9, 901: 19.3 } })
  })
  const { default: routes } = await import('./ebay-ads.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: false, permissions: new Set(sees) }; withWorkspace(business, done) })
  await app.register(routes as never, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() })

describe.each(['/reconciliation', '/campaigns/e/automation'])('%s', (url) => {
  it('with the right to see the money of the ads: from what to what', async () => {
    sees = ['ads.view', 'financials.adspend.view']
    expect((await drifts(url)).rows.map((d) => [d.kind, d.nexusValue, d.ebayValue])).toEqual([['ad_rate', 17.9, 13.7], ['ad_removed', 19.3, null], ['budget', 7_530, 6_190]])
  })
  it('🔴 without it: that it differs, and no value', async () => {
    sees = ['ads.view']
    const { body, rows } = await drifts(url)
    expect(rows.map((d) => [d.kind, d.campaignName, 'nexusValue' in d, d.ebayValue])).toEqual([['ad_rate', 'Lamps', false, undefined], ['ad_removed', 'Lamps', false, null], ['budget', 'Lamps', false, undefined]])
    expect(withoutTimes(body)).not.toMatch(/7530|6190|75\.3|61\.9|17\.9|19\.3|13\.7/)
  })
})
