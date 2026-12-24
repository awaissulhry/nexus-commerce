import { describe, expect, it } from 'vitest'
import { allPages, filledPages, pageFileName, type PageOf } from './pages'

const line = (id: string, page: PageOf | null = null, own = false) => ({ id, page, own })
const at = (page: number, fileId = 'a'): PageOf => ({ fileId, page })
const filled = (...args: Parameters<typeof filledPages>) => Object.fromEntries(filledPages(...args))

describe('which page is which product', () => {
  it('as many pages as products: filled in, in their order; two files count together', () => {
    expect(filled([{ fileId: 'a', pages: 2 }], [line('suit'), line('jacket')])).toEqual({ suit: at(1), jacket: at(2) })
    expect(filled([{ fileId: 'a', pages: 1 }, { fileId: 'b', pages: 1 }], [line('suit'), line('jacket')])).toEqual({ suit: at(1), jacket: at(1, 'b') })
    expect(allPages([{ fileId: 'a', pages: 2 }, { fileId: 'b', pages: 1 }])).toEqual([at(1), at(2), at(1, 'b')])
  })
  it('one page is filled in only when the order has one product: of several it can be the new drawing of one alone; any other number is said by a person', () => {
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit')])).toEqual({ suit: at(1) })
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit'), line('jacket')])).toEqual({})
    // Said for one of them: it is not said for the other by that.
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit'), line('jacket', at(1))])).toEqual({ jacket: at(1) })
    expect(filled([{ fileId: 'a', pages: 3 }], [line('suit'), line('jacket')])).toEqual({})
  })
  it('what was said before stays, and a page that is not there any more is asked again', () => {
    expect(filled([{ fileId: 'a', pages: 2 }], [line('suit', at(2)), line('jacket', at(1))])).toEqual({ suit: at(2), jacket: at(1) })
    expect(filled([{ fileId: 'a', pages: 3 }], [line('suit', at(3)), line('jacket', at(9))])).toEqual({ suit: at(3) })
  })
  it('a product with a design of its own keeps it', () => {
    expect(filled([{ fileId: 'a', pages: 2 }], [line('suit', null, true), line('jacket')])).toEqual({ jacket: at(2) })
    expect(filled([{ fileId: 'a', pages: 1 }], [line('suit', null, true), line('jacket')])).toEqual({})
  })
  it('the page has a name a person knows', () => {
    expect(pageFileName('suit-and-jacket.pdf', 2)).toBe('suit-and-jacket · 2.pdf')
    expect(pageFileName('drawing', 1)).toBe('drawing · 1.pdf')
  })
})
