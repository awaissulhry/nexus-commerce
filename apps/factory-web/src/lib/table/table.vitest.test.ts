import { act, createElement, Fragment, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The table whose program comes later (table.tsx), and the cards that stay until it is here. */
const h = vi.hoisted(() => {
  const heard = new Map<string, Set<() => void>>()
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {}, querySelectorAll: (which: string) => (which.includes('[aria-modal="true"]') ? h.windows : [{}, ...h.windows]) }
  const win = {
    document: doc,
    HTMLIFrameElement: class {},
    matchMedia: () => ({ matches: h.wide }),
    location: { pathname: '/w/ONE/sales/customers' },
    addEventListener: (type: string, listener: () => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: () => void) => void heard.get(type)?.delete(listener),
  }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  const node = (tag: string): Record<string, unknown> => ({ nodeType: 1, nodeName: tag, tagName: tag, namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', style: { setProperty() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, removeChild() {}, insertBefore() {} })
  Object.assign(doc, { createElement: node })
  return { heard, wide: false, windows: [] as object[], shown: [] as string[], container: () => node('DIV') }
})
vi.mock('../i18n/provider', () => ({ useT: () => (key: string) => key }))
vi.mock('../i18n/grid-parts', () => ({ useGridWords: () => ({ localeText: { noRowsToShow: 'words of the page' } }) }))
vi.mock('./table-program', () => {
  return { NexusGrid: ({ rowData, localeText }: { rowData: unknown[]; localeText?: { noRowsToShow: string } }) => (useEffect(() => void h.shown.push(localeText?.noRowsToShow === 'words of the page' ? `table ${rowData.length}` : 'a table without its words')), null), numericEditor: (options: object) => ({ cellEditor: 'number', ...options }), SelectPanelEditor: () => (useEffect(() => void h.shown.push('editor')), null) }
})

let root: Root | null = null
const fresh = async (wide = false) => {
  vi.resetModules()
  Object.assign(h, { wide, shown: [] })
  h.heard.clear()
  const table = { ...(await import('./table')), ...(await import('./table-or-cards')), ...(await import('./program')) }
  await act(async () => void (await new Promise((done) => setTimeout(done, 5))))
  root = createRoot(h.container() as unknown as Element)
  return table
}
/** Whether the program came. */
const came = async () => (await import('./program')).tableProgram() !== null
const show = (what: Parameters<Root['render']>[0]) => act(async () => root!.render(what))
const settle = (ms = 10) => act(async () => void (await new Promise((done) => setTimeout(done, ms))))
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
})
const PROPS = { rowData: [{ a: 1 }, { a: 2 }], columnDefs: [] }

