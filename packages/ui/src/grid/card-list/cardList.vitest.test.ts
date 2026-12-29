import { readFileSync } from 'node:fs'
import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ColDef } from 'ag-grid-community'
import { GridCardList } from './GridCardList'
import { cardFieldsOf, cardSelectModeEnds, cardSelection, cardSortChoices, cardSortFrom, cardSortValue, cardToggleAll, columnText } from './cardListModel'

/** B-W2b-09 (D3) — the phone card list: the list's own columns, sort and selection as cards. */
interface Order { id: string; number: string; customer: { name: string }; due: string; total: number; status: string }
const ROWS: Order[] = [
  { id: 'o1', number: 'SO-0001', customer: { name: 'Demo Moto' }, due: '2026-11-04', total: 1200, status: 'OPEN' },
  { id: 'o2', number: 'SO-0002', customer: { name: 'Demo Racing' }, due: '2026-11-09', total: 640.5, status: 'SHIPPED' },
]
const Status = ({ data }: { data?: Order }) => h('span', { className: 'pill' }, data?.status === 'OPEN' ? 'Open' : 'Shipped')
const More = ({ data }: { data?: Order }) => h('button', { type: 'button', 'aria-label': `More for ${data?.number}` }, '⋯')
const COLUMNS: ColDef<Order>[] = [
  { colId: 'ag-Grid-SelectionColumn' },
  { colId: 'number', headerName: 'Order', field: 'number' },
  { colId: 'customer', headerName: 'Customer', valueGetter: ({ data }) => data?.customer.name ?? '' },
  { colId: 'total', headerName: 'Total', field: 'total', valueFormatter: ({ value }) => `€${Number(value).toFixed(2)}` },
  { colId: 'status', headerName: 'Status', field: 'status', cellRenderer: Status, sortable: false },
  { colId: 'secret', headerName: 'Hidden', field: 'id', hide: true },
  { colId: 'more', cellRenderer: More, sortable: false },
]
const Link = ({ href, children, ...rest }: { href: string; children?: ReactNode }) => h('a', { href, ...rest }, children)

describe('cardListModel', () => {
  it('draws the card from the columns: the title, fields, the actions; hidden and selection columns left out', () => {
    const fields = cardFieldsOf(COLUMNS)
    expect(fields.map((field) => [field.id, field.role])).toEqual([['number', 'title'], ['customer', 'field'], ['total', 'field'], ['status', 'field'], ['more', 'actions']])
    expect(columnText(COLUMNS[3]!, ROWS[1]!)).toBe('€640.50')
    expect(fields[1]!.text(ROWS[0]!)).toBe('Demo Moto')
    expect(render(h('div', null, fields[3]!.draw(ROWS[0]!)))).toContain('Open')
  })
  it('lets a host place a column elsewhere or leave it off the card', () => {
    const fields = cardFieldsOf(COLUMNS, { customer: { role: 'subtitle' }, total: { role: 'aside', draw: (row) => `${row.total}` }, status: { role: 'hidden' } })
    expect(fields.map((field) => [field.id, field.role])).toEqual([['number', 'title'], ['customer', 'subtitle'], ['total', 'aside'], ['more', 'actions']])
    expect(fields[2]!.draw(ROWS[0]!)).toBe('1200')
  })
  it('never throws on a column it cannot read', () => {
    const bad: ColDef<Order> = { colId: 'x', headerName: 'X', valueGetter: () => { throw new Error('needs the grid') } }
    expect(columnText(bad, ROWS[0]!)).toBe('')
  })
  it('offers the sortable columns up and down, after the list order', () => {
    const choices = cardSortChoices(cardFieldsOf(COLUMNS))
    expect(choices.map((choice) => choice.value)).toEqual(['', 'number:asc', 'number:desc', 'customer:asc', 'customer:desc', 'total:asc', 'total:desc'])
    expect(cardSortFrom('due:date:desc')).toEqual({ colId: 'due:date', dir: 'desc' })
    expect(cardSortFrom('')).toBeNull()
    expect(cardSortValue({ colId: 'total', dir: 'asc' })).toBe('total:asc')
  })
  it('selects every loaded row that may be selected, keeping rows not loaded', () => {
    const why = (row: Order) => (row.status === 'SHIPPED' ? 'Shipped orders cannot be cancelled' : null)
    const sel = cardSelection(ROWS, ['far-away'], (row) => row.id, why)
    expect(sel).toMatchObject({ selectable: ['o1'], all: false, some: false, count: 1 })
    const all = cardToggleAll(sel, ['far-away'])
    expect(all).toEqual(['far-away', 'o1'])
    expect(cardToggleAll(cardSelection(ROWS, all, (row) => row.id, why), all)).toEqual(['far-away'])
  })
})

