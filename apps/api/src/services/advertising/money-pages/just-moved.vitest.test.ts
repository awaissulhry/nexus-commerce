/**
 * Who moved a budget or a place in the last 3 days, read from the change history: on the production schema (PGlite), business profiles ON.
 * Names and numbers are made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
/** On which days a budget was gone is counted elsewhere (ads-budget-binding.service.ts): here all four ran out on four days. */
vi.mock('../ads-budget-binding.service.js', () => ({ computeBudgetBinding: async () => ({ coverage: { from: null, to: null, daysUsable: 14 }, campaigns: BUDGETS.map(([id, budget]) => ({ id, marketplace: 'IT', daysBinding: 4, daysWithSpend: 4, maxRatio: 1.1, approximate: false, lastDeliveringHour: 14, currentBudgetCents: budget * 100 })) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work), c = () => database.client as any
const { justMoved, movedBudget, movedKey, movedPlace } = await import('./just-moved.js'), { runsOut } = await import('./budgets.js'), { placesBoard } = await import('./places.js')

const DAY = 86_400_000, NOW = Date.now(), ago = (days: number) => new Date(NOW - days * DAY)
const RULE = `c${'r'.repeat(24)}`, BUDGETS = [['up', 13], ['old', 13], ['stopped', 10], ['ruled', 8]] as const
const went = (entityId: string, field: string, oldValue: string | null, newValue: string, days: number, changedBy = 'user:kim', entityType = 'CAMPAIGN') => c().campaignBidHistory.create({ data: { entityType, entityId, campaignId: entityType === 'CAMPAIGN' ? entityId : null, field, oldValue, newValue, changedBy, changedAt: ago(days) } })
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await c().userProfile.create({ data: { id: 'kim', email: 'kim@example.test', displayName: 'Kim', passwordHash: 'x' } })
    await c().automationRule.create({ data: { id: RULE, name: 'Evenings', trigger: 'SCHEDULE', domain: 'advertising', conditions: [], actions: [] } })
    for (const [id, budget] of BUDGETS) {
      await c().campaign.create({ data: { id, name: id, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `x-${id}`, startDate: ago(90), dailyBudget: budget, dailyBudgetCurrency: 'EUR', dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 38 }] } } })
      await c().adGroup.create({ data: { id: `g-${id}`, campaignId: id, name: 'group', defaultBidCents: 50 } })
    }
  })
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(() => inside(async () => { await c().campaignBidHistory.deleteMany({}) }))