describe('the table of the lists', () => {
  beforeEach(() => void vi.useRealTimers())

  it('on a wide screen its program is asked for as the page begins; on a phone it is not', async () => {
    await fresh(true)
    expect(await came()).toBe(true)
    await fresh(false)
    expect(await came()).toBe(false)
  })
  it('is a table from the width on where the design system ends its cards', async () => {
    const [{ TABLE_FROM }, { CARD_LIST_BELOW }] = await Promise.all([import('./program'), import('@nexus/ui/grid/card-list/index')])
    expect(TABLE_FROM).toBe(CARD_LIST_BELOW)
  })
  it.each([
    ['/w/ONE/sales/customers', true],
    ['/w/ONE/sales/orders/7', true],
    ['/p/C-1/orders', true],
    ['/w/ONE/home/today', false],
    ['/w/ONE', false],
    ['/p/C-1', false],
    ['/p/signin/continue', false],
    ['/p/welcome/7', false],
    ['/sign-in', false],
    ['/floor/board', false],
  ])('a link to %s: comes beside the page’s own programs: %s, on a wide screen, unless the person saves data', async (pathname, comes) => {
    const page = (wide: boolean, saveData = false) => ({ matchMedia: () => ({ matches: wide }), location: { pathname }, navigator: { connection: { saveData } } }) as never
    const after = async (screen: never) => {
      vi.resetModules()
      const { tableWithPage, tableProgram } = await import('./program')
      tableWithPage(screen)
      await new Promise((done) => setTimeout(done, 5))
      return tableProgram() !== null
    }
    expect([await after(page(true)), await after(page(false)), await after(page(true, true))]).toEqual([comes, false, false])
  })
  it('is drawn when its program is here, with what its page gives it by then', async () => {
    const { NexusGrid } = await fresh()
    await show(createElement(NexusGrid<{ a: number }>, PROPS))
    await settle()
    expect(h.shown).toEqual(['table 2'])
    // The next table stands at once.
    h.shown.length = 0
    await show(createElement(Fragment, null, createElement(NexusGrid<{ a: number }>, { key: 'next', rowData: [{ a: 1 }], columnDefs: [] })))
    expect(h.shown).toEqual(['table 1'])
  })
  it('a list that draws a table for one moment, before it has measured its room, brings nothing', async () => {
    const { NexusGrid } = await fresh()
    await act(async () => {
      root!.render(createElement(NexusGrid<{ a: number }>, PROPS))
      await Promise.resolve()
      root!.render(createElement(Fragment))
    })
    await settle(30)
    expect(await came()).toBe(false)
  })
  it('the server draws its place: grey, as high as the table will be', async () => {
    const { NexusGrid } = await fresh()
    const place = (props: object) => renderToStaticMarkup(createElement(NexusGrid<{ a: number }>, { ...PROPS, ...props }))
    expect(place({ domLayout: 'autoHeight', rowHeight: 40, headerHeight: 30 })).toMatch(/^<div class="fw-table-comes" aria-busy="true" style="height:110px;/)
    expect(place({ fill: true })).toMatch(/^<div class="fw-table-comes nds-ag-fill" aria-busy="true" style="--fw-row/)
    expect(place({ height: 300 })).toContain('height:300px')
  })
})

describe('the editors that a column names', () => {
  it('are the table’s own, once the table is here; before it a column has none', async () => {
    const { bringTable, numericEditor } = await fresh()
    const { SelectPanelEditor } = await import('./select-panel-editor')
    expect(numericEditor({ step: 1 })).toEqual({})
    await show(createElement(SelectPanelEditor, {} as never))
    expect(h.shown).toEqual([])
    await act(async () => void (await bringTable()))
    expect(numericEditor({ step: 1 })).toEqual({ cellEditor: 'number', step: 1 })
    await show(createElement(SelectPanelEditor, { key: 'now' } as never))
    expect(h.shown).toEqual(['editor'])
  })
})

describe('the cards of a phone', () => {
  it('stay when the phone is turned, until the table is here; then the table stands in their place in one step', async () => {
    const { useCardsUntilTable } = await fresh()
    const seen: string[] = []
    const List = ({ phone }: { phone: boolean }) => (seen.push(useCardsUntilTable(phone) ? 'cards' : 'table'), null)
    await show(createElement(List, { phone: true }))
    expect([seen.at(-1), await came()]).toEqual(['cards', false])
    let come = () => undefined as void
    const program = new Promise<void>((done) => (come = done))
    vi.doMock('./table-program', async () => (await program, { NexusGrid: () => null }))
    await show(createElement(List, { phone: false }))
    await settle()
    expect(seen.at(-1)).toBe('cards')
    come()
    await settle()
    expect(seen.at(-1)).toBe('table')
    // Turned back and again: at once.
    await show(createElement(List, { phone: true }))
    expect(seen.at(-1)).toBe('cards')
    await show(createElement(List, { phone: false }))
    expect(seen.at(-1)).toBe('table')
    vi.doUnmock('./table-program')
  })
  it('stay while somebody types in them or has a window open: what stands there is not saved yet', async () => {
    const { useCardsUntilTable, bringTable } = await fresh()
    await act(async () => void (await bringTable()))
    const seen: string[] = []
    const List = ({ phone }: { phone: boolean }) => (seen.push(useCardsUntilTable(phone) ? 'cards' : 'table'), null)
    await show(createElement(List, { phone: true }))
    const doc = document as unknown as { activeElement: unknown }
    doc.activeElement = { matches: (field: string) => field.includes('textarea') }
    await show(createElement(List, { phone: false }))
    await settle(400)
    expect(seen.at(-1)).toBe('cards')
    doc.activeElement = null
    h.windows = [{}]
    await settle(400)
    expect(seen.at(-1)).toBe('cards')
    h.windows = []
    await settle(400)
    expect(seen.at(-1)).toBe('table')
    // The page's own buttons and the list turn in one step.
    const pairs: string[] = []
    const Inside = ({ page, phone }: { page: boolean; phone: boolean }) => (pairs.push(`${String(page)} ${String(useCardsUntilTable(phone))}`), null)
    const Page = ({ phone }: { phone: boolean }) => createElement(Inside, { page: useCardsUntilTable(phone), phone })
    await show(createElement(Page, { phone: true }))
    h.windows = [{}]
    await show(createElement(Page, { phone: false }))
    await settle(400)
    expect(pairs.at(-1)).toBe('true true')
    h.windows = []
    await settle(400)
    expect(pairs.at(-1)).toBe('false false')
    expect(pairs.filter((pair) => pair === 'true false' || pair === 'false true')).toEqual([])
  })
  it('a list that stands in a window itself is not held by that window', async () => {
    const { useCardsUntilTable, bringTable } = await fresh()
    await act(async () => void (await bringTable()))
    h.windows = [{}]
    const seen: string[] = []
    const List = ({ phone }: { phone: boolean }) => (seen.push(useCardsUntilTable(phone) ? 'cards' : 'table'), null)
    await show(createElement(List, { phone: true }))
    await show(createElement(List, { phone: false }))
    h.windows = []
    expect(seen.at(-1)).toBe('table')
  })
  it('a list on a wide screen is a table from the start, never cards', async () => {
    const { useCardsUntilTable } = await fresh()
    const seen: string[] = []
    await show(createElement(() => (seen.push(useCardsUntilTable(false) ? 'cards' : 'table'), null)))
    expect(seen).toEqual(['table'])
  })
})
