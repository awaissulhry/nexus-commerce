/** ISR v2 RE-1 — Replenishment addresses (P2 §3c, R00 "Old links"): new keys, old keys read once, defaults left out. */
import { describe, expect, it } from 'vitest'
import { parseWindowParam } from '../../_area/window/windowParam'
import {
  DEFAULT_SUGGESTION_PAGE_SIZE, SKU_WINDOW, parsePlanTab, parseRulesTab, parseSkuTab, parseSuggestionParams,
  serializeSuggestionParams,
} from './replParams'

describe('Suggestions address', () => {
  it('a bare visit is all defaults and writes back to nothing', () => {
    const p = parseSuggestionParams('')
    expect(p).toEqual({ q: '', filter: null, supply: [], channel: '', marketplace: '', sorts: [], view: '', page: 1, pageSize: DEFAULT_SUGGESTION_PAGE_SIZE })
    expect(serializeSuggestionParams(p)).toBe('')
  })

  it('reads presets, tiers, market, multi-sort, view and paging', () => {
    const p = parseSuggestionParams('filter=order_by_passed&supply=critical,out,bogus&channel=amazon&marketplace=de&sorts=urgency.desc,orderBy.asc,bad&view=v1&page=2&pageSize=100')
    expect(p).toMatchObject({ filter: 'ORDER_BY_PASSED', supply: ['OUT', 'CRITICAL'], channel: 'AMAZON', marketplace: 'DE', sorts: ['urgency.desc', 'orderBy.asc'], view: 'v1', page: 2, pageSize: 100 })
    expect(parseSuggestionParams(serializeSuggestionParams(p))).toEqual(p)
  })

  it('old keys: urgency tiers become levels of the ONE ladder, ?filter=ALL is nothing, ?search= is q', () => {
    expect(parseSuggestionParams('filter=CRITICAL')).toMatchObject({ filter: null, supply: ['OUT', 'CRITICAL'] })
    expect(parseSuggestionParams('filter=HIGH')).toMatchObject({ supply: ['LOW'] })
    expect(parseSuggestionParams('urgency=MEDIUM,LOW')).toMatchObject({ supply: ['LOW', 'OK'] })
    expect(parseSuggestionParams('urgency=LOW&supply=OUT')).toMatchObject({ supply: ['OUT'] })
    expect(parseSuggestionParams('filter=ALL')).toMatchObject({ filter: null, supply: [] })
    expect(parseSuggestionParams('search=gale')).toMatchObject({ q: 'gale' })
    expect(serializeSuggestionParams(parseSuggestionParams('filter=CRITICAL&search=gale'))).toBe('q=gale&supply=OUT%2CCRITICAL')
  })

  it('NEEDS_REORDER stays the Order now preset', () => {
    expect(parseSuggestionParams('filter=NEEDS_REORDER').filter).toBe('NEEDS_REORDER')
  })

  it('a page size off the footer list falls back', () => {
    expect(parseSuggestionParams('pageSize=7').pageSize).toBe(DEFAULT_SUGGESTION_PAGE_SIZE)
    expect(parseSuggestionParams('page=0').page).toBe(1)
  })
})

describe('the ?sku= window', () => {
  it('opens on ?sku= with a tab; ?drawer=<productId> is an old key the host looks up once', () => {
    expect(parseWindowParam(SKU_WINDOW, 'sku=GALE-JKT-BLK-M&tab=forecast')).toMatchObject({ id: 'GALE-JKT-BLK-M', tab: 'forecast', legacy: null })
    expect(parseWindowParam(SKU_WINDOW, 'drawer=cm123')).toMatchObject({ id: null, legacy: { key: 'drawer', value: 'cm123', resolve: 'lookup' } })
    expect(parseSkuTab('Channels')).toBe('channels')
    expect(parseSkuTab('supply')).toBe('supply')
    expect(parseSkuTab('nope')).toBe('overview')
  })
})

describe('Plan and Rules tabs', () => {
  it('known tabs, else the first', () => {
    expect(parsePlanTab('cash-flow')).toBe('cash-flow')
    expect(parsePlanTab(null)).toBe('what-if')
    expect(parseRulesTab('auto-po')).toBe('auto-po')
    expect(parseRulesTab('x')).toBe('automation')
    expect(parseRulesTab(null)).toBe('automation')
  })
})
