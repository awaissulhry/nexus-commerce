/** The sentences and the names of an answer to a save, for a person who may not see the money of the ads. Every address: routes/ads-money-rights-saves.vitest.test.ts. */
import { describe, expect, it } from 'vitest'
import { ebayLimitStoppedWords, ebayMarketStoppedWords, ebayStoppedWords } from '@nexus/shared/ads-ebay-stop'
import { NO_WORDS, safelyFor, savedFor, sentenceFor } from './saves-for-reader.js'

const NONE = { spend: false, left: false }, EBAY = { ...NONE, rates: true }, SPEND = { spend: true, left: false }
describe('a sentence', () => {
  it.each([
    ['a bid of 142¢ is above your CPC ceiling of 70¢', 'a bid of … is above your CPC ceiling of …'],
    ['Changed since: now €25.00 (the screen showed €20.00). Nothing was written.', 'Changed since: now … (the screen showed …). Nothing was written.'],
    // The sign stands only behind the last one, or nowhere.
    ['a 157 % change (35 → 90¢) is more than the largest bid change', 'a 157 % change (… → …) is more than the largest bid change'],
    ['a 95 % change of the budget (20.00 → 1.00) is a big step', 'a 95 % change of the budget (… → …) is a big step'],
    ['the bid goes above the highest bid (142): a person decides', 'the bid goes above the highest bid (…): a person decides'],
    ['budget 30 ≠ blueprint 24.50', 'budget … ≠ blueprint …'],
    ['CAP_EXCEEDED (today=4000c + projected=500c)', 'CAP_EXCEEDED (today=… + projected=…)'],
    ['rate restored to 12%', 'rate restored to …'],
    ['ACOS 45% is over the target of 30%', 'ACOS … is over the target of …'], ['Optimised 1 keyword bids → 30% target ACoS', 'Optimised 1 keyword bids → … target ACoS'], ['ROAS 2.4x in 14 days', 'ROAS … in 14 days'],
    // A number of ours beside the one of Amazon.
    ["€7.13 is wrong: minBudgetCents must be ≥ 100 cents (Amazon's own floor is €1)", "… is wrong: minBudgetCents must be ≥ … (Amazon's own floor is €1)"], ['the bid must be at most 70, your ceiling', 'the bid must be at most …, your ceiling'],
  ])('%s', (text, told) => expect(sentenceFor(text, NONE)).toBe(told))
  it.each([
    '3 bids go back now, of 12 keywords', '542f8956-6d47-473c-9a51-3f2f6d8f1a0c', '1234567c-6d47-4c7e-9a51-12345678901c is in the queue', '0 of 1 campaign live on Amazon; 1 not made', 'the limit of 20 changes is reached', 'A budget for 3 campaigns', 'the bid was refused with HTTP 409', '[ADS-LIVE] POST /sp/campaigns → 500: upstream timeout',
    'It was changed on 2026-12-28 at 10:56', 'Not put back: the largest change of one step is 10 %', 'Name must have at most 200 letters',
    // What everybody may know: the bounds of a field and of Amazon; and a name.
    'maxBidCents must be <= 100000', "minBudgetCents must be ≥ 100 cents (Amazon's own floor is €1) or null", 'It is below Amazon\'s minimum of €1.00 in IT', 'Amazon’s smallest budget a day is 1', '“Budget 2027” was saved',
  ])('stays: %s', (text) => expect(sentenceFor(text, NONE)).toBe(text))
  it('on eBay a percent is the rate of an ad, and that is what it costs', () => { expect(sentenceFor('It is back in “Old home” at 3%', EBAY)).toBe('It is back in “Old home” at …'); expect(sentenceFor('It is back in “Old home” at 3%', NONE)).toContain('3%') })
  it('a text that is no sentence costs the server no time', () => { const from = performance.now(); expect(sentenceFor('1.'.repeat(500_000), NONE)).toBe('…'); expect(performance.now() - from).toBeLessThan(500) })
  it('what a sale leaves has a right of its own', () => { expect(sentenceFor('rate 9% exceeds break-even 4.5%', SPEND)).toBe('rate 9% exceeds break-even …'); expect(sentenceFor('a bid of 142¢ leaves €3.20', SPEND)).toBe('a bid of 142¢ leaves …'); expect(sentenceFor('A name must be 20 letters', SPEND)).toBe('A name must be 20 letters') })
})
describe('an answer', () => {
  it('a number under a name of money goes, also as a text, in a list, or beside the name of its field; a count stays', () => expect(savedFor({ ok: true, bids: 3, budgets: 2, missingCost: 4, noCost: 1, outOfBudget: 2, withMinBid: 5, withoutVatCents: 7, bidCents: 35, dailyBudget: '12.50', exampleBidCents: [35, 40], budget: { from: 10, to: 12, campaigns: 3 }, line: { field: 'dailyBudget', to: '12.5', by: 'x' }, priceCents: 1_999, spend: 'high', at: new Date(0) }, NONE))
    .toEqual({ ok: true, bids: 3, budgets: 2, missingCost: 4, noCost: 1, outOfBudget: 2, withMinBid: 5, exampleBidCents: [], budget: { campaigns: 3 }, line: { field: 'dailyBudget', by: 'x' }, priceCents: 1_999, spend: 'high', at: new Date(0) }))
  it('a name that a person gave comes back as it is: a page sends it on', () => { const x = { name: 'Lamp €20', keywordText: 'lamp 20€', rows: [{ query: 'lamp under 20 €', label: 'Budget 20 €' }] }; expect(savedFor(x, NONE)).toEqual(x) })
  it('a rule is the rule: whoever may read it reads its limits, on both shops', () => { const x = { rule: { name: 'Feed', conditions: [{ metric: 'Spend', value: 12 }], actions: [{ type: 'bid', bidFloor: '0.20' }] }, ebay: { trigger: { all: [{ threshold: 20 }] }, action: { minRatePct: 2 } }, sentence: 'If spend ≥ €10 → bid €0.50' }; expect(savedFor(x, NONE)).toEqual(x) })
  it('what an engine did is no rule, though it is called "actions"', () => expect(savedFor({ actions: [{ kind: 'bid', beforeCents: 35, note: 'from 35¢ to 40¢' }] }, NONE)).toEqual({ actions: [{ kind: 'bid', note: 'from … to …' }] }))
  it('what moved since is read again: no value, and no text in its place', () => { expect(savedFor({ results: [{ id: 'a', changed: { now: '8%', next: '7%', stamp: 's' } }] }, EBAY)).toEqual({ results: [{ id: 'a', changed: { now: null, next: null, stamp: 's' } }] }); expect(savedFor({ changed: { unit: 'bid', now: 35, next: 40, stamp: 's' } }, NONE)).toEqual({ changed: { unit: 'bid', stamp: 's' } }); const place = { changed: { unit: 'place', now: 30, next: 50, stamp: 's' } }; expect(savedFor(place, NONE)).toEqual(place) })
  it('on eBay the fees of the ads are what they cost, not what a sale leaves', () => expect(savedFor({ adFeesCents: 5, feesCents: 6, breakEvenPct: 7 }, { ...SPEND, rates: true })).toEqual({ adFeesCents: 5, feesCents: 6 }))
  it('a limit without an amount keeps its reason; one with an amount says which limit it is', () => expect(savedFor({ error: 'This goes past your CPC ceiling: a bid of 40¢ is above 5¢', needsConfirmation: { limits: [{ limit: 'cpc_ceiling', reason: 'a bid of 40¢ is above your CPC ceiling of 5¢' }, { limit: 'cpc_ceiling', reason: 'a bid of 50¢ is above your CPC ceiling of 5¢' }] }, refusal: { limits: [{ limit: 'value_cap', reason: 'a limit nobody set' }] } }, NONE))
    .toEqual({ error: 'This goes past your CPC ceiling. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'cpc_ceiling', reason: 'It is past your CPC ceiling' }] }, refusal: { limits: [{ limit: 'value_cap', reason: 'a limit nobody set' }] } }))
  it('which product is protected is no money: it is said whole, alone and beside a limit that is hidden', () => {
    const why = '"B0MADEUP01" is the ASIN of BID-35.50, which your ads strategy protects in IT (your list); a negative stops your ads showing on its page', product = { ok: false, error: `This goes past a product your ads strategy protects: ${why}. It is your own limit, so you can send it anyway.`, needsConfirmation: { limits: [{ limit: 'product_protected', reason: why }] } }
    expect(savedFor(product, NONE)).toEqual(product)
    expect(savedFor({ error: `This goes past two: ${why}; a bid of 150¢ is above your CPC ceiling of 100¢`, needsConfirmation: { limits: [...product.needsConfirmation.limits, { limit: 'cpc_ceiling', reason: 'a bid of 150¢ is above your CPC ceiling of 100¢' }] } }, NONE))
      .toEqual({ error: 'This goes past a product your ads strategy protects and your CPC ceiling. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'product_protected', reason: why }, { limit: 'cpc_ceiling', reason: 'It is past your CPC ceiling' }] } })
  })
  it('who sees the money of the ads loses only what a sale leaves; who sees both gets the same object', () => { const x = { bidCents: 35, breakEvenPct: 7, note: 'rate 9% exceeds break-even 7%' }; expect(savedFor(x, SPEND)).toEqual({ bidCents: 35, note: 'rate 9% exceeds break-even …' }); expect(savedFor(x, { spend: true, left: true })).toBe(x) })
})
describe('a fault in the guard', () => {
  const broken = (() => { throw new Error('made up') }) as typeof savedFor
  it('🔴 the answer keeps its form, its yes and no and its ids, and has no number; it never throws', () => {
    const said = { ok: true, status: 'sent', pressId: '7a1f5f0e-6d3a', stopUntil: '2026-12-28T10:00:20.000Z', applied: 3, results: [{ id: 'c1', ok: false, error: 'budget €12.50 exceeds €10.00', httpStatus: 409, limits: [{ limit: 'entity_bounds' }] }], note: '2026-12-28: €5', log: 'bid=35', cap: '4000c', paid: 'EUR12.50' }; let told = 0
    expect(safelyFor(said, NONE, true, broken, () => { told++; throw new Error('the log, too') })).toEqual({ ok: true, status: 'sent', pressId: '7a1f5f0e-6d3a', stopUntil: '2026-12-28T10:00:20.000Z', results: [{ id: 'c1', ok: false, error: 'budget €… exceeds €…', httpStatus: 409, limits: [{ limit: 'entity_bounds' }] }], note: '…-…-…: €…', log: 'bid=…', cap: '…c', paid: 'EUR…' }); expect(told).toBe(1)
  })
  it('🔴 an answer that nobody can write down says only if it was done', () => { const round: Record<string, unknown> = { bidCents: 35 }; round.self = round; expect(safelyFor(round, NONE, true)).toEqual({ ok: true, note: NO_WORDS.yes }); expect(safelyFor(round, NONE, false)).toEqual({ ok: false, error: NO_WORDS.no }) })
})

describe('a stopped eBay is told whole: why, in which market, and where it starts again', () => {
  const told = (error: string) => ({ error, code: 'ebay_stopped', source: 'nexus', kind: 'STOPPED', terminal: true })
  it.each(['spend ceiling breached for EBAY_DE', 'spend ceiling breached for EBAY_IT (€1,012.40 ≥ €1,000.00)', 'Stopped with Stop all', 'eBay stopped in the Control room', 'operator halt', null])('%s', (why) => expect(savedFor(told(ebayStoppedWords(why)), EBAY)).toEqual(told(ebayStoppedWords(why))))
  it('one market that its month limit holds: which, and that it starts again by itself', () => { for (const words of [ebayLimitStoppedWords('EBAY_IT'), ebayLimitStoppedWords('EBAY_GB', true)]) expect(savedFor(told(words), EBAY)).toEqual(told(words)) })
  it('the switch of one market, and a reason that a person typed: only its amounts go', () => {
    expect(savedFor(told(ebayMarketStoppedWords('EBAY_DE')), EBAY)).toEqual(told(ebayMarketStoppedWords('EBAY_DE')))
    expect(savedFor(told(ebayStoppedWords('More than €40.00 a day since 3 days')), EBAY)).toEqual(told(ebayStoppedWords('More than … a day since 3 days')))
  })
})
