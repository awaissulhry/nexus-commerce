/** On a phone a list is cards, drawn from the columns of the table. Its cells must get what the table gives them. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { cardFieldsOf } from '@/design-system/grid/card-list/cardListModel'
import type { ColDef } from '@/design-system/grid'
import { withContext } from './cardContext'

type Row = { id: string; name: string }
const context = { current: { held: 'Only read' } as Record<string, unknown> }
const cols: ColDef<Row>[] = [
  { colId: 'name', headerName: 'Name', field: 'name' },
  { colId: 'do', headerName: 'Do it', cellRenderer: (p: { data: Row; context: { current: { held?: string } } }) => createElement('b', null, `${p.data.name}: ${p.context.current.held ?? 'free'}`) },
]
const drawn = (cs: ColDef<Row>[]) => { const f = cardFieldsOf(cs).find((x) => x.id === 'do')!; return renderToStaticMarkup(createElement('div', null, f.draw({ id: '1', name: 'Kettle' }))) }

describe('the cells of a list on a phone', () => {
  it('without it a cell that reads the hands of the page breaks the whole page', () => expect(() => drawn(cols)).toThrow())
  it('get the hands of the page, as in the table', () => expect(drawn(withContext(cols, context))).toBe('<div><b>Kettle: Only read</b></div>'))
  it('read them anew each time they are drawn', () => { const cs = withContext(cols, context); context.current = {}; expect(drawn(cs)).toBe('<div><b>Kettle: free</b></div>') })
  it('a column without a drawing stays as it is', () => expect(withContext(cols, context)[0]).toBe(cols[0]))
})
