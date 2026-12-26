/** A yes sends what the person saw, or nothing: the comparison, for every kind that carries a number and for a card of many things. Pure; made-up names. */
import { describe, expect, it } from 'vitest'
import { changedSince, changedWords, makesOf, numberOf, shownIn, stampOf } from './yes-shown.js'

const bid = { type: 'bid_apply', op: 'incPct', value: 20, adTargetId: 't1' }, live = (wouldChange: string, more = {}) => ({ ok: true, output: { dryRun: true, adTargetId: 't1', campaignId: 'c1', id: 'g1', wouldChange, ...more } })
const card = (proposedAction: object, over = {}) => ({ entityType: 'AD_TARGET', entityId: 't1', proposedAction, ...over })

describe('the number of a yes', () => {
  it('in the unit of the page: a bid and a budget in cents, a place in percent, a start bid of its ad group', () => {
    expect(numberOf(bid, live('35¢ → 42¢'))).toEqual({ unit: 'bid', now: 35, next: 42, at: { entity: 'AD_TARGET', id: 't1' } })
    expect(numberOf({ type: 'bid_down' }, { ok: true, output: { target: 'ad_group', id: 'g1', wouldChange: '45→36 cents' } })).toEqual({ unit: 'bid', now: 45, next: 36, at: { entity: 'AD_GROUP', id: 'g1' } })
    expect(numberOf({ type: 'budget_apply' }, live('€20.00 → €24.50'))).toMatchObject({ unit: 'budget', now: 2000, next: 2450, at: { entity: 'CAMPAIGN', id: 'c1' } })
    expect(numberOf({ type: 'placement_apply' }, live('30% → 21%', { placement: 'PLACEMENT_PRODUCT_PAGE' }))).toMatchObject({ unit: 'place', now: 30, next: 21, at: { lane: 'PLACEMENT_PRODUCT_PAGE' } })
  })
  it('a kind without one number, a rule that passes it over, and a refusal have none', () => expect([numberOf({ type: 'harvest_and_negate' }, live('')), numberOf(bid, live('35¢ → 42¢', { skipped: 'suppressed_flag' })), numberOf(bid, { ok: false })]).toEqual([null, null, null]))
})
describe('is it still what the page showed?', () => {
  const c = card(bid), ask = (shown: object, would: string, own = false, action: object = bid) => changedSince(shown, c, action as never, live(would), own)
  it('🔴 the same: it goes. The bid moved: the new numbers', () => {
    expect(ask({ now: 35, next: 42 }, '35¢ → 42¢')).toBeNull()
    expect(ask({ now: 35, next: 42 }, '150¢ → 180¢')).toMatchObject({ unit: 'bid', now: 150, next: 180 })
  })
  it('🔴 to the cent: one cent is another bid', () => expect([ask({ now: 35, next: 42 }, '36¢ → 43¢')?.now, ask({ now: 35, next: 42 }, '35¢ → 41¢')?.next]).toEqual([36, 41]))
  it('it stands there already: nothing would be sent, and it is what they said yes to', () => expect(ask({ now: 35, next: 42 }, '42¢ → 42¢')).toBeNull())
  it('an own number is sent as typed, but was judged against the value they saw', () => expect([ask({ now: 35, next: 55 }, '35¢ → 55¢', true), ask({ now: 35, next: 55 }, '150¢ → 55¢', true)?.now]).toEqual([null, 150]))
  it('says it in the money of the market', () => {
    expect(changedWords({ unit: 'bid', now: 150, next: 180, stamp: '' }, 'EUR', false)).toBe('The bid is €1.50 now, so this yes would send €1.80. Nothing was sent. Look again.')
    expect(changedWords({ unit: 'place', now: 30, next: 21, stamp: '' }, null, false)).toMatch(/^The place is 30% now, so this yes would send 21%/)
    expect(changedWords({ unit: 'budget', now: 9000, next: 0, stamp: '' }, 'GBP', true)).toMatch(/^The budget is £90.00 now, not what you saw/)
  })
})
describe('the stamp: what a card is about', () => {
  const item = (query: string, step = 'create') => ({ kind: 'graduation', query, externalAdGroupId: 'g', step }), look = (...qs: string[]) => card({ type: 'harvest_and_negate', itemCount: qs.length, items: qs.map((q) => item(q)) }, { entityType: 'ACCOUNT', entityId: 'all' })
  it('🔴 three searches are not forty: the card was written anew', () => {
    const seen = stampOf(look('a', 'b', 'c'), true)
    expect(changedSince({ stamp: seen }, look('c', 'a', 'b'), { type: 'harvest_and_negate' }, { ok: true, output: {} }, false)).toBeNull()
    expect(changedSince({ stamp: seen }, look('a', 'b', 'c', 'd'), { type: 'harvest_and_negate' }, { ok: true, output: {} }, false)).toMatchObject({ unit: null })
  })
  const word = (bidEur: number, ...groups: string[]) => ({ type: 'promote_to_exact', query: 'red lamp', outcomes: groups.map((adGroupId) => ({ adGroupId, matchType: 'EXACT', wouldCreate: true, bidEur })) })
  it('🔴 without a new look too: another start bid, or one place more, is another yes; less is right', () => {
    const c = card(word(0.5, 'g1', 'g2'), { entityType: 'SEARCH_TERM' }), stamp = stampOf(c, true), now = (o: object) => changedSince({ stamp }, c, c.proposedAction as never, { ok: true, output: o }, false)
    expect([now(word(0.5, 'g1', 'g2')), now(word(0.5, 'g1')), !!now(word(5, 'g1', 'g2')), !!now(word(0.5, 'g1', 'g2', 'g3'))]).toEqual([null, null, true, true])
  })
  it('🔴 for a person who may not see money it holds no amount, says so, and still knows another card', () => {
    const a = card(word(0.5, 'g1'), { entityType: 'SEARCH_TERM' }), dearer = card(word(5, 'g1'), { entityType: 'SEARCH_TERM' })
    expect([stampOf(a, false) === stampOf(dearer, false), stampOf(a, true) === stampOf(dearer, true), stampOf(a, false).slice(0, 2)]).toEqual([true, false, 'n.'])
    expect(changedSince({ stamp: stampOf(a, false) }, card(word(0.5, 'g1', 'g2'), { entityType: 'SEARCH_TERM' }), {}, { ok: true, output: {} }, false)).not.toBeNull()
  })
  it('a new look with other counts and the same content is the same card', () => expect(stampOf(card({ ...bid, wouldChange: '35¢ → 42¢', extraSpendPerDayCents: 3 }), true)).toBe(stampOf(card({ ...bid, wouldChange: '150¢ → 180¢', extraSpendPerDayCents: 9 }), true)))
  it('what is refused makes nothing', () => expect(makesOf({ items: [item('a'), item('b', 'refused')] }, true)).toHaveLength(1))
})
it('from a request only numbers and a short word; an old page says nothing', () => expect([shownIn({ now: '35', next: 42, stamp: 7 }), shownIn({}), shownIn(null)]).toEqual([{ now: null, next: 42, stamp: null }, undefined, undefined]))
