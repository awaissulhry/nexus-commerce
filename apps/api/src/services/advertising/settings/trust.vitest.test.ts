/** Ads settings › Trust on the production schema: the list by name, "Take theirs" only inside Nexus, and its way back. Every name and number is made up. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { numbersOf, takenValue } from './trust.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const load = () => import('./trust.js'), trust = async () => { const { readTrust } = await load(); return inside(() => readTrust()) }, day = new Date('2026-01-01T00:00:00Z')
const row = (id: string, entityType: string, entityId: string, field: string, ourValue: string, amazonValue: string, classification = 'EXTERNAL_CHANGE') => ({ id, entityType, entityId, field, ourValue, amazonValue, classification })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const c = database.client
    await c.campaign.create({ data: { id: 'c1', name: 'Lamp exact', type: 'SP', marketplace: 'IT', status: 'ENABLED', startDate: day, dailyBudget: 10, dailyBudgetCurrency: 'EUR', externalCampaignId: 'x1' } as never })
    await c.adGroup.create({ data: { id: 'g1', name: 'Group', campaignId: 'c1', status: 'ENABLED', defaultBidCents: 30 } as never })
    await c.adTarget.create({ data: { id: 't1', adGroupId: 'g1', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'red lamp', status: 'ENABLED', bidCents: 30 } as never })
    await c.adDrift.createMany({ data: [
      row('d-state', 'CAMPAIGN', 'c1', 'state', 'enabled', 'paused'), row('d-status', 'CAMPAIGN', 'c1', 'status', 'enabled', 'paused'), row('d-budget', 'CAMPAIGN', 'c1', 'dailyBudget', '10', '12.5'),
      row('d-word', 'AD_TARGET', 't1', 'state', 'enabled', 'archived', 'WRITE_FAILED'), row('d-name', 'AD_GROUP', 'g1', 'name', 'group', 'other group'), row('d-way', 'AD_GROUP', 'g1', 'state', 'enabled', 'paused', 'WRITE_PENDING'),
    ] as never })
    await c.cronRun.create({ data: { jobName: 'ads-structural-reconcile', status: 'SUCCESS', startedAt: new Date(Date.now() - 3_600_000), finishedAt: new Date(Date.now() - 3_500_000), outputSummary: 'campaigns=1 entities=40 verified=30 bidsDiffer=4' } as never })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('what "Take theirs" can write', () => {
  it('a state, a budget and a way of bidding; never a name, which the comparison keeps in small letters', () => {
    expect([takenValue('AD_TARGET', 'state', 'paused'), takenValue('CAMPAIGN', 'dailyBudget', '12.5'), takenValue('CAMPAIGN', 'biddingStrategy', 'legacy_for_sales')]).toEqual([{ column: 'status', value: 'PAUSED' }, { column: 'dailyBudget', value: 12.5 }, { column: 'biddingStrategy', value: 'LEGACY_FOR_SALES' }])
    expect([takenValue('AD_GROUP', 'name', 'other'), takenValue('CAMPAIGN', 'biddingStrategy', 'rule_based'), takenValue('CAMPAIGN', 'dailyBudget', '0'), takenValue('CAMPAIGN', 'existence', 'never sent'), takenValue('CAMPAIGN', 'state', null)]).toEqual([null, null, null, null, null])
  })
  it('reads the numbers of a comparison', () => { expect([numbersOf('campaigns=40(+2 skipped) entities=900 bidsDiffer=12'), numbersOf(null)]).toEqual([{ campaigns: 40, values: 900, bids: 12 }, { campaigns: null, values: null, bids: null }]) })
})
describe('the list and its buttons', () => {
  it('names each line, once for one value, and says which settle alone', async () => {
    const a = await trust(), at = (id: string) => a.now.find((r) => r.id === id)
    expect(a.now.filter((r) => r.kind === 'campaign' && r.field === 'state')).toHaveLength(1)
    expect(at('d-budget')).toMatchObject({ name: 'Lamp exact', market: 'IT', currency: 'EUR', nexusCents: 1000, shopCents: 1250, nexus: null, why: 'theirs', needs: true, canTake: true })
    expect([at('d-word'), at('d-name'), at('d-way')].map((r) => [r?.name, r?.campaign?.name, r?.why, r?.needs, r?.canTake])).toEqual([['red lamp', 'Lamp exact', 'not_taken', true, true], ['Group', 'Lamp exact', 'theirs', true, false], ['Group', 'Lamp exact', 'on_way', false, false]])
    const { openDiffers } = await load(), n = await inside(() => openDiffers())
    expect([n.open, (n.byClassification.EXTERNAL_CHANGE ?? 0) + (n.byClassification.WRITE_FAILED ?? 0)]).toEqual([a.now.length, a.now.filter((r) => r.needs).length])
    expect(a.compared).toMatchObject({ state: 'fresh', running: false, failed: null, campaigns: 1, values: 40, bids: 4 })
  })
  it('takes the value of the shop into Nexus only, and gives it back', async () => {
    const { takeTheirs, takeBack } = await load(), c = database.client, seen = (await trust()).now.find((r) => r.kind === 'campaign' && r.field === 'state')!
    const out = await inside(() => takeTheirs([{ id: 'd-budget', seen: '12.50' }, { id: seen.id, seen: 'paused' }, { id: 'd-word', seen: 'paused' }, { id: 'd-name', seen: 'other group' }], undefined))
    expect(out.results.map((r) => [r.id, r.ok])).toEqual([['d-budget', true], [seen.id, true], ['d-word', false], ['d-name', false]])
    const camp = () => inside(async () => { const x = await c.campaign.findUnique({ where: { id: 'c1' } }); return [Number(x!.dailyBudget), x!.status] })
    expect(await camp()).toEqual([12.5, 'PAUSED'])
    expect(await inside(async () => [await c.outboundSyncQueue.count(), await c.adMutation.count(), (await c.adTarget.findUnique({ where: { id: 't1' } }))!.status])).toEqual([0, 0, 'ENABLED'])
    const after = await trust()
    expect(after.now.map((r) => r.id).sort()).toEqual(['d-name', 'd-way', 'd-word'])
    expect(after.done.find((r) => r.id === 'd-budget')).toMatchObject({ canBack: true, by: 'A person' })
    expect((await inside(() => takeBack(['d-budget', seen.id, 'd-word'], undefined))).results.map((r) => r.ok)).toEqual([true, true, false])
    expect(await camp()).toEqual([10, 'ENABLED'])
    expect((await trust()).now.map((r) => r.id)).toContain('d-budget')
  })
  it('a change that is on its way to the shop is not written over', async () => {
    const { takeTheirs } = await load()
    await inside(() => database.client.adMutation.create({ data: { entityType: 'AD_TARGET', entityId: 't1', field: 'status', intendedValue: 'ENABLED', state: 'PENDING', actor: 'user:x' } as never }))
    expect((await inside(() => takeTheirs([{ id: 'd-word', seen: 'archived' }], undefined))).results[0]).toMatchObject({ ok: false, error: expect.stringContaining('on its way') })
  })
  it('one comparison at a time', async () => {
    const { startCompare } = await load(), run = vi.fn(async () => {})
    expect(await inside(() => startCompare(run))).toEqual({ started: true })
    await inside(() => database.client.cronRun.create({ data: { jobName: 'ads-structural-reconcile', status: 'RUNNING' } as never }))
    expect([await inside(() => startCompare(run)), run.mock.calls.length, (await trust()).compared.running]).toEqual([{ started: false }, 1, true])
  })
  it('🔴 two presses at the same moment start one comparison, and it writes its end into the row of the press', async () => {
    const { startCompare } = await load(), c = database.client.cronRun
    await inside(() => c.deleteMany({}))
    const run = vi.fn(async (_id: string) => {}), both = await inside(() => Promise.all([startCompare(run), startCompare(run)])), rows = await inside(() => c.findMany({}))
    expect([both.map((b) => b.started).sort(), run.mock.calls, rows.map((r) => [r.id, r.status, r.triggeredBy])]).toEqual([[false, true], [[rows[0]!.id]], [[rows[0]!.id, 'RUNNING', 'manual']]])
    const { recordCronRun } = await import('../../../utils/cron-observability.js')
    await inside(() => recordCronRun('ads-structural-reconcile', async () => 'campaigns=1 entities=2', { triggeredBy: 'manual', runId: rows[0]!.id }))
    expect((await inside(() => c.findMany({}))).map((r) => [r.id, r.status, r.outputSummary])).toEqual([[rows[0]!.id, 'SUCCESS', 'campaigns=1 entities=2']])
  })
  it('a comparison that could not begin does not stay "running"', async () => {
    const { startCompare } = await load(), c = database.client.cronRun
    await inside(() => c.deleteMany({}))
    expect(await inside(() => startCompare(async () => { throw new Error('no module') }))).toEqual({ started: true })
    await vi.waitFor(async () => expect((await inside(() => c.findMany({}))).map((r) => [r.status, r.errorMessage])).toEqual([['FAILED', 'no module']]))
  })
})
