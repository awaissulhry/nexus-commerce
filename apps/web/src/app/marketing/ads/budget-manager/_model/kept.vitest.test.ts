/** Changes that have no box in the list (goals, places, bids, on and off, very low bids) are kept beside it, go into a draft and come out of one. */
import { describe, expect, it } from 'vitest'
import type { AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { planOf, type Asked, type Kind, type Plan, type Step } from '../../campaigns/_manager/changes'
import { bidPlan, runPlan } from '../../campaigns/_manager/small'
import { campKey, campsOf, startStep, type Camp } from './camps'
import { commitOf, type Draft } from './drafts'
import { allOf, howMany, keptOf, openedOf, restWords, sentAway, stoppedAgain, wasOf } from './kept'

const line = (x: Partial<AdsManagerCampaignLine> = {}, settings: object = {}) => ({
  level: 'campaigns', key: 'AMAZON:c1', id: 'c1', channel: 'AMAZON', market: 'IT', currency: 'EUR', name: 'Lamps | IT', kind: 'sp_manual', status: 'on', access: { mayWrite: 'yes', why: null }, low: null, numbers: { spendCents: 9_000, acos: 20 },
  products: { count: 1, first: [] }, portfolio: null, settings: { budgetCents: 1_000, minBudgetCents: null, maxBudgetCents: 2_000, targetAcosPct: 25, places: { top: 0, rest: 0, page: 0 }, biddingType: 'fixed', ...settings }, auto: { rules: [], locks: [], budgetSetBy: null, ebay: null }, ...x,
}) as unknown as AdsManagerCampaignLine
const small = (level: 'groups' | 'keywords', id: string, more: object = {}) => ({ level, key: `AMAZON:${id}`, id, channel: 'AMAZON', market: 'IT', currency: 'EUR', name: level === 'groups' ? 'Red lamps' : 'red lamp', status: 'on', access: { mayWrite: 'yes', why: null }, kind: 'sp_manual', campaign: { id: 'c1', name: 'Lamps | IT' }, startBid: { bidCents: 40 }, bid: { bidCents: 50 }, ...more }) as unknown as AdsManagerGroupLine & AdsManagerKeywordLine
const ebay = line({ key: 'EBAY:e1', id: 'e1', channel: 'EBAY', kind: 'ebay_priority', name: 'eBay lamps' } as never), camps: Camp[] = campsOf({ lines: [line(), line({ key: 'AMAZON:c2', id: 'c2', name: 'Tents | IT' }), ebay] }, new Map([['c1', { id: 'c1', startCents: 800, limitAcosPct: 30, outNow: false }]])), [c1] = camps as [Camp]
const step = (p: Plan): Step => { if (p.state !== 'change') throw new Error(p.state); return p.step }, asked = (k: Kind, a: Asked, l = line()) => step(planOf(l, k, a))

describe('what is kept', () => {
  it('a goal, places, very low bids, the bidding type, bids and on or off are kept as a draft always held them', () => {
    const k = keptOf([asked('acos', { acos: 18 }), asked('places', { places: { top: 40, page: 10 } }), asked('onoff', { onoff: 'sleep' }), asked('type', { type: 'LEGACY_FOR_SALES' }), step(bidPlan(small('groups', 'g1'), 44)), step(bidPlan(small('keywords', 't1'), 55)), step(runPlan(small('keywords', 't2'), 'pause')), step(runPlan(small('groups', 'g1'), 'pause'))], camps, {}, {})
    expect(k.left).toBe(0); expect(k.boxes).toEqual({})
    const bare = Object.fromEntries(Object.entries(k.rest).map(([id, { was: _was, currency: _currency, ...more }]) => [id, more]))
    expect(bare).toEqual({
      c1: { entityType: 'campaign', name: 'Lamps | IT', targetAcos: 0.18, placements: { tos: 40, pdp: 10 }, suppress: true, biddingStrategy: 'LEGACY_FOR_SALES' }, g1: { entityType: 'adgroup', name: 'Red lamps', bidCents: 44, status: 'PAUSED' }, t1: { entityType: 'target', name: 'red lamp', bidCents: 55 }, t2: { entityType: 'target', name: 'red lamp', status: 'PAUSED' },
    })
    expect(commitOf(k.rest, () => 'IT').map((r) => r.kind).sort()).toEqual(['adgroupBid', 'adgroupStatus', 'biddingStrategy', 'placement', 'suppress', 'targetAcos', 'targetBid', 'targetStatus'])
    expect(howMany(k.rest)).toBe(8); expect(restWords(k.rest)).toBe('goal ACoS 1, places 1, bids 2, on or off 2, very low bids 1, bidding type 1')
  })
  it('what it was before and its money are kept too, for the look before it is sent: pounds stay pounds, and nothing of this goes to the server', () => {
    const uk = { market: 'GB', currency: 'GBP' }, k = keptOf([step(bidPlan(small('keywords', 't1', uk), 55)), step(runPlan(small('keywords', 't1', uk), 'pause'))], camps, {}, {}).rest.t1!
    expect(k.currency).toBe('GBP'); expect(k.was).toEqual({ bidCents: '£0.50', status: 'On' })
    expect([wasOf(k, 'bidCents'), wasOf(k, 'status'), wasOf({ bidCents: 5 }, 'bidCents')]).toEqual(['£0.50 when kept', 'On when kept', 'As it is'])
    expect(commitOf({ t1: k }, () => 'GB')).toEqual([{ entityType: 'target', entityId: 't1', kind: 'targetBid', bidCents: 55 }, { entityType: 'target', entityId: 't1', kind: 'targetStatus', status: 'PAUSED' }])
    expect(sentAway({}, { t1: k }, camps, new Set(['targetBid:t1', 'targetStatus:t1'])).rest).toEqual({}); expect(howMany({ t1: k })).toBe(2)
  })
  it('what has a box in the list goes into its box', () => {
    const k = keptOf([asked('budget', { budget: { mode: 'set', value: 14 } }), asked('limits', { limits: { min: 5, max: 20 } }), startStep(c1, 900)], camps, {}, {})
    expect(k.boxes).toEqual({ [campKey(c1.id, 'budget')]: 1_400, [campKey(c1.id, 'low')]: 500, [campKey(c1.id, 'start')]: 900 }); expect(k.rest).toEqual({}); expect(k.left).toBe(0)
  })
  it('a second change of the same thing takes the place of the first; the others stay', () => {
    const one = keptOf([asked('acos', { acos: 18 }), asked('places', { places: { top: 40 } })], camps, {}, {}), two = keptOf([asked('acos', { acos: 15 }), asked('places', { places: { page: 10 } })], camps, one.boxes, one.rest)
    expect(two.rest.c1).toMatchObject({ targetAcos: 0.15, placements: { tos: 40, pdp: 10 } })
  })
  it('what no draft ever could hold is left out and counted: a pause of a campaign, no goal at all, anything of eBay but a budget', () => {
    expect(keptOf([asked('onoff', { onoff: 'pause' }), asked('acos', { acos: null }), asked('onoff', { onoff: 'pause' }, ebay)], camps, {}, {})).toEqual({ boxes: {}, rest: {}, left: 3 })
  })
})

describe('a draft opens whole', () => {
  const d: Draft = { id: 'd', name: 'Winter', createdAt: 1, changes: { c1: { budgetCents: 1_500, minCents: 500, suppress: false, targetAcos: 0.2, biddingStrategy: 'AUTO_FOR_SALES' }, c2: { budgetCents: 700 }, gone: { budgetCents: 300, placements: { tos: 5 } }, t1: { entityType: 'target', bidCents: 30, status: 'ENABLED' } } }
  it('its numbers stand in the boxes, all the rest beside them; a campaign that is not in the list keeps everything', () => {
    const o = openedOf(d, camps, {}, {})
    expect(o.boxes).toEqual({ [campKey('AMAZON:c1', 'budget')]: 1_500, [campKey('AMAZON:c1', 'low')]: 500, [campKey('AMAZON:c2', 'budget')]: 700 })
    expect(o.rest).toEqual({ c1: { suppress: false, targetAcos: 0.2, biddingStrategy: 'AUTO_FOR_SALES' }, gone: { budgetCents: 300, placements: { tos: 5 } }, t1: { entityType: 'target', bidCents: 30, status: 'ENABLED' } })
  })
  it('saved again it is the same draft', () => {
    const o = openedOf(d, camps, {}, {}), again = allOf(o.boxes, o.rest, camps)
    expect(again.left).toBe(0); expect(commitOf(again.changes, () => 'IT').map((r) => JSON.stringify(r)).sort()).toEqual(commitOf(d.changes, () => 'IT').map((r) => JSON.stringify(r)).sort())
    expect(again.changes.c1!.biddingStrategy).toBe('AUTO_FOR_SALES')
  })
  it('what went is gone from the page, what was refused stays', () => {
    const o = openedOf(d, camps, {}, {}), left = sentAway(o.boxes, o.rest, camps, new Set(['budget:c1', 'targetAcos:c1', 'targetBid:t1', 'placement:gone']))
    expect(left.boxes).toEqual({ [campKey('AMAZON:c1', 'low')]: 500, [campKey('AMAZON:c2', 'budget')]: 700 })
    expect(left.rest).toEqual({ c1: { suppress: false, biddingStrategy: 'AUTO_FOR_SALES' }, gone: { budgetCents: 300 }, t1: { entityType: 'target', status: 'ENABLED' } })
  })
  it('what was stopped before it left stands on the page again; what went at once does not come back', () => {
    const all = allOf({}, openedOf(d, camps, {}, {}).rest, camps).changes, went = new Set(['targetAcos:c1', 'restore:c1', 'targetBid:t1']), gone = sentAway({}, all, camps, went)
    expect(gone.rest.t1).toEqual({ entityType: 'target', status: 'ENABLED' })
    const back = stoppedAgain(gone.boxes, gone.rest, camps, d.changes, new Set(['targetAcos:c1', 'targetBid:t1', 'budget:c1']))
    expect(back.rest.t1).toEqual({ entityType: 'target', bidCents: 30, status: 'ENABLED' }); expect(back.rest.c1).toEqual({ targetAcos: 0.2, biddingStrategy: 'AUTO_FOR_SALES' }); expect(back.boxes).toEqual({ [campKey('AMAZON:c1', 'budget')]: 1_500 })
  })
})
