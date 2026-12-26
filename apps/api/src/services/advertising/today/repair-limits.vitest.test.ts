/**
 * The numbers that an alert proposes: never past a limit of the person, never lower "up" or higher "down", and never at ads that a page of
 * Nexus cannot change. On the production schema (PGlite), business profiles ON. Names and numbers are made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work), c = () => database.client as any
const { bidsWithin, higherWithin, inLimits, isOurs, leftOut, lowerWithin } = await import('./repair-limits.js'), { alertsNow } = await import('./alerts.js'), { effectiveBidBounds } = await import('../ads-write-gate.js')

describe('one number inside the limits', () => {
  it('🔴 lower: to the highest bid when that is lower still, never under the lowest bid, and not at all where it stands there already', () => {
    expect([lowerWithin(105, 84, { min: null, max: 70 }), lowerWithin(105, 84, { min: null, max: 90 }), lowerWithin(40, 32, { min: 35, max: null }), lowerWithin(27, 22, { min: 30, max: null }), lowerWithin(30, 24, { min: 30, max: null }), lowerWithin(100, 80, { min: null, max: null })]).toEqual([70, 84, 35, null, null, 80])
  })
  it('limits that cross each other leave no number that is right for both', () => expect(lowerWithin(100, 80, { min: 60, max: 50 })).toBeNull())
  it('higher: up to the highest one, and not at all from there', () => expect([higherWithin(1000, 1500, { min: null, max: 1200 }), higherWithin(1000, 1500, { min: null, max: null }), higherWithin(1000, 1500, { min: null, max: 1000 }), higherWithin(1300, 1500, { min: null, max: 1000 })]).toEqual([1200, 1500, null, null]))
  it('the ones that stay out are counted', () => { expect(inLimits([1, 2, 3], (n) => (n === 2 ? null : n * 10))).toEqual({ lines: [{ l: 1, next: 10 }, { l: 3, next: 30 }], limit: 1 }); expect([leftOut(0, 0), leftOut(2, 0)]).toEqual([{}, { out: { other: 2, limit: 0, lately: 0 } }]) })
  it('Sponsored Products, and a row that does not say what it is', () => expect([{ type: 'SP' }, { adProduct: 'SPONSORED_PRODUCTS', type: 'SB' }, { type: 'SB' }, { adProduct: 'SPONSORED_DISPLAY', type: 'SP' }, {}].map(isOurs)).toEqual([true, true, false, false, true]))
})

const DAY = 86_400_000, day = (n: number) => new Date(new Date(Date.now() - n * DAY).toISOString().slice(0, 10))
const spend = (entityType: string, entityId: string, localEntityId: string | null, adProduct: string) => [2, 3, 4].map((n) => ({ profileId: 'p1', marketplace: 'IT', adProduct, entityType, entityId, localEntityId, date: day(n), clicks: 20, impressions: 900, costMicros: 20_000_000n, sales7dCents: 2_000, orders7d: 1, currencyCode: 'EUR', reportedAt: new Date() }))
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await c().product.create({ data: { id: 'lamp', sku: 'LAMP', name: 'Test lamp', basePrice: 20 } })
    for (const [id, name, type, adProduct] of [['sp', 'Lamp words', 'SP', 'SPONSORED_PRODUCTS'], ['sb', 'Lamp brand', 'SB', 'SPONSORED_BRANDS']] as const) {
      await c().campaign.create({ data: { id, name, type, adProduct, marketplace: 'IT', status: 'ENABLED', startDate: day(90), dailyBudget: 30, dailyBudgetCurrency: 'EUR', dynamicBidding: { targetAcos: 0.2 } } })
      await c().adGroup.create({ data: { id: `g-${id}`, campaignId: id, name: 'group', defaultBidCents: 50 } }); await c().adProductAd.create({ data: { adGroupId: `g-${id}`, productId: 'lamp', asin: 'LAMP', status: 'ENABLED' } })
      await c().amazonAdsDailyPerformance.createMany({ data: spend('CAMPAIGN', `x-${id}`, id, adProduct) })
    }
    // It earns well and costs ten times as much as in the days before.
    await c().campaign.create({ data: { id: 'jump', name: 'Lamp jump', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', startDate: day(90), dailyBudget: 30, dailyBudgetCurrency: 'EUR' } })
    await c().amazonAdsDailyPerformance.createMany({ data: [2, 3, 4].flatMap((n) => [[n, 60_000_000n], [n + 7, 6_000_000n]] as const).map(([n, costMicros]) => ({ profileId: 'p1', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: 'x-jump', localEntityId: 'jump', date: day(n), clicks: 20, impressions: 900, costMicros, sales7dCents: 90_000, orders7d: 9, currencyCode: 'EUR', reportedAt: new Date() })) })
    for (const [id, bid, g] of [['high', 105, 'sp'], ['middle', 60, 'sp'], ['near', 35, 'sp'], ['at', 30, 'sp'], ['brand', 90, 'sb']] as const) {
      await c().adTarget.create({ data: { id, adGroupId: `g-${g}`, externalTargetId: `x-${id}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `lamp ${id}`, bidCents: bid, status: 'ENABLED' } })
      await c().amazonAdsDailyPerformance.createMany({ data: spend('AD_TARGET', `x-${id}`, null, g === 'sb' ? 'SPONSORED_BRANDS' : 'SPONSORED_PRODUCTS') })
    }
  })
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(() => inside(async () => { await c().adBidPolicy.deleteMany({}); await c().adsStrategy.deleteMany({}); await c().campaign.updateMany({ data: { minBidCents: null, maxBidCents: null } }) }))

const repair = async () => { const a = await alertsNow(7), c = a.alerts.flatMap((x) => x.choices).filter((x) => x.repair === 'bids_down'); expect(a.unread).toEqual([]); expect(c).toHaveLength(1); return { lines: Object.fromEntries(c[0]!.lines.map((l) => [l.id, [l.now!.v, l.next!.v]])), out: c[0]!.out } }
const limits = (min: number, max: number) => c().adsStrategy.create({ data: { market: 'IT', level: 'MARKET', scopeId: '*', label: 'IT market', updatedBy: 'user:u1', minBidCents: min, maxBidCents: max } })

describe('"Lower the bids" of an alert', () => {
  it('🔴 a keyword of Sponsored Brands is not in it, and is counted', () => inside(async () => expect(await repair()).toEqual({ lines: { high: [105, 84], middle: [60, 48], near: [35, 28], at: [30, 24] }, out: { other: 1, limit: 0, lately: 0 } })))
  it('🔴 a keyword that Amazon does not have any more is not offered again and again; one whose mark contradicts itself is', () => inside(async () => {
    const gone = (id: string, n: string) => c().adTarget.update({ where: { id }, data: { orphanedAt: new Date(), orphanReason: `Amazon reports this entity no longer exists (${n})` } })
    await gone('high', 'keyword 1'); await gone('middle', 'targetingClause 2')
    expect((await repair()).lines).toEqual({ middle: [60, 48], near: [35, 28], at: [30, 24] })
    await c().adTarget.updateMany({ data: { orphanedAt: null, orphanReason: null } })
  }))
  it('🔴 the limits of the ads strategy: 1.05 goes to 0.70, not to 0.84; nothing goes under 0.30, and what stands there stays out', () => inside(async () => {
    await limits(30, 70)
    expect(await repair()).toEqual({ lines: { high: [105, 70], middle: [60, 48], near: [35, 30] }, out: { other: 1, limit: 1, lately: 0 } })
  }))
  it('🔴 an older limit of the market and one of the campaign itself count too, and the write gate finds each new bid inside', () => inside(async () => {
    await c().adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', minBidCents: 33, maxBidCents: 80 } }); await c().campaign.update({ where: { id: 'sp' }, data: { maxBidCents: 45 } })
    const r = await repair(), b = await effectiveBidBounds({ campaignId: 'sp', campaign: await c().campaign.findUniqueOrThrow({ where: { id: 'sp' } }), adGroupId: 'g-sp' })
    expect(r).toEqual({ lines: { high: [105, 45], middle: [60, 45], near: [35, 33] }, out: { other: 1, limit: 1, lately: 0 } }); expect([b.min!.value, b.max!.value]).toEqual([33, 45])
  }))
  it('🔴 a keyword that was lowered in the last 3 days is not lowered again from the same numbers; one that was stopped, raised or changed long ago is', () => inside(async () => {
    const went = (entityId: string, oldValue: number, newValue: number, ago = 1) => c().campaignBidHistory.create({ data: { entityType: 'AD_TARGET', entityId, field: 'bid', oldValue: String(oldValue), newValue: String(newValue), changedBy: 'user:u1', changedAt: new Date(Date.now() - ago * DAY) } })
    await went('high', 131, 105); await went('middle', 75, 60, 4); await went('near', 40, 32); await went('at', 25, 30)
    expect(await repair()).toEqual({ lines: { middle: [60, 48], near: [35, 28], at: [30, 24] }, out: { other: 1, limit: 0, lately: 1 } })
    for (const [id, bid] of [['middle', 60], ['near', 35], ['at', 30]] as const) await went(id, bid + 9, bid)
    const a = (await alertsNow(7)).alerts.find((x) => x.trouble === 'too_expensive' && x.product)!
    expect(a.choices).toEqual([{ repair: 'look', more: null, lines: [], held: null, out: { other: 1, limit: 0, lately: 4 } }, { repair: 'block', more: 'cost', lines: [], held: null }])
    await c().campaignBidHistory.deleteMany({})
  }))
  it('the ceiling of the price for a click is a highest bid too', () => inside(async () => {
    await c().adTarget.update({ where: { id: 'high' }, data: { clicks: 10, spendCents: 400 } }); await c().campaign.update({ where: { id: 'sp' }, data: { dynamicBidding: { targetAcos: 0.2, cpcCeiling: { enabled: true, multiple: 1.5 } } } })
    expect((await repair()).lines.high).toEqual([105, 60])
    await c().adTarget.update({ where: { id: 'high' }, data: { clicks: 0, spendCents: 0 } }); await c().campaign.update({ where: { id: 'sp' }, data: { dynamicBidding: { targetAcos: 0.2 } } })
  }))
  it('🔴 the largest change of a campaign holds a proposal too, and a bid far over its highest one goes there at once, by hand', () => inside(async () => {
    await c().campaign.update({ where: { id: 'sp' }, data: { dynamicBidding: { targetAcos: 0.2, maxBidChangePct: 10 } } })
    expect((await repair()).lines).toMatchObject({ high: [105, 95], middle: [60, 54] })
    await c().adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 70 } })
    const want = (id: string, now: number, next: number) => ({ id, adGroupId: 'g-sp', campaignId: 'sp', now, next }), at = await bidsWithin([want('high', 105, 40), want('middle', 60, 40), want('near', 35, 80), want('at', 75, 90)])
    expect([...at]).toEqual([['high', { next: 70, byHand: true }], ['middle', { next: 54, byHand: false }], ['near', { next: 39, byHand: false }], ['at', { next: null, byHand: false }]])
    await c().campaign.update({ where: { id: 'sp' }, data: { dynamicBidding: { targetAcos: 0.2 } } })
  }))
})
it('🔴 "Lower 1 budget by 30%": not again the day after, not under the lowest budget of the campaign', () => inside(async () => {
  const jump = async () => (await alertsNow(7)).alerts.find((a) => a.trouble === 'spend_jump')!.choices.map((x) => [x.repair, x.lines.map((l) => [l.now!.v, l.next!.v]), x.out?.lately ?? 0, x.out?.limit ?? 0])
  expect(await jump()).toEqual([['budget_down', [[3000, 2100]], 0, 0], ['look', [], 0, 0]])
  await c().campaign.update({ where: { id: 'jump' }, data: { minBudgetCents: 2500 } }); expect((await jump())[0]).toEqual(['budget_down', [[3000, 2500]], 0, 0])
  await c().campaign.update({ where: { id: 'jump' }, data: { minBudgetCents: 3000 } }); expect(await jump()).toEqual([['look', [], 0, 1]]); await c().campaign.update({ where: { id: 'jump' }, data: { minBudgetCents: null } })
  await c().campaignBidHistory.create({ data: { entityType: 'CAMPAIGN', entityId: 'jump', campaignId: 'jump', field: 'dailyBudget', oldValue: '43', newValue: '30', changedBy: 'user:u1', changedAt: new Date(Date.now() - DAY) } })
  expect(await jump()).toEqual([['look', [], 1, 0]]); await c().campaignBidHistory.deleteMany({})
}))
