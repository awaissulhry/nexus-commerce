import { describe, expect, it } from 'vitest'
import { taxOffSays, taxSwitchSays, type AdsTaxMarket } from './ads-tax-switch.js'

const m = (market: string, state: AdsTaxMarket['state']): AdsTaxMarket => ({ market, state, taxPct: state === 'no_rate' ? null : 20 })

describe('what the switch says of itself', () => {
  it('on, and one market is not proven yet', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'works'), m('DE', 'not_proven')] })).toEqual(['On, but Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
  })
  it('on, and no market works yet: nothing changes, said for each reason', () => {
    expect(taxSwitchSays({ shop: 'AMAZON', on: true, markets: [m('IT', 'not_proven'), m('DE', 'not_proven'), m('UK', 'no_rate')] })).toEqual([
      'On, but nothing changes yet: Amazon Italy and Amazon Germany keep the number of today: not proven yet that Amazon counts ad sales there without the tax.',
      'On, but nothing changes yet: Amazon United Kingdom keeps the number of today: the tax rate is not known.',
    ])
  })
  it('off: which markets would keep it', () => {
    expect(taxSwitchSays({ shop: 'EBAY', on: false, markets: [m('IT', 'works'), m('FR', 'no_rate'), m('ES', 'no_rate'), m('DE', 'no_rate')] })).toEqual(['Switched on now, eBay France, eBay Spain and eBay Germany would keep the number of today: the tax rate is not known.'])
  })
  it('every market works: nothing to add', () => { expect(taxSwitchSays({ shop: 'EBAY', on: true, markets: [m('IT', 'works')] })).toEqual([]) })
})

describe('off again', () => {
  it('Amazon climbs in steps; eBay rates stay down, and how many', () => {
    expect(taxOffSays('AMAZON').join(' ')).toContain('Bids do not jump back.')
    expect(taxOffSays('EBAY', 3)[1]).toBe('Rates do not climb back by themselves. 3 rates went down since the switch is on, and they stay down until you take them back.')
    expect(taxOffSays('EBAY', 1)[1]).toBe('Rates do not climb back by themselves. 1 rate went down since the switch is on, and it stays down until you take it back.')
    expect(taxOffSays('EBAY')[1]).toContain('No rule has lowered one')
    expect(taxOffSays('EBAY', null)[1]).toBe('Rates do not climb back by themselves. What rules lowered stands in the change log.')
  })
})
