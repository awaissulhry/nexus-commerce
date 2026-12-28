import { describe, expect, it } from 'vitest'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { adsSwitchedOff } from '@nexus/shared/ads-places'
import { campKey, campsOf, changed, daySums, earnBand, faultOf, faultsOf, groupTiles, inGroups, loses, maySteps, reviewSteps, shortName, stepsOf, tiles, whoSets, type Camp } from './camps'
import { changesOf, changeWords, commitOf, leftOutOf, readDrafts, ruleOf, sizeWords } from './drafts'

const line = (x: Partial<AdsManagerCampaignLine> = {}, settings: object = {}) => ({
  level: 'campaigns', key: 'AMAZON:c1', id: 'c1', channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency: 'EUR', name: 'Lumen | IT | Exact', kind: 'sp_manual', status: 'on', access: { mayWrite: 'yes', why: null }, setBy: null, low: null,
  numbers: { spendCents: 9_000, salesCents: 45_000, acos: 20, orders: 9 }, notRead: null, products: { count: 1, first: [] }, portfolio: null, shopId: 'S1',
  settings: { budgetCents: 1_000, minBudgetCents: null, maxBudgetCents: 2_000, targetAcosPct: 25, places: { top: 0, rest: 0, page: 0 }, biddingType: 'down_only', ...settings }, auto: { rules: [], locks: [], budgetSetBy: { kind: 'rule', name: 'More for what sells', id: 'r1', also: [] }, ebay: null }, ...x,
}) as unknown as AdsManagerCampaignLine
const board = new Map([['c1', { id: 'c1', startCents: 800, limitAcosPct: 30, outNow: false }]])
const camp = (x: Partial<AdsManagerCampaignLine> = {}, s: object = {}): Camp => campsOf({ lines: [line(x, s)] }, board)[0]!

describe('a campaign on the page', () => {
  it('joins the list with the start value; a campaign without a day budget is not here', () => {
    expect(camp()).toMatchObject({ budget: 1_000, start: 800, high: 2_000, earnsTo: 30, may: true, held: null, who: { word: 'Rule', name: 'More for what sells' } })
    expect(campsOf({ lines: [line({}, { budgetCents: null })] }, board)).toEqual([]); expect(campsOf({ lines: [line()] }, null)[0]!.start).toBeUndefined()
  })
  it('says who sets it, and why nothing can be changed', () => {
    expect(whoSets(line({ access: { mayWrite: 'read', why: 'only read' } }))).toEqual({ word: 'Only read', name: null }); expect(camp({ access: { mayWrite: 'read', why: 'only read' } }).held).toBeTruthy()
    expect(camp({ auto: { rules: [], locks: ['budget'], budgetSetBy: { kind: 'nobody', name: null, id: null, also: [] }, ebay: null } })).toMatchObject({ locked: true, may: false, who: { word: 'Nobody' } })
    // In test mode the server says "read", and still every change may be tried.
    expect(camp({ access: { mayWrite: 'read', why: adsSwitchedOff('Amazon') } })).toMatchObject({ may: true, held: null })
  })
  it('loses money, earns, or nobody knows', () => {
    expect([loses(camp()), earnBand(camp())]).toEqual([false, 1]); expect(loses(camp({ numbers: { spendCents: 9_000, acos: 41 } as never }))).toBe(true); expect(loses(camp({ numbers: { spendCents: 9_000, acos: null } as never }))).toBe(true)
    const unknown = campsOf({ lines: [line()] }, new Map())[0]!; expect([loses(unknown), earnBand(unknown)]).toEqual([null, 4])
  })
})

