/** Outbound v2 — "Select all N matching" (board O02d): the count words, when the offer shows, 200-id calls. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BULK_IDS_PER_CALL, chunkIds, offerAll, selectAllWords, selectionWords, type SelectAllState } from './selectAllWords'
import { SelectAllMatching } from './SelectAllMatching'

const noun = { one: 'order', other: 'orders' }
const s = (ticked: number, onPage: number, total: number, all = false): SelectAllState => ({ ticked, onPage, total, all, noun })

describe('select all matching — words', () => {
  it('says how many are ticked on the page, then all matching', () => {
    expect(selectionWords(s(3, 50, 64))).toBe('Selected 3 of 50 on this page')
    expect(selectionWords(s(50, 50, 64, true))).toBe('All 64 matching orders are selected')
    expect(selectAllWords(64)).toBe('Select all 64 matching')
  })
  it('offers the rest only when the whole page is ticked and more match', () => {
    expect(offerAll(s(50, 50, 64))).toBe(true)
    expect(offerAll(s(3, 50, 64))).toBe(false)
    expect(offerAll(s(12, 12, 12))).toBe(false)
    expect(offerAll(s(50, 50, 64, true))).toBe(false)
    expect(offerAll(s(0, 0, 0))).toBe(false)
  })
  it('splits ids into calls of at most 200', () => {
    const ids = Array.from({ length: 450 }, (_, i) => `o${i}`)
    expect(BULK_IDS_PER_CALL).toBe(200)
    expect(chunkIds(ids).map(c => c.length)).toEqual([200, 200, 50])
    expect(chunkIds(ids).flat()).toEqual(ids)
    expect(chunkIds([])).toEqual([])
    expect(chunkIds(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']])
    expect(() => chunkIds(ids, 0)).toThrow()
  })
})

describe('SelectAllMatching — markup', () => {
  const render = (state: SelectAllState) => renderToStaticMarkup(h(SelectAllMatching, { ...state, onSelectAll: () => {} }))
  it('draws the words and the link button the board draws', () => {
    expect(render(s(50, 50, 64))).toBe('Selected 50 of 50 on this page · <button type="button" class="nds-btn link sm">Select all 64 matching</button>')
    expect(render(s(3, 50, 64))).toBe('Selected 3 of 50 on this page')
    expect(render(s(50, 50, 64, true))).toBe('All 64 matching orders are selected')
  })
})
