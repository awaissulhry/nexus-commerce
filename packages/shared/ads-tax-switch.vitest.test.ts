import { describe, expect, it } from 'vitest'
import { taxLookHead, taxOffSays, taxSaysNow, taxSwitchSays, type AdsTaxMarket } from './ads-tax-switch.js'

const m = (market: string, state: AdsTaxMarket['state']): AdsTaxMarket => ({ market, state, taxPct: state === 'no_rate' ? null : 20 })

describe('what the switch says of itself', () => {
  it('on, and one market is not proven yet', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'works'), m('DE', 'not_proven')] })).toEqual(['On, but Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
  })
  it('on, and no market works yet: nothing changes, said for each reason', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'not_proven'), m('DE', 'not_proven'), m('UK', 'no_rate')] })).toEqual([
      'On, but no bid and no limit changes yet: Amazon Italy and Amazon Germany keep the number of today: not proven yet that Amazon counts ad sales there without the tax.',
      'On, but no bid and no limit changes yet: Amazon United Kingdom keeps the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.',
      'The profit on the pages is without the tax already, where the tax rate is known.',
    ])
  })
  it('off: which markets would keep it', () => {
    expect(taxSwitchSays({ shop: 'EBAY', on: false, markets: [m('IT', 'works'), m('FR', 'no_rate'), m('ES', 'no_rate'), m('DE', 'no_rate')] })).toEqual(['If you switch it on, eBay France, eBay Spain and eBay Germany keep the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.'])
  })
  it('off, and no market works yet: nothing changes, and no word that sounds like it is on', () => {
    const says = taxSwitchSays({ shop: 'AMAZON', on: false, markets: [m('IT', 'not_proven'), m('DE', 'not_proven')] })
    expect(says).toEqual(['If you switch it on, no bid and no limit changes yet: Amazon Italy and Amazon Germany keep the number of today: not proven yet that Amazon counts ad sales there without the tax.', 'But then the profit on the pages goes down at once, by the tax in the prices.'])
    expect(says.join(' ')).not.toMatch(/^(On|Switched on)\b/)
  })
  it('🔴 off on Amazon: the profit on the pages goes down with the press, also where the limits move or no market is ready; never where no tax rate is known, never on eBay', () => {
    const DOWN = 'If you switch it on, the profit on the pages goes down at once, by the tax in the prices.', none = (id: string): AdsTaxMarket => ({ ...m(id, 'no_rate'), taxPct: null })
    expect(taxSwitchSays({ shop: 'AMAZON', on: false, markets: [m('IT', 'works')] })).toEqual([DOWN])
    expect(taxSwitchSays({ shop: 'AMAZON', on: false, markets: [m('IT', 'works'), m('DE', 'not_proven')] })).toEqual(['If you switch it on, Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.', DOWN])
    expect(taxSwitchSays({ shop: 'AMAZON', on: false, markets: [none('UK')] })).toEqual(['If you switch it on, nothing changes yet: Amazon United Kingdom keeps the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.'])
    // A rate of 0: the till adds the tax, so none of it is in the price. A market without a known rate keeps it in its profit.
    expect(taxSwitchSays({ shop: 'AMAZON', on: false, markets: [{ ...m('US', 'not_proven'), taxPct: 0 }] })).toEqual([expect.stringMatching(/^If you switch it on, nothing changes yet: /)])
    expect(taxSwitchSays({ shop: 'AMAZON', on: false, markets: [m('IT', 'not_proven'), none('UK')] }).at(-1)).toBe('But then the profit on the pages goes down at once, by the tax in the prices, where the tax rate is known.')
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'not_proven')] }).at(-1)).toBe('The profit on the pages is without the tax already.')
    expect(taxSwitchSays({ shop: 'EBAY', on: false, markets: [none('FR')] })).toEqual(['If you switch it on, nothing changes yet: eBay France keeps the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.'])
    expect(taxSwitchSays({ shop: 'EBAY', on: false, markets: [m('IT', 'works')] })).toEqual([])
  })
  it('every market works: nothing to add', () => { expect(taxSwitchSays({ shop: 'EBAY', on: true, markets: [m('IT', 'works')] })).toEqual([]) })
})

describe('off again', () => {
  it('Amazon climbs in steps; eBay rates stay down, and how many', () => {
    expect(taxOffSays('AMAZON').join(' ')).toContain('Bids do not jump back.'); expect(taxOffSays('AMAZON').at(-1)).toBe('A goal or a playbook that was started while this was on keeps its lower target. Change it on its own page.')
    expect(taxOffSays('AMAZON')).toContain('The profit on the pages goes up again at once, by the tax in the prices.'); expect([...taxOffSays('EBAY', 3), ...taxOffSays('EBAY', null), ...taxOffSays('AMAZON', 0, 0, false)].join(' ')).not.toContain('profit')
    expect(taxOffSays('EBAY', 3).slice(1)).toEqual(['Rates do not climb back by themselves.', '3 rates went down while this was on. They stay down until you take them back.'])
    expect(taxOffSays('EBAY', 1)[2]).toBe('1 rate went down while this was on. It stays down until you take it back.')
    expect(taxOffSays('EBAY')[2]).toBe('No rule has lowered a rate while this was on.')
    expect(taxOffSays('EBAY', null)[2]).toBe('What rules lowered stands in the change log.')
  })
  it('no market was ready: no bid went down, so nobody reads that bids climb back', () => {
    const says = taxOffSays('AMAZON'), none = taxSaysNow(says, [m('IT', 'not_proven'), m('DE', 'waits')])
    expect(none).toEqual(says.slice(0, 2)); expect(none.join(' ')).not.toMatch(/climb|lower target/)
    expect(taxSaysNow(says, [m('IT', 'not_proven'), m('DE', 'works')])).toEqual(says)
    // The markets could not be read: nobody knows, so every word stays.
    expect(taxSaysNow(says, [])).toEqual(says); expect(taxSaysNow(taxOffSays('EBAY', 3), [m('FR', 'no_rate')])).toEqual(taxOffSays('EBAY', 3))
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
    expect(taxLookHead({ shop: 'EBAY', to: 'off', counts, most: [] })).toBe('No limit goes up now.')
    expect(taxLookHead({ shop: 'EBAY', to: 'off', counts, most: [], unread: true })).toBe('Ads may cost more again. Nexus could not read how many numbers go up.')
  })
  it('on: how many go down; without the right to margins the line has no number of a product', () => {
    expect(taxLookHead({ shop: 'EBAY', to: 'on', counts: { ...counts, down: 2 }, most: [line] })).toBe('Ads may cost less: 2 listings get a lower number, biggest fall: Lamp, 52% → 42%.')
    expect(taxLookHead({ shop: 'AMAZON', to: 'on', counts: { ...counts, down: 1 }, most: [{ ...line, limitTax: undefined }] })).toBe('Ads may cost less: 1 product gets a lower number.')
    expect(taxLookHead({ shop: 'AMAZON', to: 'on', counts, most: [] })).toBe('No limit goes down now.')
  })
})
