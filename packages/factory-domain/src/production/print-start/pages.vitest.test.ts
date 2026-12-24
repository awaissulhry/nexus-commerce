import { describe, expect, it } from 'vitest'
import { allPages, filledPages, pageFileName, pagesSaid, pagesThatName, type PageOf } from './pages'

const line = (id: string, page: PageOf | null = null, own = false) => ({ id, page, own })
const at = (page: number, fileId = 'a'): PageOf => ({ fileId, page })
const filled = (...args: Parameters<typeof filledPages>) => Object.fromEntries(filledPages(...args))

describe('which page is which product', () => {
  it('only the one page of what may be filled in for a product is filled in', () => {
    const suit = { fileId: 'a', pages: 1, fillFor: ['suit'] }
    expect(filled([suit], [line('suit')])).toEqual({ suit: at(1) })
    expect(filled([{ ...suit, pages: 2 }], [line('suit')])).toEqual({})
    expect(filled([suit, { ...suit, fileId: 'b' }], [line('suit')])).toEqual({})
    // Two drawings, each for its own product.
    expect(filled([suit, { fileId: 'b', pages: 1, fillFor: ['jacket'] }], [line('suit'), line('jacket')])).toEqual({ suit: at(1), jacket: at(1, 'b') })
    // It has a design of its own, or a person said that it has no page.
    expect(filled([suit], [line('suit', null, true)])).toEqual({})
    expect(filled([suit], [{ ...line('suit'), none: true }])).toEqual({})
  })
  it('nothing by itself from any other drawing, also with as many pages as products: they can lie in another order, or be older', () => {
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit')])).toEqual({})
    expect(filled([{ fileId: 'a', pages: 2 }], [line('suit'), line('jacket')])).toEqual({})
    expect(filled([{ fileId: 'a', pages: 1, fillFor: ['suit'] }], [line('jacket')])).toEqual({})
    // What a person chose of it stays.
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit'), line('jacket', at(1))])).toEqual({ jacket: at(1) })
    expect(allPages([{ fileId: 'a', pages: 2 }, { fileId: 'b', pages: 1 }])).toEqual([at(1), at(2), at(1, 'b')])
  })
  it('what was said before stays, and a page that is not there any more is asked again', () => {
    expect(filled([{ fileId: 'a', pages: 2 }], [line('suit', at(2)), line('jacket', at(1))])).toEqual({ suit: at(2), jacket: at(1) })
    expect(filled([{ fileId: 'a', pages: 3 }], [line('suit', at(3)), line('jacket', at(9))])).toEqual({ suit: at(3) })
  })
  it('a page that names one product says so; where anything is in doubt, nothing is said', () => {
    const lines = [{ id: 'suit', names: ['Race suit', 'DEMO-SUIT-01'] }, { id: 'jacket', names: ['Jacket', 'DEMO-JKT-01'] }, { id: 'touring', names: ['Touring jacket', 'DEMO-JKT-02'] }]
    const said = (...texts: string[]) => Object.fromEntries([...pagesThatName(texts.map((text, index) => ({ ...at(index + 1), text })), lines)].map(([id, one]) => [id, [one.page.page, one.name]]))
    expect(said('front of the TOURING  JACKET', 'demo suit 01, red', 'logos')).toEqual({ touring: [1, 'Touring jacket'], suit: [2, 'DEMO-SUIT-01'] })
    // Two products on one page, or one product on two pages: a person looks.
    expect(said('Race suit with Jacket', 'nothing')).toEqual({})
    expect(said('Jacket front', 'Jacket back')).toEqual({})
    // Whole words only.
    expect(said('Jackets of the season')).toEqual({})
    // Two lines of one product are never told apart by its name.
    expect([...pagesThatName([{ ...at(1), text: 'Gloves' }], [{ id: 'a', names: ['Gloves'] }, { id: 'b', names: ['Gloves'] }])]).toEqual([])
  })
  it('the history reads who got which page, by the line, in both languages', () => {
    expect(pagesSaid({ pages: [{ line: 30, name: 'Gloves', page: 2, drawing: null }], kept: [{ line: 10, name: 'Race suit' }], none: [{ line: 20, name: 'Jacket' }] })).toEqual({
      en: 'Line 10 · Race suit: keeps what it has, line 20 · Jacket: no page, line 30 · Gloves: page 2.',
      it: 'Riga 10 · Race suit: tiene quello che ha, riga 20 · Jacket: nessuna pagina, riga 30 · Gloves: pagina 2.',
    })
    expect(pagesSaid({ pages: [{ line: 10, name: 'Race suit', page: 1, drawing: 2 }], kept: [], none: [] })).toEqual({ en: 'Line 10 · Race suit: page 1 of drawing 2.', it: 'Riga 10 · Race suit: pagina 1 del disegno 2.' })
  })
  it('the page has a name a person knows, with the product in it', () => {
    expect(pageFileName('suit-and-jacket.pdf', 2, 'Jacket')).toBe('Jacket · suit-and-jacket · 2.pdf')
    expect(pageFileName('drawing', 1, 'Suit 1/2: "long"')).toBe('Suit 1 2 long · drawing · 1.pdf')
  })
})
