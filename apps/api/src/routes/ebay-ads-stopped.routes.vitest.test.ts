/**
 * eBay ads that are stopped: a write answers 409, with a sentence that a person understands, and nothing is written. It used to
 * answer 500, as if Nexus was broken. The real routes on PGlite; no eBay call is made. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
let app: FastifyInstance
const call = async (url: string, payload: object) => { const r = await app.inject({ method: 'POST', url: `/api/ebay-ads${url}`, payload }); return { status: r.statusCode, body: r.json() as Record<string, unknown> } }
const campaign = () => inside(() => db().ebayCampaign.findUniqueOrThrow({ where: { id: 'stp-c' } }))
const stop = (haltReason: string | null) => inside(() => db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO', halted: true, haltReason } as never }))

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./ebay-ads.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, done) })
  await app.register(routes as never, { prefix: '/api' }); await app.ready()
  await inside(async () => {
    const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test eBay account', externalAccountId: 'TEST-SELLER-1' } })
    await db().ebayCampaign.create({ data: { id: 'stp-c', channelConnectionId: account.id, externalCampaignId: 'sandbox-stp', name: 'Blue lamps', marketplace: 'EBAY_DE', status: 'RUNNING', startDate: new Date('2026-03-01'), fundingStrategy: 'COST_PER_CLICK', fundingModel: 'COST_PER_CLICK', dailyBudget: 5, budgetCurrency: 'EUR' } as never })
  })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => inside(async () => { await db().campaignAction.deleteMany({}); await db().marketingSpendCeiling.deleteMany({}); await db().marketingAutomationState.deleteMany({}) }))

it.each([
  ['Stopped with Stop all', 'eBay ads automation was stopped with “Stop all”. Start it again in the Control room first'],
  ['spend ceiling breached for EBAY_DE', 'eBay ads automation stopped itself: the money of the month for eBay Germany is used up. Raise its limit in the eBay rules, then start it there'],
  ['Fair in town', 'eBay ads automation is stopped. The reason: “Fair in town”. Look at that first, then start it again in the Control room'],
  [null, 'eBay ads automation is stopped, and nobody wrote down why. Start it again in the Control room first'],
])('stopped (%s): 409 with the sentence, and nothing is written', async (reason, sentence) => {
  await stop(reason)
  const before = await campaign()
  expect(await call('/campaigns/stp-c/budget', { dailyBudgetCents: 900 })).toEqual({ status: 409, body: { error: sentence, code: 'ebay_stopped', source: 'nexus', kind: 'STOPPED', terminal: true } })
  expect(await call('/campaigns/stp-c/action', { action: 'pause' })).toMatchObject({ status: 409, body: { code: 'ebay_stopped' } })
  expect(await campaign()).toEqual(before)
  expect(await inside(() => db().campaignAction.count())).toBe(0)
})
it('the switch of one market says which market', async () => {
  await inside(() => db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_DE', monthlyCapCents: 4_000, killSwitch: true } as never }))
  expect(await call('/campaigns/stp-c/budget', { dailyBudgetCents: 900 })).toMatchObject({ status: 409, body: { error: 'All ads of eBay Germany are stopped by the switch of this market', code: 'ebay_stopped' } })
})
it('one market that its month limit holds: 409 with the sentence there, and its neighbour is free', async () => {
  await inside(() => db().marketingSpendCeiling.create({ data: { channel: 'EBAY', marketplace: 'EBAY_DE', monthlyCapCents: 4_000, spentAt: new Date() } as never }))
  const no = { status: 409, body: { error: 'eBay Germany stopped itself: its money of the month is used up. Raise its limit in the eBay rules. If you do not, it starts again by itself on the 1st', code: 'ebay_stopped', source: 'nexus', kind: 'STOPPED', terminal: true } }
  expect(await call('/campaigns/stp-c/budget', { dailyBudgetCents: 900 })).toEqual(no); expect(await call('/campaigns/stp-c/action', { action: 'pause' })).toEqual(no)
  await inside(() => db().ebayCampaign.update({ where: { id: 'stp-c' }, data: { marketplace: 'EBAY_IT' } }))
  expect(await call('/campaigns/stp-c/budget', { dailyBudgetCents: 900 })).toMatchObject({ status: 200 })
  await inside(() => db().ebayCampaign.update({ where: { id: 'stp-c' }, data: { marketplace: 'EBAY_DE' } }))
})
it('not stopped: the same write goes on, and a real mistake is still a 500', async () => {
  expect(await call('/campaigns/stp-c/budget', { dailyBudgetCents: 900 })).toMatchObject({ status: 200, body: { ok: true } })
  expect((await call('/campaigns/stp-nobody/budget', { dailyBudgetCents: 900 })).status).toBe(500)
})
