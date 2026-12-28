import { expect, it } from 'vitest'
import { applyRulesMoved } from './moved'

const to = (q: Record<string, string | string[]>) => { const m = applyRulesMoved(q); expect(m.to).toBe('/marketing/ads/rules-automation/control-room?tab=campaigns'); return m.asked }

it('an old link to "Apply rules" opens the same campaigns in the Control room', () => {
  expect(to({})).toEqual({})
  expect(to({ market: 'it', q: 'tent' })).toEqual({ mks: 'IT', chs: 'amazon', q: 'tent' })
  expect(to({ market: 'all' })).toEqual({})
  expect(to({ status: 'ENABLED,PAUSED,OTHER' })).toEqual({ st: 'on,paused' })
  expect(to({ portfolio: 'pf1', line: 'p1', grain: 'campaign' })).toEqual({ po: 'pf1', pr: 'p1' })
  expect(to({ campaign: 'c1' })).toEqual({ open: 'c1' })
  expect(to({ row: 'c2', drawer: 'changes' })).toEqual({ open: 'c2' })
})
it('the lines of portfolios, products and markets stay lines of them; with one of them picked its campaigns stand there', () => {
  expect(to({ grain: 'portfolio' })).toEqual({ by: 'portfolio' })
  expect(to({ grain: 'line', market: 'DE' })).toEqual({ by: 'product', mks: 'DE', chs: 'amazon' })
  expect(to({ grain: 'market' })).toEqual({ by: 'market' })
  expect(to({ grain: 'portfolio', portfolio: 'pf1' })).toEqual({ po: 'pf1' })
  expect(to({ grain: 'line', row: 'p9' })).toEqual({ by: 'product' })
})
it('its order, its page and what nobody reads any more go away', () => {
  expect(to({ sort: 'spend', dir: 'asc', page: '3', delivery: 'DELIVERING', x: '1' })).toEqual({})
})
