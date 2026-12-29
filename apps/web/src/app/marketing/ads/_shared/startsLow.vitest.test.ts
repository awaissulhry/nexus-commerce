import { describe, expect, it } from 'vitest'
import { lowStart, startsLow, type Place } from './startsLow'
import { readAdd } from './adsWrite'
import { addedWords } from './serverWords'
import { lineOf } from '../create/excel/look'

const at = (over: Partial<Place> = {}): Place => ({ channel: 'AMAZON', market: 'IT', currency: 'EUR', kind: 'sp_manual', low: { since: '2026-03-01T00:00:00Z', by: { kind: 'person', name: null }, floorCents: 2 }, setBy: null, ...over })

describe('what is made while a stop holds its place starts at the stop\'s low bid', () => {
  it('🔴 it is said beside the number, before the press', () => {
    expect(startsLow(at(), 45)).toBe('Starts at €0.02 while the stop holds; €0.45 comes when it ends')
    expect(startsLow(at({ low: { ...at().low!, floorCents: 9 } }), 45)).toBe('Starts at €0.09 while the stop holds; €0.45 comes when it ends')
    expect(startsLow(at({ low: { ...at().low!, floorCents: null } }), 45)).toBe('Starts at €0.02 while the stop holds; €0.45 comes when it ends')
  })
  it('never under what the shop takes: Sponsored Brands wants 15 cents', () => expect([lowStart(at({ kind: 'sb' })), lowStart(at())]).toEqual([15, 2]))
  it('nothing to say: no stop, a stop that is over, eBay, the Brain, a bid as low as that, no bid yet', () => {
    expect([startsLow(null, 45), startsLow(at({ low: null }), 45), startsLow(at({ low: { ...at().low!, goingBack: true } }), 45), startsLow(at({ channel: 'EBAY' }), 45), startsLow(at({ setBy: { kind: 'brain' } as never }), 45), startsLow(at(), 2), startsLow(at(), null)]).toEqual([null, null, null, null, null, null, null])
  })
  it('🔴 after the press the answer of the server says it, never "added" alone', () => {
    const r = readAdd(200, { ok: true, keptForAfterStop: { bidCents: 45, nowCents: 2 } }); expect(r).toMatchObject({ added: true, kept: { bidCents: 45, nowCents: 2 } }); expect(addedWords(r, { currency: 'EUR' })).toBe('Starts at €0.02 while the stop holds; €0.45 comes when it ends'); expect(addedWords(readAdd(200, { ok: true }), { currency: 'EUR' })).toBe('–')
  })
  it('🔴 a line of an Excel file', () => {
    const row = { rowIndex: 1, entity: 'Keyword', operation: 'Create', label: 'new one', status: 'CREATE', diffs: [{ field: 'Bid', current: '', next: '0.45' }] }
    expect(lineOf({ ...row, keptForAfterStop: { bidCents: 45, nowCents: 2 } }, new Set(), 'EUR').says).toBe('New. Starts at €0.02 while the stop holds; €0.45 comes when it ends'); expect(lineOf(row, new Set(), 'EUR').says).toBe('New. It goes to Amazon at once')
  })
})