describe('select mode and touch size', () => {
  it('ends when the page empties the selection; a box unticked on the list keeps it', () => {
    expect(cardSelectModeEnds(2, 0, false)).toBe(true)
    expect(cardSelectModeEnds(2, 0, true)).toBe(false)
    expect(cardSelectModeEnds(0, 0, false)).toBe(false)
    expect(cardSelectModeEnds(3, 1, false)).toBe(false)
  })
  it('a footer column is never a sort choice', () => {
    const fields = cardFieldsOf([...COLUMNS, { colId: 'act', headerName: 'Action' }], { act: { role: 'footer' } })
    expect(cardSortChoices(fields).map((c) => c.colId)).not.toContain('act')
  })
  it('touch marks the list (44 px targets); left out, nothing changes', () => {
    const props = { label: 'Orders', rows: ROWS, rowId: (row: Order) => row.id, columns: COLUMNS }
    expect(render(h(GridCardList<Order>, { ...props, touch: true }))).toContain('class="nds-cardlist touch"')
    expect(render(h(GridCardList<Order>, props))).toContain('class="nds-cardlist"')
  })
  it('draws Select as the board\'s bordered button (secondary, the list\'s size), not a quiet word', () => {
    const html = render(h(GridCardList<Order>, {
      label: 'Orders', rows: ROWS, rowId: (row: Order) => row.id, columns: COLUMNS, touch: true,
      selection: { selected: [], onChange: () => {}, actions: null },
    }))
    const select = html.match(/<button[^>]*>Select<\/button>/)?.[0] ?? ''
    expect(select).toMatch(/class="nds-btn sm"/)
    expect(select).not.toMatch(/quiet/)
  })
})

describe('GridCardList', () => {
  it('draws one card per row with the title link, the fields and the row menu', () => {
    const html = render(h(GridCardList<Order>, { label: 'Orders', rows: ROWS, rowId: (row) => row.id, columns: COLUMNS, hrefOf: (row) => `/sales/orders/${row.id}`, count: '2 of 2', linkAs: Link }))
    expect(html).toContain('href="/sales/orders/o1"')
    expect(html).toContain('<dt>Customer</dt><dd>Demo Moto</dd>')
    expect(html).toContain('€1200.00')
    expect(html).toContain('aria-label="More for SO-0002"')
    expect(html).not.toContain('Hidden')
    expect(html).toContain('2 of 2')
  })
  it('in select mode draws the boxes, the mixed header box words, a held box with its reason, and the bulk actions', () => {
    const html = render(h(GridCardList<Order>, {
      label: 'Orders', rows: ROWS, rowId: (row) => row.id, columns: COLUMNS, selectMode: true, linkAs: Link,
      isRowSelectable: (row) => (row.status === 'SHIPPED' ? 'Shipped orders cannot be cancelled' : null),
      selection: { selected: ['o1'], onChange: () => {}, actions: h('button', { type: 'button' }, 'Cancel 1 order') },
    }))
    expect(html).toContain('aria-label="Select all"')
    expect(html).toContain('1 selected')
    expect(html).toContain('aria-label="Select SO-0001"')
    expect(html).toContain('aria-description="Shipped orders cannot be cancelled"')
    expect(html).toContain('Cancel 1 order')
    expect(html).toContain('Done')
  })
  it('draws a footer column under the fields, after the label: value lines (the card\'s own buttons)', () => {
    const Act = ({ data }: { data?: Order }) => h('button', { type: 'button' }, `Ship ${data?.number}`)
    const html = render(h(GridCardList<Order>, {
      label: 'Orders', rows: ROWS.slice(0, 1), rowId: (row) => row.id, columns: [...COLUMNS, { colId: 'act', headerName: 'Action', cellRenderer: Act }],
      fields: { act: { role: 'footer' } },
    }))
    expect(html).toMatch(/<\/dl><div class="nds-cardlist-foot"><button type="button">Ship SO-0001<\/button><\/div>/)
    expect(html).not.toContain('<dt>Action</dt>')
  })
  it('reads with skeletons, draws the list state instead of cards, and a sort control with the words given', () => {
    expect(render(h(GridCardList<Order>, { label: 'Orders', rows: null, rowId: (row) => row.id, columns: COLUMNS, count: '…' }))).toContain('Reading…')
    expect(render(h(GridCardList<Order>, { label: 'Orders', rows: [], rowId: (row) => row.id, columns: COLUMNS, state: h('p', null, 'No orders match these filters') }))).toContain('No orders match these filters')
    const sorted = render(h(GridCardList<Order>, { label: 'Ordini', rows: ROWS, rowId: (row) => row.id, columns: COLUMNS, sort: { colId: 'total', dir: 'desc' }, onSortChange: () => {}, labels: { sortBy: 'Ordina per', listOrder: 'Ordine della lista' } }))
    expect(sorted).toContain('aria-label="Ordina per"')
    expect(sorted).toContain('Ordine della lista')
    expect(sorted).toMatch(/<option value="total:desc" selected="">Total ↓<\/option>/)
  })
})

