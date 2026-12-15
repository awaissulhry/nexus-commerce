import { describe, expect, it } from 'vitest'
import { historyEmptyWords, scopeWords, targetWords, valueWords } from './syncHistoryModel'

const time = (iso: string) => `T(${iso.slice(0, 16)})`

describe('History (ST-14, S18)', () => {
  it('reads before / after values: one-key objects, lists, routes everywhere, times, null', () => {
    expect(valueWords({ pushesPaused: true }, time)).toBe('true')
    expect(valueWords({ syncRoutes: [] }, time)).toBe('(everywhere)')
    expect(valueWords({ syncRoutes: ['AMAZON:IT', 'EBAY'] }, time)).toBe('AMAZON:IT, EBAY')
    expect(valueWords({ pinnedUntil: '2026-12-21T08:00:00.000Z' }, time)).toBe('T(2026-12-21T08:00)')
    expect(valueWords(null, time)).toBe('—')
    expect(valueWords({ mode: 'PINNED', pinnedQty: 5 }, time)).toBe('mode: PINNED · pinnedQty: 5')
    expect(valueWords('x'.repeat(100), time, 10)).toBe(`${'x'.repeat(9)}…`)
  })

  it('names a policy in words and keeps any other target as written', () => {
    expect(targetWords({ scopeType: 'POLICY', scopeName: 'ETSY:*' })).toBe('Etsy · all markets')
    expect(targetWords({ scopeType: 'POLICY', scopeName: 'EBAY:DE@acc1' })).toBe('eBay · DE · one account')
    expect(targetWords({ scopeType: 'LISTING', scopeName: 'GALE-JKT-BLK-L · eBay IT' })).toBe('GALE-JKT-BLK-L · eBay IT')
    expect(scopeWords('MEMBERSHIP')).toBe('Membership')
  })

  it('the empty words differ for filtered and nothing yet', () => {
    expect(historyEmptyWords(true).title).toBe('No change matches these filters')
    expect(historyEmptyWords(false).title).toBe('No stock sync change yet')
  })
})
