import { describe, expect, it } from 'vitest'
import { taxLookHead, taxOffSays, taxSwitchSays, type AdsTaxMarket } from './ads-tax-switch.js'

const m = (market: string, state: AdsTaxMarket['state']): AdsTaxMarket => ({ market, state, taxPct: state === 'no_rate' ? null : 20 })

describe('what the switch says of itself', () => {
  it('on, and one market is not proven yet', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'works'), m('DE', 'not_proven')] })).toEqual(['On, but Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
  })
  it('on, and no market works yet: nothing changes, said for each reason', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'not_proven'), m('DE', 'not_proven'), m('UK', 'no_rate')] })).toEqual([
      'On, but nothing changes yet: Amazon Italy and Amazon Germany keep the number of today: not proven yet that Amazon counts ad sales there without the tax.',
      'On, but nothing changes yet: Amazon United Kingdom keeps the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.',
    ])
  })
  it('off: which markets would keep it', () => {
    expect(taxSwitchSays({ shop: 'EBAY', on: false, markets: [m('IT', 'works'), m('FR', 'no_rate'), m('ES', 'no_rate'), m('DE', 'no_rate')] })).toEqual(['If you switch it on, eBay France, eBay Spain and eBay Germany keep the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.'])
  })
  it('off, and no market works yet: nothing changes, and no word that sounds like it is on', () => {
    const says = taxSwitchSays({ shop: 'AMAZON', on: false, markets: [m('IT', 'not_proven'), m('DE', 'not_proven')] })
    expect(says).toEqual(['If you switch it on, nothing changes yet: Amazon Italy and Amazon Germany keep the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
    expect(says.join(' ')).not.toMatch(/^(On|Switched on)\b/)
  })
  it('every market works: nothing to add', () => { expect(taxSwitchSays({ shop: 'EBAY', on: true, markets: [m('IT', 'works')] })).toEqual([]) })
})

describe('off again', () => {
  it('Amazon climbs in steps; eBay rates stay down, and how many', () => {
    expect(taxOffSays('AMAZON').join(' ')).toContain('Bids do not jump back.'); expect(taxOffSays('AMAZON').at(-1)).toBe('A goal or a playbook that was started while this was on keeps its lower target. Change it on its own page.')
    expect(taxOffSays('EBAY', 3).slice(1)).toEqual(['Rates do not climb back by themselves.', '3 rates went down while this was on. They stay down until you take them back.'])
    expect(taxOffSays('EBAY', 1)[2]).toBe('1 rate went down while this was on. It stays down until you take it back.')
    expect(taxOffSays('EBAY')[2]).toBe('No rule has lowered a rate while this was on.')
    expect(taxOffSays('EBAY', null)[2]).toBe('What rules lowered stands in the change log.')
  })
  it('a rule on Auto that sets rates by the limit raises them at once: then nobody reads that they stay down', () => {
    const says = taxOffSays('EBAY', 3, 1)
    expect(says).toEqual(['The limits are the ones of today again at once.', '1 rule on Auto sets rates by the limit: it can raise a rate again, up to the limit, in one step.', '3 rates went down while this was on. What no rule raises stays down until you take it back.'])
    expect(says.join(' ')).not.toContain('by themselves')
  })
})

describe('the first line of the window', () => {
  const counts = { down: 0, up: 0, toZero: 0, waits: 0 }, line = { id: 'a', name: 'Lamp', code: 'L', market: 'IT', limitTax: { withTax: 52, withoutTax: 41.6, held: null } }
  it('off: ads may cost more again, how many, and the highest', () => {
    expect(taxLookHead({ shop: 'AMAZON', to: 'off', counts: { ...counts, up: 3 }, most: [line] })).toBe('Ads may cost more again: 3 numbers go up, highest rise: Lamp, 42% → 52%.')
    expect(taxLookHead({ shop: 'AMAZON', to: 'off', counts: { ...counts, up: 1 }, most: [] })).toBe('Ads may cost more again: 1 number goes up.')
    expect(taxLookHead({ shop: 'EBAY', to: 'off', counts, most: [] })).toBe('No number goes up now.')
    expect(taxLookHead({ shop: 'EBAY', to: 'off', counts, most: [], unread: true })).toBe('Ads may cost more again. Nexus could not read how many numbers go up.')
  })
  it('on: how many go down; without the right to margins the line has no number of a product', () => {
    expect(taxLookHead({ shop: 'EBAY', to: 'on', counts: { ...counts, down: 2 }, most: [line] })).toBe('Ads may cost less: 2 listings get a lower number, biggest fall: Lamp, 52% → 42%.')
    expect(taxLookHead({ shop: 'AMAZON', to: 'on', counts: { ...counts, down: 1 }, most: [{ ...line, limitTax: undefined }] })).toBe('Ads may cost less: 1 product gets a lower number.')
    expect(taxLookHead({ shop: 'AMAZON', to: 'on', counts, most: [] })).toBe('No number goes down now.')
  })
})
