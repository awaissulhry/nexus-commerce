import { describe, expect, it } from 'vitest'
import { viewFromAddress, withView } from '../../campaigns/_manager/view'
import { searchView, SEARCHES } from './searchesOfEbay'

describe('the searches of eBay on Keyword harvest and Negative targeting', () => {
  it('harvest: the ones that sold, most orders first; negative: the ones that only cost, dearest first', () => {
    expect(withView('', searchView('sold_no_keyword'))).toBe('level=searches&job=sold_no_keyword&sort=orders'); expect(withView('', searchView('clicks_no_sale'))).toBe('level=searches&job=clicks_no_sale')
  })
  it('the Ad Manager reads the same list from an address', () => { for (const job of ['sold_no_keyword', 'clicks_no_sale'] as const) expect(viewFromAddress(new URLSearchParams(withView('', searchView(job))))).toEqual(searchView(job)) })
  it('a press goes to eBay at once, and both pages say so', () => { for (const w of Object.values(SEARCHES)) expect(w.says).toContain('goes to eBay at once') })
})
