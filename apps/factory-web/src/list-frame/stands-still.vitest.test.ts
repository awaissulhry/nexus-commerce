import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { memoryStore, memoryTransport, type MemoryToolsModel } from '../areas/_shared/list-tools/memory'
import { readProgramLists } from '../lib/i18n/page-lists-build'
import { render } from '../lib/record-thread/parts/testing'
import { FILTER_NAMESPACES } from './filters/ListFilterBar'
import { ListFrame } from './ListFrame'
import { FIT_ROWS } from './model'
import { ListToolsContext, type ViewsAnswer } from './tools/transport'
import { MODE_NAMESPACES } from './w2b/words'

/** What stands beside a list and under it stays where it is while the list comes: its words, its first rows, its menus. Made-up rows. */

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const SRC = new URL('../', import.meta.url).pathname
type Row = { id: string; name: string }
const rows = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ id: `r${index}`, name: `Row ${index}` }))
const list = (count: number, more: object = {}) => createElement(ListFrame<Row>, { label: 'Made-up list', rows: rows(count), rowId: (row) => row.id, columns: [{ colId: 'name', field: 'name', headerName: 'Name' }], count: `${count} rows`, ...more })

describe('the words of a list', () => {
  it('come with the page that has its program, not once the list is drawn: a record draws its list after it is read, and the list would come over what stands there', () => {
    const named = [...readProgramLists(SRC).of([`${SRC}list-frame/ListFrame.tsx`])]
    expect(named).toEqual(expect.arrayContaining(['lists', ...MODE_NAMESPACES, ...FILTER_NAMESPACES]))
  })
})

describe('the first rows of a short list', () => {
  it('have their room until the table has drawn them: as many as they are, as high as the table says', () => {
    expect(render(list(3))).toMatch(/class="fw-list-grid fit"[^>]* style="--fw-first-rows:3"/)
    // One that scrolls inside has a height of its own, an empty one has no rows to wait for.
    expect(render(list(FIT_ROWS + 1))).not.toContain('--fw-first-rows')
    expect(render(list(0))).not.toContain('--fw-first-rows')
    const css = source('./list-frame.css')
    expect(css).toMatch(/\.fw-list-grid\.fit > \.fw-fit:not\(\[data-drawn\], \.fw-table-comes\) \{\s+min-height: calc\(var\(--nds-grid-header-h\) \+ var\(--fw-first-rows\) \* var\(--ag-row-height\)\);/)
    // Only until then: a list that is filtered later is as low as its rows.
    expect(source('../lib/grid-fit/FitGrid.tsx').split('onFirstDataRendered: (event) => {')[1]!.split('onGridSizeChanged:')[0]).toContain(".setAttribute('data-drawn', '')")
    // The two heights are what the design system's table says of itself.
    const table = readFileSync(new URL('../../../../packages/ui/src/grid/NexusGrid.tsx', import.meta.url), 'utf8')
    for (const name of ['--nds-grid-header-h', '--ag-row-height']) expect(table).toContain(`['${name}' as string]`)
  })
})

const ANSWER: ViewsAnswer = { views: [], roleDefaultId: null, personalDefaultId: null, roles: [], allRoles: [], can: { save: true, manage: true, export: true }, exports: { formats: ['CSV'] } }
const withTools = (pageKey: string | null, more: object = {}, locale: 'en' | 'it' = 'en') => {
  const model: MemoryToolsModel = { pageKey, locale, answer: ANSWER, jobs: [] }
  return render(createElement(ListToolsContext.Provider, { value: memoryTransport(model, memoryStore(model), '', () => undefined) }, list(2, more)), locale)
}
/** What stands unseen in the bar: the places, by their words. */
const places = (html: string) => [...html.matchAll(/<span class="fw-kept-place" aria-hidden="true" inert=""><button[^>]*>(.*?)<\/button><\/span>/g)].map((found) => found[1]!.replace(/<[^>]+>/g, '').trim())

describe('the menus of a list', () => {
  it('which list of its page it is, is known once it stands there: until then Columns and Export have their places, in the server’s page too', () => {
    expect(places(withTools('sales.customers'))).toEqual(['Columns', 'Export'])
    expect(places(withTools('sales.customers', {}, 'it'))).toEqual(['Colonne', 'Esporta'])
    // A list with views of its own names the one on screen.
    expect(places(withTools('sales.customers', { builtInViews: { items: [{ id: 'open', label: 'Open' }], active: 'open', onPick: () => undefined } }))[0]).toContain('Open')
  })

  it('a list that knows its name has the menu at once and a place for Export alone; one without tools keeps no place', () => {
    const own = withTools('sales.customers', { listKey: 'sales.customers.lines' })
    expect(places(own)).toEqual(['Export'])
    expect(own).toContain('Columns and saved views of this list')
    for (const none of [withTools(null), withTools('sales.customers', { listKey: null }), withTools('sales.customers', { toolsShown: false }), render(list(2))]) expect(places(none)).toEqual([])
  })
})