describe('changes and their steps', () => {
  it('a budget goes with the budget it was counted from, and asks before it passes the highest', () => {
    const c = camp(), d = changed({}, c, 'budget', 2_500), [s] = stepsOf([c], d)
    expect(s).toMatchObject({ kind: 'budget', now: '€10.00', to: 'shop', req: { method: 'PATCH', body: { dailyBudget: 25, expectedDailyBudget: 10, stopWindow: 'person' } } }); expect(s!.past).toMatch(/over your highest/)
    expect(changed(d, c, 'budget', 1_000)).toEqual({})
  })
  it('a new highest budget is saved first, then the budget: no question about the old limit', () => {
    const c = camp(), d = { [campKey(c.id, 'budget')]: 2_500, [campKey(c.id, 'high')]: 3_000 }, steps = stepsOf([c], d), limits = steps.find((s) => s.id.startsWith('limits:'))!, budget = steps.find((s) => s.kind === 'budget')!
    expect(budget.past).toBeUndefined(); expect(budget.after).toBe(limits.id); expect(limits.req.body).toEqual({ minBudgetCents: null, maxBudgetCents: 3_000 })
  })
  it('the start value and the lock stay in Nexus, and have a way back', () => {
    const c = camp(), [start, lock] = stepsOf([c], { [campKey(c.id, 'start')]: null, [campKey(c.id, 'may')]: false })
    expect(start).toMatchObject({ to: 'nexus', req: { body: { budgetBaselineCents: null } }, back: { body: { budgetBaselineCents: 800 } } }); const at = `/api/advertising/campaigns/${c.line.id}/pins`; expect(lock).toMatchObject({ next: 'No', req: { path: at, body: { pinBudget: true } }, back: { path: at, body: { pinBudget: false } } })
    expect(reviewSteps([start!, lock!]).map((r) => r.what)).toEqual(['Start value', 'Nexus may change the budget'])
    const closed = camp({ access: { mayWrite: 'only_you', why: null } }); expect(maySteps(closed, true)).toMatchObject([{ what: 'Nexus may write' }]); expect(maySteps(closed, false)).toHaveLength(1)
  })
  it('a wrong number says what is wrong and whose it is', () => {
    const c = camp(); expect(faultOf(c, 'budget', { [campKey(c.id, 'budget')]: 50 })).toMatch(/smallest budget/); expect(faultOf(c, 'low', { [campKey(c.id, 'low')]: 3_000 })).toBe('The lowest is over the highest')
    expect(faultsOf([c], { [campKey(c.id, 'start')]: NaN })).toMatchObject([{ camp: { id: c.id }, words: expect.stringMatching(/number/) }]); expect(faultOf(c, 'high', {})).toBeNull()
  })
})

describe('drafts', () => {
  it('old ones open; what is no draft does not break the page', () => {
    const old = [{ id: 'a', name: 'Winter', createdAt: 1, changes: { c1: { budgetCents: 500 } } }, { id: 'b', name: 'Later', createdAt: 5, changes: {} }, { nonsense: 1 }]
    expect(readDrafts(JSON.stringify(old)).map((d) => d.id)).toEqual(['b', 'a']); expect([readDrafts(null), readDrafts('{'), readDrafts('5')]).toEqual([[], [], []])
  })
  it('the boxes become a draft, and a draft becomes requests; the bidding type is only ever down', () => {
    const c = camp(), { changes, left } = changesOf({ [campKey(c.id, 'budget')]: 700, [campKey(c.id, 'high')]: null, [campKey(c.id, 'may')]: false }, [c])
    expect(changes).toEqual({ c1: { entityType: 'campaign', budgetCents: 700, maxCents: null } }); expect(left).toBe(1)
    expect(commitOf(changes, () => 'IT')).toEqual([{ entityType: 'campaign', entityId: 'c1', campaignId: 'c1', kind: 'limit', marketplace: 'IT', maxCents: null }, { entityType: 'campaign', entityId: 'c1', campaignId: 'c1', kind: 'budget', budgetCents: 700 }])
    const more = { c1: { biddingStrategy: 'AUTO_FOR_SALES', suppress: false, targetAcos: 0.25, placements: { tos: 50 } }, g1: { entityType: 'adgroup' as const, bidCents: 45, status: 'PAUSED' } }
    expect(commitOf(more, () => 'IT').map((x) => x.kind)).toEqual(['restore', 'targetAcos', 'placement', 'adgroupBid', 'adgroupStatus']); expect(leftOutOf(more)).toBe(1)
    expect([changeWords(more.c1, 'EUR'), changeWords(more.g1, 'EUR'), sizeWords(more)]).toEqual(['Bids back, goal ACoS 25%, bidding up and down, top of search 50%', 'Bid €0.45, status paused', '1 campaign, 1 ad group or keyword'])
    expect(ruleOf(more)).toMatchObject({ actions: [{ type: 'set_campaign_target_acos', targetAcos: 0.25 }, { type: 'set_placement_multiplier', placement: 'PLACEMENT_TOP', percentage: 50 }], out: 2 })
  })
})

