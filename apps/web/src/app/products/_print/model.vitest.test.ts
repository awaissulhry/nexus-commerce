import { describe, expect, it } from 'vitest'
import { bodyOf, FIRST, pageOf, pagesWords, percentOf, runs, type SheetsView } from './model'
import { askFromAddress } from './printSheets'

const page = (label: string) => ({ w: 1, h: 1, lang: 'it' as const, label, marks: [] })
const view: SheetsView = { pages: [page('A'), page('A'), page('B')], products: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], lacks: [], noCode: 0, title: '', mail: { on: false, words: null } }

describe('Print sheets', () => {
  it('🔴 a price that is typed wrong stops, it is never read as another number', () => {
    expect([percentOf('40'), percentOf('37,5'), percentOf('140'), percentOf('4o'), percentOf('')]).toEqual([40, 37.5, null, null, null])
    expect(bodyOf(['a'], { ...FIRST, percent: '4o' })).toBeNull()
    expect(bodyOf(['a'], { ...FIRST, percent: '4o', who: 'PUBLIC' })).toMatchObject({ ids: ['a'], who: 'PUBLIC', until: null })
  })
  it('says which pages it shows, and finds the sheet of a product', () => {
    expect([pagesWords(view, 'LIST', 0, 2), pagesWords(view, 'LIST', 2, 2), pagesWords(view, 'SHEET', 0, 2), pagesWords(view, 'SHEET', 2, 2)]).toEqual(['Page 1 and 2 of 3', 'Page 3 of 3', 'A, 1 of 2 · page 1 and 2 of 3', 'B, 2 of 2 · page 3 of 3'])
    expect(pageOf(view, 'B')).toBe(2)
  })
  it('joins the dark modules of a code; an old address opens the window', () => {
    expect(runs('1011100')).toEqual([[0, 1], [2, 3]])
    const at = (q: string) => askFromAddress(new URLSearchParams(q))
    expect([at('print=1&ids=a,b,a'), at('print=sheet&ids=a'), at('ids=a')]).toEqual([{ ids: ['a', 'b'], start: 'LIST' }, { ids: ['a'], start: 'SHEET' }, null])
  })
})
