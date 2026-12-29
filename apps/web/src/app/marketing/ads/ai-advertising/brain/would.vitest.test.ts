/** What the Brain would do, in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import { lockBodies, lockWords, numberFor, settingBody, SETTINGS } from './brainWords'
import { joined, wouldHarvest, wouldHours, wouldMoney, wouldNegatives, wouldState, wouldStructure } from './would'

describe('what it would do', () => {
  it('budgets: only the ones that move, with the step of today', () => {
    const v = { plan: { campaigns: [{ campaignId: 'a', name: 'Lamp exact', action: 'raise', money: { todayCents: 800, stepCents: 1000, targetCents: 2000, usagePct: 98, acosPct: 14 } }, { campaignId: 'b', name: 'Lamp broad', action: 'keep', money: { todayCents: 500, stepCents: 500 } }] } }
    expect(wouldMoney(v, 'EUR').lines).toEqual([{ id: 'm:a', part: 'budgets', what: 'Give “Lamp exact” more money', why: 'it uses 98% of its budget, ACoS 14%', now: '€8.00', next: '€10.00 a day', asked: false }])
  })
  it('money that a person may not see is hidden, not zero', () => { expect(wouldMoney({ plan: { campaigns: [{ campaignId: 'a', name: 'L', action: 'lower' }] } }, 'EUR').lines[0]).toMatchObject({ now: 'Hidden', next: 'Hidden a day' }) })
  it('one word in two places is one line; what is held back is only counted', () => {
    const add = (text: string, adGroupId: string, heldBy: string | null = null, status = 'SHADOW') => ({ status, heldBy, negative: { text, match: 'EXACT', campaignId: 'c', adGroupId }, evidence: { clicks: 34, orders: 0, windowDays: 60 } }), v = wouldNegatives({ adds: [add('lamp toy', 'g1'), add('lamp toy', 'g2'), add('lamp kids', 'g1', 'the cap', 'HELD')] })
    expect([v.lines.map((l) => [l.what, l.why, l.next]), v.held]).toEqual([[['Block “lamp toy”', '34 clicks, no order in 60 days', 'Blocked in 2 places']], 1])
  })
  it('new keywords, stops, the week and campaigns', () => {
    expect(wouldHarvest({ harvests: [{ term: 'red lamp', status: 'SHADOW', heldBy: null, evidence: { clicks: 20, orders: 1, windowDays: 60 }, money: { bidCents: 46 } }, { term: 'old', status: 'DONE', heldBy: null }] }, 'EUR').lines).toMatchObject([{ what: 'Make “red lamp” a keyword', why: '20 clicks, 1 order in 60 days', next: '€0.46, exact' }])
    expect(wouldState({ campaigns: [{ campaignId: 'c', name: 'Lamp auto', action: 'pause', cause: 'stock' }, { campaignId: 'd', name: 'x', action: 'keep', cause: 'none' }] }).lines).toMatchObject([{ what: 'Pause “Lamp auto”', why: 'Nothing is in stock', now: 'On', next: 'Paused' }])
    expect([wouldHours({ painted: { held: null, changes: [1, 2], moreChanges: 3 } }).lines[0]!.what, wouldHours({ painted: { held: 'thin', changes: [1] } }), wouldHours({ painted: null })]).toEqual(['Paint 5 hours of the week again', { lines: [], held: 1 }, { lines: [], held: 0 }])
    expect(wouldStructure({ decidedNow: [{ kind: 'SKC', key: 'k', term: 'red lamp', does: 'asks a person' }, { kind: 'SPLIT', key: 's', does: 'held' }] })).toMatchObject({ held: 1, lines: [{ what: 'Give “red lamp” a campaign of its own', asked: true }] })
  })
  it('questions stand first', () => { expect(joined([wouldState({ campaigns: [{ campaignId: 'c', name: 'A', action: 'pause', cause: 'x' }] }), wouldHours({ status: 'PROPOSED', painted: { held: null, changes: [1] } })]).lines.map((l) => l.part)).toEqual(['hours', 'state']) })
})
describe('limits and locks', () => {
  const s = SETTINGS[0]!, p = { productId: 'lamp', market: 'IT' }
  it('takes only a whole number that fits', () => { expect([numberFor(s, '15'), numberFor(s, ''), numberFor(s, '1.5'), numberFor(s, '900')]).toEqual([{ n: 15 }, ...Array(3).fill({ error: 'A whole number from 0 to 200' })]); expect(settingBody(p, s.key, 15)).toMatchObject({ op: 'set-value', key: 'negativesPerDay', value: 15, approve: true }) })
  it('a word is held in both parts that could touch it', () => {
    expect(lockBodies(p, 'lock', 'term', '  Red  Lamp ').map((b) => [b.lever, b.ref])).toEqual([['negatives', 'term:red lamp'], ['harvest', 'term:red lamp']])
    expect([lockBodies(p, 'unlock', 'hourCell', 'd1h9')[0], lockBodies(p, 'lock', 'campaign', 'c1')[0]]).toMatchObject([{ op: 'unlock', lever: 'hours', ref: 'hourCell:d1h9' }, { lever: 'bids', campaignId: 'c1' }])
  })
  it('says what is locked', () => { expect(['term:red lamp', 'hourCell:d1h9', 'lane:TOP_OF_SEARCH'].map(lockWords)).toEqual(['“red lamp”', 'Monday, 09:00', 'Top of search']) })
})
