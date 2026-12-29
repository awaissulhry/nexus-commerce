import { describe, expect, it } from 'vitest'
import { columnsFor, keywordColumns, type KeywordRow } from './keywordCells'

const cols = (picks: Array<[string, boolean]> = []) => keywordColumns(new Map(picks))
const ids = (list: ReturnType<typeof cols>) => list.map((c) => c.colId)
const shown = (list: ReturnType<typeof cols>) => ids(list.filter((c) => !c.hide))
const col = (id: string) => cols().find((c) => c.colId === id)!
const say = (id: string, p: { value?: unknown; data?: Partial<KeywordRow> }) => (col(id).valueFormatter as (p: unknown) => string)(p)

describe('the columns of the keywords', () => {
  it('has every column of the page before, under the same name: saved views go on working', () => {
    expect([...ids(cols())].sort()).toEqual(['acos', 'auto', 'bidNow', 'brainAim', 'campaign', 'changes7d', 'clicks', 'goal', 'keyword', 'lastChange', 'match', 'maxCpc', 'orders', 'owner', 'portfolio', 'spark', 'spend', 'suggested'])
    expect(new Set(ids(cols())).size).toBe(cols().length)
  })

  it('with eBay alone no column is there that only Amazon or its helpers can fill', () => {
    expect(ids(columnsFor(cols(), true))).toEqual(['keyword', 'campaign', 'owner', 'bidNow', 'acos', 'spend', 'clicks', 'orders', 'match']); expect(columnsFor(cols(), false)).toHaveLength(cols().length)
  })

  it('starts with seven; the others wait in the choice of columns', () => {
    expect(shown(cols())).toEqual(['keyword', 'campaign', 'owner', 'auto', 'bidNow', 'suggested', 'acos'])
  })

  it('keeps what a person picked on the page before: shown stays shown, hidden stays hidden', () => {
    expect(shown(cols([['spend', false], ['match', false], ['owner', true]]))).toEqual(['keyword', 'campaign', 'auto', 'bidNow', 'suggested', 'acos', 'spend', 'match'])
  })

  it('the results in one column of before are the ACoS of now: hidden there, hidden here', () => {
    expect(shown(cols([['results', true]]))).not.toContain('acos')
  })

  it('the seven fit beside each other on a wide screen', () => {
    const width = cols().filter((c) => !c.hide).reduce((n, c) => n + (c.flex ? c.minWidth ?? 0 : c.width ?? 0), 0)
    expect(width + 43 + 52).toBeLessThanOrEqual(1312)
  })

  it('cells with links and buttons keep their own keys', () => {
    for (const id of ['owner', 'campaign', 'suggested', 'auto']) expect(typeof col(id).suppressKeyboardEvent).toBe('function')
  })

  it('says money in the currency of the row, and never a zero for what is not known', () => {
    expect(say('bidNow', { value: 15, data: { currency: 'EUR' } })).toBe('€0.15')
    expect(say('bidNow', { value: 15, data: { currency: 'GBP' } })).toBe('£0.15')
    expect(say('bidNow', { value: null, data: { currency: 'EUR' } })).toBe('')
    expect(say('spark', { data: { currency: 'GBP', spark: [10, 20] } as Partial<KeywordRow> })).toBe('£0.10 £0.20')
  })

  it('the bid of the list is the normal bid, also while it is held low', () => {
    const value = col('bidNow').valueGetter as (p: unknown) => number | null
    expect(value({ data: { bidNow: 2, bidNormal: 45, heldLow: true } })).toBe(45)
    expect(value({ data: { bidNow: 45, bidNormal: null } })).toBe(45)
  })
})