describe('a limit in a draft', () => {
  const limit = (s: Parameters<typeof commitOf>[0][string]) => commitOf({ c1: s }, () => 'IT').find((x) => x.kind === 'limit')
  it('a lowest alone leaves the highest out, and the other way round: null would clear it', () => {
    const low = limit({ entityType: 'campaign', minCents: 600 }); expect(low).toEqual({ entityType: 'campaign', entityId: 'c1', campaignId: 'c1', marketplace: 'IT', kind: 'limit', minCents: 600 }); expect(JSON.stringify(low)).not.toContain('maxCents')
    expect(limit({ entityType: 'campaign', maxCents: 9_000 })).toEqual({ entityType: 'campaign', entityId: 'c1', campaignId: 'c1', marketplace: 'IT', kind: 'limit', maxCents: 9_000 })
  })
  it('a pinned budget sends both, and no limit goes when none was typed', () => {
    expect(limit({ entityType: 'campaign', budgetCents: 1_000, minCents: 1_000, maxCents: 1_000 })).toMatchObject({ minCents: 1_000, maxCents: 1_000 }); expect(limit({ entityType: 'campaign', budgetCents: 1_000 })).toBeUndefined()
  })
})

describe('the map and the sums', () => {
  it('tiles fill the box, as big as their money; nothing at all gives no tile', () => {
    const t = tiles([6, 3, 1], { x: 0, y: 0, w: 200, h: 100 }), area = (i: number) => t[i]!.w * t[i]!.h
    expect(Math.round(t.reduce((a, x) => a + x.w * x.h, 0))).toBe(20_000); expect(area(0) / area(2)).toBeCloseTo(6); expect(tiles([0, 0], { x: 0, y: 0, w: 10, h: 10 }).every((x) => x.w === 0)).toBe(true)
  })
  it('ad groups are tiles too: each earns or loses by the cost of the product of its campaign, and one that spent nothing can still be pressed', () => {
    const c = camp(), g = (id: string, x: object = {}) => ({ level: 'groups', key: `AMAZON:${id}`, id, channel: 'AMAZON', market: 'IT', currency: 'EUR', name: `Group ${id}`, status: 'on', campaign: { id: 'c1', name: 'Lumen | IT | Exact' }, numbers: { spendCents: 5_000, acos: 41 }, startBid: { bidCents: 40 }, ...x }) as never
    const t = groupTiles([g('g1'), g('g2', { numbers: { spendCents: 0, acos: null } }), g('g3', { campaign: { id: 'other', name: 'Not here' } })], [c])
    expect(t.map((x) => [x.id, x.line.name, x.line.numbers.spendCents, x.earnsTo])).toEqual([['AMAZON:g1', 'Group g1', 5_000, 30], ['AMAZON:g2', 'Group g2', 0, 30]]); expect(earnBand(t[0]!)).toBe(3)
    expect(tiles(inGroups(t), { x: 0, y: 0, w: 1_000, h: 400 }).every((r) => r.w > 2 && r.h > 2)).toBe(true)
  })
  it('one sum for each currency, without the paused ones', () => {
    expect(daySums([camp(), camp({ status: 'paused' }), camp({ currency: 'GBP' })])).toEqual([{ currency: 'EUR', cents: 1_000 }, { currency: 'GBP', cents: 1_000 }]); expect(shortName('Lumen | IT | Exact', 'Lumen')).toBe('IT · Exact')
  })
})