describe('what stands where it was put in the last 3 days', () => {
  const read = (now: Record<string, number>, field = 'dailyBudget') => inside(async () => Object.fromEntries([...(await justMoved('CAMPAIGN', Object.entries(now).map(([id, v]) => ({ id, field, now: v })), new Date(NOW)))].map(([k, m]) => [k, [m.way, m.kind, m.name, m.from, m.to]])))
  it('🔴 who, which way, from what to what; the newest change counts', async () => {
    await inside(async () => { await went('up', 'dailyBudget', '8', '10', 2); await went('up', 'dailyBudget', '10', '13', 1); await went('ruled', 'dailyBudget', '11', '8', 0.5, `automation:rule-${RULE}`) })
    expect(await read({ up: 13, ruled: 8 })).toEqual({ [movedKey('up', 'dailyBudget')]: ['up', 'you', 'Kim', 10, 13], [movedKey('ruled', 'dailyBudget')]: ['down', 'rule', 'Evenings', 11, 8] })
  })
  it('one of long ago, one that was stopped, and one whose old value nobody knows are not named', async () => {
    await inside(async () => { await went('old', 'dailyBudget', '10', '13', 4); await went('stopped', 'dailyBudget', '10', '13', 1); await went('up', 'dailyBudget', null, '13', 1) })
    expect(await read({ old: 13, stopped: 10, up: 13 })).toEqual({}); expect(await read({})).toEqual({})
  })
  it('🔴 one that was taken back is not named: the line is as before, with what stood before it', async () => {
    await inside(async () => {
      await went('up', 'dailyBudget', '13', '18', 1); await went('up', 'dailyBudget', '18', '13', 0.9)
      await went('ruled', 'dailyBudget', '11', '8', 2, `automation:rule-${RULE}`); await went('ruled', 'dailyBudget', '8', '12', 1); await went('ruled', 'dailyBudget', '12.00', '8', 0.5)
    })
    expect(await read({ up: 13, ruled: 8 })).toEqual({ [movedKey('ruled', 'dailyBudget')]: ['down', 'rule', 'Evenings', 11, 8] })
  })
  it('🔴 a place that had no percent of its own went up from 0%, and may be taken back to it', async () => {
    await inside(async () => { await went('up', 'PLACEMENT_TOP', null, '25', 1); await went('old', 'PLACEMENT_TOP', null, '25', 1); await went('old', 'PLACEMENT_TOP', '25', '0', 0.5) })
    expect(await read({ up: 25, old: 0 }, 'PLACEMENT_TOP')).toEqual({ [movedKey('up', 'PLACEMENT_TOP')]: ['up', 'you', 'Kim', 0, 25] })
  })
  it('🔴 a later change that was refused does not hide the one that stands', async () => {
    await inside(async () => {
      await went('up', 'dailyBudget', '10', '13', 1); await went('up', 'dailyBudget', '13', '16', 0.1) // Amazon said no to the second one: 13 stands
      await went('old', 'dailyBudget', '10', '13', 2); await went('old', 'dailyBudget', '13', '8', 0.5, `automation:rule-${RULE}`); await went('old', 'dailyBudget', '13', '10', 0.2) // refused, and then the first one was taken back
      await went('ruled', 'dailyBudget', '8', '12', 1) // refused, and nothing before it
    })
    expect(await read({ up: 13, old: 10, ruled: 8 })).toEqual({ [movedKey('up', 'dailyBudget')]: ['up', 'you', 'Kim', 10, 13] })
  })
  it('🔴 a way back that was refused is no way back: the change before it stands', async () => {
    await inside(async () => { await went('up', 'dailyBudget', '9', '11', 1); await went('up', 'dailyBudget', '11', '9', 0.5) })
    expect(await read({ up: 11 })).toEqual({ [movedKey('up', 'dailyBudget')]: ['up', 'you', 'Kim', 9, 11] }); expect(await read({ up: 9 })).toEqual({})
  })
  it('the amounts of a budget have the keys that are kept from who may not see money', () => {
    const m = { at: 'x', way: 'up' as const, kind: 'you' as const, name: 'Kim', from: 10, to: 13.5 }
    expect([movedBudget(m), movedPlace(m), movedBudget(undefined)]).toEqual([{ at: 'x', way: 'up', kind: 'you', name: 'Kim', fromCents: 1000, toCents: 1350 }, { at: 'x', way: 'up', kind: 'you', name: 'Kim', fromPct: 10, toPct: 13.5 }, null])
  })
})
describe('the two pages', () => {
  it('🔴 Budgets: who runs out of money, and whose budget was moved since', async () => {
    await inside(async () => { await went('up', 'dailyBudget', '10', '13', 1); await went('old', 'dailyBudget', '10', '13', 5); await went('stopped', 'dailyBudget', '10', '13', 1) })
    const rows = (await inside(() => runsOut({ days: 14 }, new Date(NOW)))).rows, of = (id: string) => rows.find((r) => r.campaignId === id)
    expect(of('up')!.moved).toMatchObject({ way: 'up', name: 'Kim', fromCents: 1000, toCents: 1300 }); expect([of('old')!.moved, of('stopped')!.moved]).toEqual([null, null])
  })
  it('🔴 Placements: the place that was moved, and only that one', async () => {
    await inside(() => went('up', 'PLACEMENT_TOP', '10', '38', 1))
    const board = await inside(() => placesBoard({ days: 30 }, new Date(NOW))), of = (id: string) => board.campaigns.find((x) => x.id === id)!
    expect(of('up').places.top.moved).toMatchObject({ way: 'up', kind: 'you', name: 'Kim', fromPct: 10, toPct: 38 }); expect([of('up').places.rest.moved, of('old').places.top.moved]).toEqual([undefined, undefined])
  })
})
