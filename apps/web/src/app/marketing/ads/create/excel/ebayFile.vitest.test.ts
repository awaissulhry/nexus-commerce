import { describe, expect, it } from 'vitest'
import { budgetWords, csvLines, ebayWhat, goesNow, HEAD, pasted, readLook, resultsOf, toSend, type EbayDiff } from './ebayFile'

const d = (row: number, p: Partial<EbayDiff>): EbayDiff => ({ row, kind: 'AD_RATE', target: '901', from: '7%', to: '6.5%', note: null, error: null, campaign: 'Alfa', name: 'Test jacket', currency: 'EUR', was: 7, will: 6.5, earnsPct: 30, ...p })
const NONE = new Set<number>()

describe('what a file of eBay asks for', () => {
  it('a line that comes back as it was asks for nothing', () => {
    const r = readLook({ diff: [d(2, { was: 7, will: 7 }), d(3, {}), d(4, { kind: 'CAMPAIGN_BUDGET', from: '€6/day', to: '€6.00/day', was: 6, will: 6 }), d(5, { kind: 'CAMPAIGN_ACTION', from: 'RUNNING', to: 'RESUME' })], parseErrors: [{ row: 6, error: 'CAMPAIGN row needs action=pause|resume|end or daily_budget_eur' }, { row: 7, error: 'AD row needs ad_rate_pct (or action=remove)' }] })
    expect(r.same).toBe(5); expect(r.lines).toMatchObject([{ row: 3, name: 'Test jacket', goes: 'goes', change: { words: 'Rate', now: '7.0%', next: '6.5%' } }])
  })
  it('over what a sale earns it stays, until the person says yes for that line', () => {
    const [l] = readLook({ diff: [d(44, { will: 55, earnsPct: 52, earnsPctTax: { withTax: 52, withoutTax: 42, held: 'off' } })], parseErrors: [] }).lines
    expect(l).toMatchObject({ goes: 'limit', says: 'A sale leaves 52% for ads. Without the tax: 42%', change: { big: true } }); expect(goesNow(l!, NONE)).toBe(false); expect(goesNow(l!, new Set([44]))).toBe(true)
    expect(readLook({ diff: [d(1, { earnsPct: null })], parseErrors: [] }).lines[0]!.says).toBe('Nexus does not know what it earns')
    // On its way down the server lets it through: it goes, and says that it is still over.
    expect(readLook({ diff: [d(1, { was: 60, will: 55, earnsPct: 52 })], parseErrors: [] }).lines[0]).toMatchObject({ goes: 'goes', says: expect.stringContaining('Lower than now, and still over: a sale leaves 52% for ads') })
  })
  it('money of its market, an end is for ever, a mistake says what to repair', () => {
    const { lines } = readLook({ diff: [d(2, { kind: 'KEYWORD_BID', currency: 'GBP', was: 0.39, will: 0.44, name: 'boots' }), d(3, { kind: 'CAMPAIGN_ACTION', from: 'RUNNING', to: 'END', name: 'Alfa' }), d(4, { error: 'unknown campaign_id', name: null, campaign: null })], parseErrors: [{ row: 5, error: 'unknown entity "WAT" (AD | KEYWORD | CAMPAIGN)' }] })
    expect(lines).toMatchObject([{ change: { words: 'Bid', now: '£0.39', next: '£0.44' } }, { end: true, change: { now: 'On', next: 'Ended' } }, { goes: 'bad', says: 'Nexus does not know this campaign' }, { goes: 'bad', name: 'Line 5', says: 'The first column is AD, KEYWORD or CAMPAIGN' }])
  })
})
describe('what is sent', () => {
  const csv = `\uFEFF${HEAD}\r\n\r\nAD,a\r\nAD,b\r\nAD,c\r\n`, { lines } = readLook({ diff: [d(2, {}), d(3, { was: 7, will: 7 }), d(4, { will: 55 })], parseErrors: [] })
  it('only the lines that go, with their yes on the new numbers', () => {
    expect(csvLines(csv)).toEqual([HEAD, 'AD,a', 'AD,b', 'AD,c'])
    expect(toSend(csv, lines, NONE)).toEqual({ csv: `${HEAD}\nAD,a`, anyway: [], rows: [2] }); expect(toSend(csv, lines, new Set([4]))).toEqual({ csv: `${HEAD}\nAD,a\nAD,c`, anyway: [3], rows: [2, 4] })
  })
  it('the answer stands beside the line of the file; a try is no arrival', () => {
    const r = resultsOf([2, 4], [{ row: 2, ok: true, mode: 'sandbox', detail: '' }, { row: 3, ok: false, mode: 'live', detail: 'unknown campaign_id' }])
    expect(r.get(2)).toMatchObject({ ok: true, try: true }); expect(r.get(4)).toMatchObject({ ok: false, says: 'Nexus does not know this campaign' })
  })
  it('pasted cells of Excel, with or without the head', () => {
    expect(pasted('AD\t123\tA, b')).toBe(`${HEAD}\nAD,123,"A, b"`); expect(pasted('entity,campaign_id\nAD,1')).toBe('entity,campaign_id\nAD,1')
  })
  it('the sums', () => {
    const all = readLook({ diff: [d(2, {}), d(3, {}), d(4, { kind: 'CAMPAIGN_BUDGET', was: 6, will: 8 }), d(5, { kind: 'KEYWORD_STATUS', from: 'ACTIVE', to: 'PAUSED' })], parseErrors: [] }).lines
    expect(budgetWords(all)).toEqual(['All budgets together: €2.00 more a day.']); expect(ebayWhat(all)).toEqual({ value: '2 rates', hint: '1 budget, 1 pause' })
  })
})
