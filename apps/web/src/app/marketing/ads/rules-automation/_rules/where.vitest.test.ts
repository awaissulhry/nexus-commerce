import { describe, expect, it } from 'vitest'
import type { StoredRule } from './ruleSettings'
import { campaignsIn, coverOf, pickedIn, sameWhere, scopeOf, whereChanges, whereOf, whereOpen, type WhereDraft } from './where'

const O = {
  campaigns: [{ id: 'a', name: 'A', marketplace: 'IT', portfolioId: 'p1' }, { id: 'b', name: 'B', marketplace: 'IT', portfolioId: null }, { id: 'c', name: 'C', marketplace: 'DE', portfolioId: 'p2' }, { id: 'x', name: 'X', marketplace: 'IT', portfolioId: 'p1', status: 'ARCHIVED' }],
  portfolios: [{ externalPortfolioId: 'p1', name: 'Jackets' }, { externalPortfolioId: 'p2', name: 'Gloves' }],
  productLines: [{ id: 'l1', sku: 'L1', name: 'Rain jacket', campaigns: ['a'], children: [{ id: 's1', sku: 'S1', name: 'Black, M', campaigns: ['b'] }] }],
}
const rule = (over: Partial<StoredRule> = {}): StoredRule => ({ id: 'r', name: 'R', ...over })
const all: WhereDraft = { market: '', camps: 'all', port: '', camp: '', prod: 'all', line: '', size: '' }

describe('where a rule may act', () => {
  it('reads what is stored: a line, a variation, the campaigns of the maker', () => {
    expect(whereOf(rule({ scopeMarketplace: 'IT', scopePortfolioId: 'p1', scopeProductId: 's1' }), O)).toEqual({ market: 'IT', camps: 'port', port: 'p1', camp: '', prod: 'size', line: 'l1', size: 's1' })
    expect(whereOf(rule({ scopeProductId: 'l1' }), O)).toMatchObject({ prod: 'line', line: 'l1' })
    expect(pickedIn(rule({ actions: [{ type: 'bid', campaigns: [{ id: 'a' }, 'b', { id: 'a' }] }] }))).toEqual(['a', 'b'])
  })
  it('counts all of them at once, never an archived campaign', () => {
    expect(coverOf(all, [], O)).toEqual({ hit: 3, of: 3 })
    expect(coverOf({ ...all, market: 'IT' }, [], O).hit).toBe(2)
    expect(coverOf({ ...all, camps: 'port', port: 'p1' }, [], O).hit).toBe(1)
    expect(coverOf({ ...all, prod: 'line', line: 'l1' }, [], O).hit).toBe(2)
    expect(coverOf({ ...all, prod: 'size', line: 'l1', size: 's1' }, ['a'], O).hit).toBe(0)
    expect(coverOf(all, ['c'], O).hit).toBe(1)
    expect(campaignsIn(O, 'DE').map((c) => c.id)).toEqual(['c'])
  })
  it('sends only the parts that count, and says what changes', () => {
    const next: WhereDraft = { ...all, market: 'DE', camps: 'port', port: 'p2', camp: 'a' }
    expect(scopeOf(next)).toEqual({ scopeMarketplace: 'DE', scopePortfolioId: 'p2', scopeCampaignId: null, scopeProductId: null })
    expect(whereChanges('r', 'R', all, next, O, (m) => m).map((c) => [c.what, c.now, c.next])).toEqual([['Market', 'All markets', 'DE'], ['Campaigns', 'All', 'Gloves']])
    expect([sameWhere(all, { ...all, port: 'p1' }), whereOpen({ ...all, camps: 'camp' }), whereOpen(all)]).toEqual([true, true, false])
  })
})