describe('the card link focus ring', () => {
  it('is a real outline: the shadow-valued --nds-focus-ring never sits in an outline (the browser drops it)', () => {
    const css = readFileSync(new URL('./card-list.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-cardlist-link:focus-visible \{[^}]*outline: 2px solid var\(--nds-primary\)/)
    expect(css).not.toMatch(/outline:[^;]*--nds-focus-ring/)
  })
})

describe('the page sets its own sort choices; a field steps aside in select mode', () => {
  const base = { label: 'Shipments', rows: ROWS, rowId: (row: Order) => row.id, columns: COLUMNS, linkAs: Link }
  it('sortChoices: only these, in this order, with these words (no list order, no field arrows)', () => {
    const html = render(h(GridCardList<Order>, {
      ...base, sort: { colId: 'total', dir: 'asc' }, onSortChange: () => {},
      sortChoices: [{ sort: null, label: 'Newest first' }, { sort: { colId: 'total', dir: 'asc' }, label: 'Oldest first' }],
    }))
    expect(html).toMatch(/<option value="">Newest first<\/option><option value="total:asc" selected="">Oldest first<\/option><\/select>/)
    expect(html).not.toContain('List order')
    expect(html).not.toContain('Total ↓')
  })
  it('hideWhileSelecting: drawn outside select mode, left out in it', () => {
    const fields = { status: { role: 'subtitle' as const, hideWhileSelecting: true, draw: () => h('button', { type: 'button' }, 'Buy label') } }
    const selection = { selected: [] as string[], onChange: () => {}, actions: null }
    expect(render(h(GridCardList<Order>, { ...base, fields, selection }))).toContain('Buy label')
    expect(render(h(GridCardList<Order>, { ...base, fields, selection, selectMode: true }))).not.toContain('Buy label')
    // Without the flag the field stays in select mode too.
    expect(render(h(GridCardList<Order>, { ...base, fields: { status: { ...fields.status, hideWhileSelecting: false } }, selection, selectMode: true }))).toContain('Buy label')
  })
})

describe('touch: the sort select and the card link are 44 px targets (Outbound v2 R9, 2026-12-11)', () => {
  const base = { label: 'Shipments', rows: ROWS, rowId: (row: Order) => row.id, columns: COLUMNS, linkAs: Link, hrefOf: (row: Order) => `/o/${row.id}` }
  const sorted = { sort: null, onSortChange: () => {} }
  const css = readFileSync(new URL('./card-list.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it('the sort select takes the DS touch size under touch; left out, it keeps the sm tier only', () => {
    expect(render(h(GridCardList<Order>, { ...base, ...sorted, touch: true }))).toContain('class="nds-select sm touch"')
    expect(render(h(GridCardList<Order>, { ...base, ...sorted }))).toContain('class="nds-select sm"')
  })
  it('the title link gets a 44 px tall hit area of its own box (no layout jump), only under touch', () => {
    expect(css).toMatch(/\n\.nds-cardlist\.touch \.nds-cardlist-link \{\s*position: relative;\s*\}/)
    expect(css).toMatch(/\n\.nds-cardlist\.touch \.nds-cardlist-link::before \{\s*content: '';\s*position: absolute;\s*left: 0;\s*right: 0;\s*top: 50%;\s*height: 44px;\s*transform: translateY\(-50%\);\s*\}/)
    // The link's own box is untouched: no padding, height or display on the bare link.
    expect(css).not.toMatch(/\.nds-cardlist-link \{[^}]*(padding|min-height|display)/)
  })
})

describe('the header box: visible "n selected", the name for a screen reader (lead ruling 12-11 15:29 (a))', () => {
  it('a host naming it "Select all shown" keeps the DS visible words', () => {
    const html = render(h(GridCardList<Order>, {
      label: 'Shipments', rows: ROWS, rowId: (row) => row.id, columns: COLUMNS, selectMode: true, linkAs: Link,
      labels: { selectAll: 'Select all shown' },
      selection: { selected: ['o1', 'o2'], onChange: () => {}, actions: null },
    }))
    const box = html.match(/<label class="nds-check nds-cardlist-all"[\s\S]*?<\/label>/)?.[0] ?? ''
    expect(box).toContain('aria-label="Select all shown"')
    expect(box).toMatch(/<span>2 selected<\/span><\/label>$/)
    expect(box.replace(/<[^>]+>/g, '')).toBe('2 selected')
  })
})

describe('a SKU in a card stays whole (boards O33OrdersListPhone, O18LabelToBuyPhone; last sweep 2026-12-11)', () => {
  const css = readFileSync(new URL('./card-list.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const grid = readFileSync(new URL('../theme/grid.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it('the card sub-line wraps and its SKU has no ellipsis; the grid row keeps its ellipsis', () => {
    expect(css).toMatch(/\n\.nds-cardlist-card \.nds-cell-sub \{\s*flex-wrap: wrap;/)
    const sku = css.match(/\n\.nds-cardlist-card \.nds-cell-sub > \.nds-cell-sku \{([^}]*)\}/)?.[1] ?? ''
    expect(sku).toContain('text-overflow: clip;')
    expect(sku).toContain('white-space: normal;')
    expect(sku).toContain('overflow-wrap: anywhere;')
    expect(grid).toMatch(/\.nds-cell-sub > \.nds-cell-sku \{[^}]*text-overflow: ellipsis/)
  })
})

describe('GridCardList meta slot (Shipments\' "Trash 4" chip, board O18LabelToBuyPhone)', () => {
  it('draws beside the count, outside its live region', () => {
    const html = render(h(GridCardList<Order>, { label: 'Orders', rows: ROWS, rowId: (row) => row.id, columns: COLUMNS, count: '2 of 2', meta: h('button', { type: 'button' }, 'Trash 4'), linkAs: Link }))
    expect(html).toContain('aria-live="polite">2 of 2</span><span class="nds-cardlist-meta-end"><button type="button">Trash 4</button></span>')
  })
})

describe('2026-12-14 (ISR v2, board R16): a slot before the header, a meta on the right of each card head', () => {
  const base = { label: 'Suggestions', rows: ROWS, rowId: (row: Order) => row.id, columns: COLUMNS, linkAs: Link, count: '12 critical' }
  it('beforeHeader sits between the search bar and the count / sort line', () => {
    const html = render(h(GridCardList<Order>, {
      ...base,
      search: h('input', { type: 'search', 'aria-label': 'Search' }),
      beforeHeader: h('details', { className: 'numbers' }, h('summary', null, 'Numbers · €148,920 to order')),
    }))
    const bar = html.indexOf('type="search"')
    const slot = html.indexOf('class="nds-cardlist-before"')
    const header = html.indexOf('class="nds-cardlist-meta"')
    expect(bar).toBeGreaterThan(-1)
    expect(slot).toBeGreaterThan(bar)
    expect(header).toBeGreaterThan(slot)
    expect(html.slice(slot, header)).toContain('Numbers · €148,920 to order')
  })
  it('cardMeta is drawn in the head line after the title, before the aside and the ⋯', () => {
    const html = render(h(GridCardList<Order>, {
      ...base,
      fields: { total: { role: 'aside' } },
      cardMeta: (row) => (row.status === 'OPEN' ? h('span', { className: 'pill' }, '32 d late') : null),
    }))
    const first = html.slice(html.indexOf('SO-0001'), html.indexOf('SO-0002'))
    const top = first.slice(0, first.indexOf('nds-cardlist-fields'))
    expect(top).toContain('<span class="nds-cardlist-cardmeta"><span class="pill">32 d late</span></span>')
    expect(top.indexOf('nds-cardlist-cardmeta')).toBeLessThan(top.indexOf('nds-cardlist-aside'))
    expect(top.indexOf('nds-cardlist-aside')).toBeLessThan(top.indexOf('nds-cardlist-actions'))
    // A row with no meta draws no empty box.
    expect(html.match(/nds-cardlist-cardmeta/g)).toHaveLength(1)
  })
  it('left out, nothing changes', () => {
    const html = render(h(GridCardList<Order>, base))
    expect(html).not.toContain('nds-cardlist-before')
    expect(html).not.toContain('nds-cardlist-cardmeta')
  })
  it('the meta keeps one line at the right end; the title shrinks beside it (no wrap of the head line at 390)', () => {
    const css = readFileSync(new URL('./card-list.css', import.meta.url), 'utf8')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    expect(rule('.nds-cardlist-cardmeta')).toMatch(/flex: 0 1 auto;[\s\S]*max-width: 60%;[\s\S]*margin-inline-start: auto;[\s\S]*white-space: nowrap;/)
    expect(rule('.nds-cardlist-top')).not.toContain('flex-wrap')
    expect(rule('.nds-cardlist-title')).toMatch(/min-width: 40%;/)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})
