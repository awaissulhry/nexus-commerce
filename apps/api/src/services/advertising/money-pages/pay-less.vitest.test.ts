/**
 * "Pay less in the weak places" is one thing for a campaign: all of its bids go down and the % of its best place goes up, or nothing changes.
 * On the production schema (PGlite), business profiles ON; the two writes are caught here. Names and numbers are made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import type { LessStay } from './places.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const { bids, place } = vi.hoisted(() => ({ bids: vi.fn(), place: vi.fn() }))
vi.mock('../ads-mutation.service.js', () => ({ bulkUpdateAdTargetBids: bids, updateCampaignWithSync: vi.fn() }))
vi.mock('../ads-create.service.js', () => ({ updatePlacementBidding: place }))
vi.mock('../press-record.js', () => ({ takeTurn: async () => async () => undefined }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work), c = () => database.client as any
const { lookLess, payLess, placesBoard } = await import('./places.js')

const KEYS = [['a', 50], ['b', 40], ['c', 12]] as const, less = (keep?: LessStay) => inside(() => payLess([{ id: 'lamp', best: 'top', ...(keep ? { keep } : {}) }], { lessPct: 20, actor: 'user:kim' })), sent = () => bids.mock.calls.flatMap(([x]) => x.entries.map((e: { adTargetId: string; bidCents: number }) => [e.adTargetId, e.bidCents]))
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await c().userProfile.create({ data: { id: 'kim', email: 'kim@example.test', displayName: 'Kim', passwordHash: 'x' } })
    await c().campaign.create({ data: { id: 'lamp', name: 'lamp', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'x-lamp', startDate: new Date('2026-01-01'), dailyBudget: 10, dailyBudgetCurrency: 'EUR', dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 10 }] } } })
    await c().adGroup.create({ data: { id: 'g', campaignId: 'lamp', name: 'group', defaultBidCents: 50 } })
    for (const [id, bidCents] of KEYS) await c().adTarget.create({ data: { id, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `lamp ${id}`, bidCents, status: 'ENABLED' } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(() => inside(async () => {
  vi.clearAllMocks(); place.mockResolvedValue({ ok: true }); bids.mockImplementation(async (x: { entries: unknown[] }) => ({ applied: x.entries.length, outcomes: x.entries.map((_, i) => ({ ok: true, actionLogId: `log${i}` })) }))
  await c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: null, maxBidCents: null } }); await c().adsStrategy.deleteMany({}); await c().campaignBidHistory.deleteMany({})
}))

describe('all of a campaign, or nothing', () => {
  it('every bid is inside the limits: all go down, and then the best place up', async () => {
    expect(await less()).toMatchObject([{ id: 'lamp', ok: true, bids: 3 }]); expect(sent()).toEqual([['a', 40], ['b', 32], ['c', 10]]); expect(place).toHaveBeenCalledTimes(1)
  })
  it('🔴 one bid would go under the lowest bid of the campaign: nothing is sent, and the line says why', async () => {
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 11 } }))
    const [l] = await less(); expect([bids.mock.calls.length, place.mock.calls.length]).toEqual([0, 0])
    expect(l).toMatchObject({ ok: false, bids: 0, bidsRefused: 1, error: '1 of 3 bids would be refused (bid 10¢ is below the 11¢ floor (Campaign.minBidCents on lamp)), so nothing of this campaign was changed.' })
  })
  it('🔴 the limits of the ads settings count too, the highest bid as well', async () => {
    await inside(() => c().adsStrategy.create({ data: { market: 'IT', level: 'MARKET', scopeId: '*', label: 'IT market', updatedBy: 'user:kim', maxBidCents: 35 } }))
    const [l] = await less(); expect(bids).not.toHaveBeenCalled(); expect(l).toMatchObject({ ok: false, error: expect.stringMatching(/^1 of 3 bids would be refused \(bid 40¢ exceeds the 35¢ ceiling \(.*\)\), so nothing of this campaign was changed\.$/) })
  })
  it('🔴 one that Amazon does not have any more, and one whose bid does not change, are not sent: each of them broke the press in halves', async () => {
    await inside(async () => { for (const [id, x] of [['gone', { bidCents: 40, orphanedAt: new Date(), orphanReason: 'Amazon reports this entity no longer exists (keyword 1)' }], ['four', { bidCents: 4 }],
      // Marked as gone for a keyword that is missing, but it is an automatic target: such a mark is wrong, and the write takes it away.
      ['auto', { kind: 'AUTO', expressionType: 'CLOSE_MATCH', bidCents: 30, orphanedAt: new Date(), orphanReason: 'Amazon reports this entity no longer exists (keyword 2)' }]] as const) await c().adTarget.create({ data: { id, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `lamp ${id}`, status: 'ENABLED', ...x } }) })
    expect(await inside(() => payLess([{ id: 'lamp', best: 'top' }], { lessPct: 10, actor: 'user:kim' }))).toMatchObject([{ ok: true, bids: 4 }]); expect(Object.fromEntries(sent())).toEqual({ a: 45, b: 36, c: 11, auto: 27 })
    await inside(() => c().adTarget.deleteMany({ where: { id: { in: ['gone', 'four', 'auto'] } } }))
  })
  it('🔴 a keyword at 2 cents does not move, so it closes nothing; one that a stop holds counts with its own bid; one that is off not at all', async () => {
    await inside(async () => {
      await c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 10 } })
      for (const [id, x] of [['low', { bidCents: 2 }], ['held', { bidCents: 2, suppressedFromBidCents: 30 }], ['off', { bidCents: 11, status: 'PAUSED' }]] as const) await c().adTarget.create({ data: { id, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `lamp ${id}`, status: 'ENABLED', ...x } })
    })
    expect(await less()).toMatchObject([{ ok: true }]); expect(Object.fromEntries(sent())).toEqual({ a: 40, b: 32, c: 10, held: 24 })
    await inside(() => c().adTarget.update({ where: { id: 'held' }, data: { suppressedFromBidCents: 12 } })); vi.clearAllMocks()
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 11 } })); expect(await less()).toMatchObject([{ ok: false, bidsRefused: 2 }])
    await inside(() => c().adTarget.deleteMany({ where: { id: { in: ['low', 'held', 'off'] } } }))
  })
})
describe('"Do it all the same": bids that a limit holds, with a yes of their own', () => {
  const look = async () => (await inside(() => lookLess([{ id: 'lamp', best: 'top' }], 20))).lines, none = { bids: 0, atCents: null }
  it('the page is told before the press; where nothing is held there is nothing to say yes to', async () => {
    expect(await look()).toEqual([{ id: 'lamp', of: 3, stay: null }]); await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 11 } }))
    // 12 cents at +10% is 13.2 now; 11 cents at +38% is 15.2: 2 cents more.
    expect(await look()).toEqual([{ id: 'lamp', of: 3, stay: { low: { bids: 1, atCents: 11 }, high: none, moreCents: 2 } }]); expect([bids.mock.calls.length, place.mock.calls.length]).toEqual([0, 0])
  })
  it('🔴 one that Amazon does not have any more is not counted, though a limit would hold it', async () => {
    await inside(async () => { await c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 10 } }); await c().adTarget.create({ data: { id: 'gone', adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'lamp gone', status: 'ENABLED', bidCents: 11, orphanedAt: new Date(), orphanReason: 'Amazon reports this entity no longer exists (keyword 1)' } }) })
    expect(await look()).toEqual([{ id: 'lamp', of: 3, stay: null }]); await inside(() => c().adTarget.delete({ where: { id: 'gone' } }))
  })
  it('🔴 with the yes exactly that goes: the others down, this one at the limit, the good place up', async () => {
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 11 } })); const [{ stay }] = await look() as [{ stay: LessStay }]
    expect(await less(stay)).toMatchObject([{ ok: true, bids: 3 }]); expect(sent()).toEqual([['a', 40], ['b', 32], ['c', 11]]); expect(place.mock.calls[0]![0]).toMatchObject({ adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 38 }] })
  })
  it('🔴 a limit was changed since the page was read: nothing goes', async () => {
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 11 } })); const [{ stay }] = await look() as [{ stay: LessStay }]
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 35 } })); expect(await less(stay)).toMatchObject([{ ok: false, error: expect.stringMatching(/^Your limits hold other bids now/) }]); expect([bids.mock.calls.length, place.mock.calls.length]).toEqual([0, 0])
  })
  it('a bid that is at its limit already is not sent, and one over the highest bid goes down to it', async () => {
    await inside(() => c().campaign.update({ where: { id: 'lamp' }, data: { minBidCents: 12, maxBidCents: 35 } })); const [{ stay }] = await look() as [{ stay: LessStay }]
    expect(stay).toEqual({ low: { bids: 1, atCents: 12 }, high: { bids: 1, atCents: 35 }, moreCents: 4 }); await less(stay); expect(sent()).toEqual([['a', 35], ['b', 32]])
  })
})
describe('something stopped it halfway all the same (a limit of writes a day, a shop that says no)', () => {
  const went = (entityId: string, from: number, to: number, days = 1, reason = 'pay 20% less in the weak places') => c().campaignBidHistory.create({ data: { entityType: 'AD_TARGET', entityId, field: 'bid', oldValue: String(from), newValue: String(to), changedBy: 'user:kim', reason, changedAt: new Date(Date.now() - days * 86_400_000) } }), board = async () => (await inside(() => placesBoard({ days: 30 }))).campaigns[0]!
  it('🔴 the page knows how many bids went down, who and when', async () => {
    await inside(async () => { await went('a', 63, 50); await went('b', 50, 40) }); expect((await board()).paidLess).toMatchObject({ way: 'down', kind: 'you', name: 'Kim', bids: 2 })
  })
  it('🔴 in the seconds after a good press the place is still on its way: that is said, not "it stayed"', async () => {
    await inside(async () => { await went('a', 63, 50); await c().adMutation.create({ data: { entityType: 'CAMPAIGN', entityId: 'lamp', field: 'PLACEMENT_TOP', intendedValue: '38', state: 'PENDING', actor: 'user:kim' } }) })
    expect((await board()).paidLess).toMatchObject({ bids: 1, coming: true }); await inside(() => c().adMutation.deleteMany({})); expect((await board()).paidLess).not.toHaveProperty('coming')
  })
  it('not one that was taken back, that is older, or that was lowered for another reason', async () => {
    await inside(async () => { await went('a', 50, 40); await went('b', 50, 40, 5); await went('c', 15, 12, 1, 'Bid page: change bid') }); expect(await board()).not.toHaveProperty('paidLess')
  })
})
