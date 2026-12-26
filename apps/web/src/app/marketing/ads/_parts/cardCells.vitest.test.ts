/** On a phone a list is cards. A press on the name of a card opens its window, like the row of the table (the approved phone boards show it as a link). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { cardFieldsOf } from '@/design-system/grid/card-list/cardListModel'
import type { ColDef } from '@/design-system/grid'
import { nameOpens } from './cardCells'
import { ListCard } from './ListCard'

vi.mock('@/design-system/grid/card-list', async (orig) => ({ ...(await orig<typeof import('@/design-system/grid/card-list')>()), useCardList: () => true }))
type Row = { id: string; name: string }

describe('a list of the ads pages on a phone', () => {
  const list = (more: object) => renderToStaticMarkup(createElement(ListCard<Row>, { noun: 'things', rows: [{ id: '1', name: 'Kettle' }], total: 1, cols: [{ colId: 'name', headerName: 'Name', field: 'name' }], remember: 'test', filters: [], onClear: () => {}, nothing: null, ...more } as never))
  it('the name of a card is a button that opens its window', () => expect(list({ onOpen: () => {} })).toMatch(/nds-cardlist-title"><button[^>]*>Kettle<\/button>/))
  it('a list that opens nothing keeps plain names', () => expect(list({})).toMatch(/nds-cardlist-title">Kettle</))
  it('a row with an address of its own stays a link', () => expect(list({ onOpen: () => {}, hrefOf: () => '/somewhere' })).toMatch(/<a[^>]*href="[^"]*\/somewhere"[^>]*>Kettle<\/a>/))
})

describe('the name of a card', () => {
  const plain: ColDef<Row>[] = [{ colId: 'mark', headerName: '' }, { colId: 'name', headerName: 'Name', field: 'name' }, { colId: 'price', headerName: 'Price', valueGetter: () => '€5' }]
  const html = (cs: ColDef<Row>[], card: Parameters<typeof nameOpens<Row>>[1], row: Row, id = 'name') => { const o = nameOpens(cs, card, () => {}, (r) => r.id === 'all'), f = cardFieldsOf(o.cols, o.card).find((x) => x.id === id)!; return renderToStaticMarkup(createElement('div', null, f.draw(row))) }
  it('opens its window: it is a button, also when the column has no drawing of its own', () => expect(html(plain, undefined, { id: '1', name: 'Kettle' })).toMatch(/<button[^>]*nds-cardlist-link[^>]*>Kettle<\/button>/))
  it('keeps the drawing that the page gives its cards', () => expect(html(plain, { name: { role: 'title', draw: (r) => createElement('b', null, `The ${r.name}`) } }, { id: '1', name: 'Kettle' })).toMatch(/<button[^>]*><b>The Kettle<\/b><\/button>/))
  it('the line with the sums opens nothing', () => expect(html(plain, undefined, { id: 'all', name: 'All 12' })).toBe('<div>All 12</div>'))
  it('the other columns stay as they are', () => expect(html(plain, undefined, { id: '1', name: 'Kettle' }, 'price')).toBe('<div>€5</div>'))
})
