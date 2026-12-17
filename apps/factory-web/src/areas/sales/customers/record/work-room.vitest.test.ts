import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ColDef } from '@nexus/ui/grid'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { applyLayout, layoutOfPreferences, preferenceColumnsOf, preferencesOf, toolColumnsOf } from '../../../../list-frame/tools/model'
import { memoryStore, memoryTransport, type MemoryToolsModel } from '../../../_shared/list-tools/memory'
import type { OrderRow } from '../../orders/api'
import { ORDERS_LIST_KEY } from '../../orders/list/use-orders-sheet'
import { orderedByPreset, withPreset } from '../../orders/list/view/OrdersListView'
import { MONEY_PRESET, MONEY_WIDE_FROM, WORK_SET, workPreset, workRoomOf } from './view/WorkTab'
import { WORK_LAYOUT_KEY, workLayoutTransport } from './work-layout'

/**
 * F-CW-103 (customer Work tab; lead settles S11, S12; 13-backend §8; review A1 (b), A1-B1, A1-B2) — the tab measures its OWN room,
 * Customise tells the truth, the tab keeps its own browser layout. owr-s2-34 (look round 5, C-O10a; prototype rec.js ordersGrid; pins
 * moved to the new truth): the Work set is the design's six columns in EVERY room — no column joins a wider sheet any more; the room
 * decides only where the Money set's Picture, Promised and Paid return (F-CW-104). The preset says each column's truth to the list
 * frame's Customise (no list-frame change); the sheet's working layout lives under the Work tab's own key.
 */

const en = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const label = (column: string, room: 'wider') => en(`customise.${room}`, { column })

/** The sheet's columns as it builds them before a host's preset: the built-in ones shown, the later ones opt-in. */
const later = (colId: string, headerName: string): ColDef<OrderRow> => ({ colId, headerName, hide: true, context: { optIn: true } })
const SHEET: ColDef<OrderRow>[] = [
  { colId: 'picture', headerName: 'Picture' },
  { colId: 'number', headerName: 'Number', context: { exportWith: [{ key: 'customerRef', label: 'Customer PO' }] } },
  later('subject', 'Subject'), // owr-s2-29: the sheet's Subject (opt-in on Sales › Orders; the Work tab's set)
  { colId: 'brand', headerName: 'Brand' },
  { colId: 'status', headerName: 'Status' },
  later('whereItIs', 'Where it is'),
  { colId: 'newMessages', headerName: 'New messages' },
  { colId: 'deposit', headerName: 'Deposit' },
  { colId: 'units', headerName: 'Pieces' },
  { colId: 'orderDate', headerName: 'Ordered', hide: true },
  { colId: 'promised', headerName: 'Promised' },
  later('urgency', 'Urgency'), // owr-s2-34: the design's Urgency (opt-in on Sales › Orders; the Work tab's set)
  later('waitingOn', 'Waiting on'),
  { colId: 'shipped', headerName: 'Shipped' },
  { colId: 'priority', headerName: 'Priority', hide: true },
  later('supervisor', 'Supervisor'),
  later('customerUrgency', 'Customer urgency'),
  { colId: 'actions', headerName: '', pinned: 'right' }, // N12: the ⋯ as the design system's actionsColumn draws it (blank header, pinned right)
]
const sheetFor = (money = false, wide = false): ColDef<OrderRow>[] => {
  const preset = workPreset(money)
  return orderedByPreset(SHEET.map((column) => withPreset(column, preset, wide, label)), preset)
}
const onScreen = (columns: readonly ColDef<OrderRow>[]) => columns.filter((column) => !column.hide).map((column) => column.colId)
const ticked = (columns: readonly ColDef<OrderRow>[]) => preferencesOf(toolColumnsOf(columns as readonly ColDef<unknown>[]), undefined).visibleColumns
const labels = (columns: readonly ColDef<OrderRow>[]) => Object.fromEntries(preferenceColumnsOf(toolColumnsOf(columns as readonly ColDef<unknown>[])).map((column) => [column.key, column.label]))

describe('owr-s2-34 (F-CW-103 moved): the design\'s six columns in every room; the room decides only the Money set\'s wide columns', () => {
  it('beside the thread or not, at 1440 or 1920: Picture · order, Subject, Where it is, Promised, Urgency, New messages (prototype rec.js ordersGrid)', () => {
    expect(onScreen(sheetFor())).toEqual(['number', 'subject', 'whereItIs', 'promised', 'urgency', 'newMessages', 'actions'])
    expect([...WORK_SET]).toEqual(['number', 'subject', 'whereItIs', 'promised', 'urgency', 'newMessages'])
    // The room the tab measures: `wide` from 1179 px of its own width (where the old wide room began) — the Money set's three return there.
    expect(MONEY_WIDE_FROM).toBe(1179)
    expect([null, undefined, 343, 865, 1178, 1179, 1185, 1314, 1794].map((width) => workRoomOf(width))).toEqual(['base', 'base', 'base', 'base', 'base', 'wide', 'wide', 'wide', 'wide'])
    expect(onScreen(sheetFor(true))).not.toContain('paid')
    expect(onScreen(sheetFor(true, true))).toEqual(expect.arrayContaining(['picture', 'promised']))
    // ONE preset object (the sheet rebuilds its columns only on a real change); the design's face; nothing waits for a wider sheet.
    expect(workPreset()).toBe(workPreset(false))
    expect(workPreset(true)).toBe(MONEY_PRESET)
    expect(workPreset().design).toBe(true)
    expect(workPreset().later).toBeUndefined()
  })

  it('the tab measures its OWN root and hands the sheet its room — never the window, no change in the record frame', () => {
    const tab = readFileSync(new URL('./view/WorkTab.tsx', import.meta.url), 'utf8')
    // pg-w1: the measuring is the shared room part (lib/order-cells/use-room-width); the tab hands it its own rule.
    expect(tab).toContain("const { ref, value: room } = useRoomWidth(workRoomOf, 'base')")
    const room = readFileSync(new URL('../../../../lib/order-cells/use-room-width.ts', import.meta.url), 'utf8')
    expect(room).toContain('const measure = () => setValue(of(node.getBoundingClientRect().width))')
    expect(room).toContain('const observer = new ResizeObserver(measure)')
    expect(room).not.toMatch(/matchMedia|innerWidth|min-width/)
    expect(tab).toContain('<div className="fw-cw" ref={workRoom.ref')
    expect(tab).toContain("wide: columnSet === 'money' && workRoom.room === 'wide',")
    expect(tab).toContain("preset: workPreset(columnSet === 'money'")
    // The tab's hook asks no window (no media query, no viewport width); the frame's own width state is not read or written.
    const hook = tab.slice(tab.indexOf('export function useWorkRoom'), tab.indexOf('// ---- end F-CW-103'))
    expect(hook).not.toMatch(/matchMedia|innerWidth|min-width/)
    expect(tab).not.toMatch(/sizes\.|setWidth\(|defaultWidth/)
    // The dock's default width on Work stays the record's own line (never touched here).
    const view = readFileSync(new URL('./view/CustomerRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("defaultWidth={tab === 'work' || tab === 'quotes' || tab === 'overview' || tab === 'money' || tab === 'people' || tab === 'terms' ? 'third' : undefined}") // F-CQ-301: Quotes & incoming a third too; F-CO-103 (S13): the Overview a third too; F-CM-104 (D2): Money a third too; F-CA-119 (D2): People a third too; F-CT-406 (D3): Terms a third too — Portal stays 40 %
  })
})

describe('F-CW-103: Customise tells the truth for the Work tab\'s set (S12; A1-B1) — owr-s2-34: nothing waits for a wider sheet', () => {
  it('what is on screen is ticked; every other column is offered unticked; no column says "from a wider sheet"', () => {
    const base = sheetFor()
    expect(ticked(base)).toEqual(['number', 'subject', 'whereItIs', 'promised', 'urgency', 'newMessages', 'actions'])
    for (const id of ['picture', 'brand', 'status', 'waitingOn', 'deposit', 'shipped', 'priority', 'units', 'orderDate', 'supervisor', 'customerUrgency']) expect(ticked(base), id).not.toContain(id)
    // The sheet's picture LEADS (context.leading): after the six it is no longer the frame's always-shown leading column (WORK_ORDER).
    const leading = orderedByPreset(SHEET.map((column) => (column.colId === 'picture' ? { ...column, context: { leading: true } } : column)).map((column) => withPreset(column, workPreset(), false, label)), workPreset())
    expect(ticked(leading)).not.toContain('picture')
    expect(preferenceColumnsOf(toolColumnsOf(leading as readonly ColDef<unknown>[])).find((column) => column.key === 'picture')).not.toHaveProperty('alwaysShown')
    expect(Object.values(labels(base)).filter((text) => String(text).includes(' · from'))).toEqual([])
    expect(labels(base)).toMatchObject({ whereItIs: 'Where it is', urgency: 'Urgency', waitingOn: 'Waiting on', supervisor: 'Supervisor', status: 'Status' })
  })

  it('the preset says each column\'s truth to the list frame: on screen → not opt-in; anything else → opt-in (no list-frame change)', () => {
    const preset = workPreset()
    const facts = (colId: string, column: Partial<ColDef<OrderRow>> = {}) => {
      const out = withPreset({ colId, headerName: colId, ...column }, preset, false, label)
      return { hide: out.hide, optIn: (out.context as { optIn?: boolean }).optIn, toolLabel: (out.context as { toolLabel?: string }).toolLabel }
    }
    expect(facts('whereItIs', { hide: true, context: { optIn: true } })).toEqual({ hide: false, optIn: false, toolLabel: undefined })
    expect(facts('urgency', { hide: true, context: { optIn: true } })).toEqual({ hide: false, optIn: false, toolLabel: undefined })
    expect(facts('waitingOn', { hide: true, context: { optIn: true } })).toEqual({ hide: true, optIn: true, toolLabel: undefined })
    expect(facts('supervisor')).toEqual({ hide: true, optIn: true, toolLabel: undefined })
    expect(facts('brand')).toEqual({ hide: true, optIn: true, toolLabel: undefined })
    expect(facts('status')).toEqual({ hide: true, optIn: true, toolLabel: undefined })
    // What the column carried stays (the export's second fact, a Customise heading).
    const kept = withPreset({ colId: 'number', headerName: 'Number', context: { exportWith: [{ key: 'customerRef', label: 'Customer PO' }] } }, preset, false)
    expect(kept.context).toMatchObject({ optIn: false, exportWith: [{ key: 'customerRef', label: 'Customer PO' }] })
    // ⋯ is never governed; without a preset (Sales › Orders, Made to measure) a column is returned as it is.
    expect(withPreset({ colId: 'actions', context: { x: 1 } }, preset, false).context).toEqual({ x: 1 })
    const own = { colId: 'whereItIs', hide: true, context: { optIn: true } }
    expect(withPreset(own, null, false)).toBe(own)
    expect(MONEY_PRESET.later).toEqual({ picture: 'wider', promised: 'wider', paid: 'wider' }) // F-CW-104: they return from the `wide` room
    const frame = readFileSync(new URL('../../../../list-frame/tools/model.ts', import.meta.url), 'utf8')
    expect(frame).toContain("export const isOptIn = (column: ColDef<unknown>): boolean => contextOf(column).optIn === true")
  })

  it('a person\'s Customise wins: untick a column and it goes; tick Waiting on or Status and it shows, at this page\'s width for it', () => {
    const base = sheetFor()
    const tools = toolColumnsOf(base as readonly ColDef<unknown>[])
    const now = preferencesOf(tools, undefined)
    // Untick Promised.
    const without = layoutOfPreferences(tools, { ...now, visibleColumns: now.visibleColumns.filter((id) => id !== 'promised') })
    expect(onScreen(applyLayout(base, without))).toEqual(['number', 'subject', 'whereItIs', 'urgency', 'newMessages', 'actions'])
    // Tick Waiting on and Status (offered unticked): they show.
    const more = layoutOfPreferences(tools, { ...now, visibleColumns: [...now.visibleColumns, 'waitingOn', 'status'] })
    const shown = onScreen(applyLayout(base, more))
    for (const id of ['waitingOn', 'status']) expect(shown, id).toContain(id)
  })

  it('the words of the note in both languages (the Money set\'s three still say it)', () => {
    for (const locale of LOCALES) {
      const s = createTranslator(locale, messagesFor(locale, ['orders-sheet'])['orders-sheet']!)
      expect(s('customise.wider', { column: 'X' }), locale).toMatch(/^X · /)
      expect(s('customise.widest', { column: 'X' }), locale).toBe('customise.widest') // cw fx8: the second wording is gone with the sets
    }
    const it_ = createTranslator('it', messagesFor('it', ['orders-sheet'])['orders-sheet']!)
    expect([en('customise.wider', { column: 'Deposit' }), en('customise.wider', { column: 'Pieces' })]).toEqual(['Deposit · from a wider sheet', 'Pieces · from a wider sheet'])
    expect([it_('customise.wider', { column: 'Acconto' }), it_('customise.wider', { column: 'Capi' })]).toEqual(['Acconto · da un foglio più largo', 'Capi · da un foglio più largo'])
  })
})

describe('F-CW-103: the Work tab keeps its own browser layout (S12; A1-B2)', () => {
  const MODEL: MemoryToolsModel = { pageKey: ORDERS_LIST_KEY, locale: 'en', answer: { views: [], roleDefaultId: null, personalDefaultId: null, roles: [], allRoles: [], can: { save: true, manage: false, export: true }, exports: { formats: ['XLSX', 'CSV'] } }, jobs: [] }
  const ORDERS_LAYOUT = { columns: { order: ['picture', 'number', 'customer', 'brand', 'status', 'deposit'], hidden: [], pinned: [] } }

  it('a layout made on Sales › Orders does not touch the Work tab, and the other way round', () => {
    const store = memoryStore(MODEL)
    const page = memoryTransport(MODEL, store, 'party=p1&rows=all', () => undefined)
    const work = workLayoutTransport(page, ORDERS_LIST_KEY)
    page.writeLayout(ORDERS_LIST_KEY, ORDERS_LAYOUT)
    // The Work tab reads its own (none yet): the Orders page's columns are not switched on here.
    expect(work.readLayout(ORDERS_LIST_KEY)).toBeNull()
    expect(page.readLayout(ORDERS_LIST_KEY)).toEqual(ORDERS_LAYOUT)
    // The Work tab's own layout: kept under its own key, the Orders page's untouched.
    const own = { columns: { order: [], hidden: ['promised'], pinned: [] } }
    work.writeLayout(ORDERS_LIST_KEY, own)
    expect(work.readLayout(ORDERS_LIST_KEY)).toEqual(own)
    expect(store.layouts.get(WORK_LAYOUT_KEY)).toEqual(own)
    expect(page.readLayout(ORDERS_LIST_KEY)).toEqual(ORDERS_LAYOUT)
    expect(WORK_LAYOUT_KEY).toBe('sales.orders:customer-work')
    // Columns as built again: only the Work tab's layout goes.
    work.writeLayout(ORDERS_LIST_KEY, null)
    expect(work.readLayout(ORDERS_LIST_KEY)).toBeNull()
    expect(page.readLayout(ORDERS_LIST_KEY)).toEqual(ORDERS_LAYOUT)
  })

  it('only the layout key is mapped: saved views, exports, Pin to Today, the custom fields and the address pass through (one list key, one file source)', () => {
    const store = memoryStore(MODEL)
    const page = memoryTransport(MODEL, store, 'party=p1&rows=all', () => undefined)
    const work = workLayoutTransport(page, ORDERS_LIST_KEY)
    for (const name of ['pageKey', 'query', 'linked', 'goTo', 'clearLinked', 'viewLink', 'locale', 'listViews', 'createView', 'updateView', 'removeView', 'setPersonalDefault', 'startExport', 'readExport', 'listExports', 'download', 'copy', 'newKey', 'bulkPreview', 'bulkApply', 'pins', 'fields'] as const) expect(work[name], name).toBe(page[name])
    expect(work.pageKey).toBe('sales.orders')
    // Another list's layout on the page is not the tab's to move.
    work.writeLayout('sales.quotes', ORDERS_LAYOUT)
    expect(page.readLayout('sales.quotes')).toEqual(ORDERS_LAYOUT)
    expect(store.layouts.has(WORK_LAYOUT_KEY)).toBe(false)
  })

  it('the tab wraps ONLY its sheet in it (no change in the list frame); Sales › Orders and Made to measure keep the page\'s own', () => {
    const tab = readFileSync(new URL('./view/WorkTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('<WorkLayoutTools listKey={ORDERS_LIST_KEY}>')
    const wrapper = readFileSync(new URL('./work-layout.tsx', import.meta.url), 'utf8')
    expect(wrapper).toContain("from '../../../../list-frame/tools/transport'")
    expect(wrapper).toContain('<ListToolsContext.Provider value={transport}>{children}</ListToolsContext.Provider>')
    for (const page of ['../../orders/list/OrdersPage.tsx', '../../mtm/MtmPage.tsx']) expect(readFileSync(new URL(page, import.meta.url), 'utf8'), page).not.toContain('WorkLayoutTools')
  })
})

// ---- owr-s2-32 step 4 (look C-O10a "⋮ on 6 column heads"; prototype rec.js:184 ordersGrid `tr.heads`: plain words, no menu button) ----
// owr-s2-34 (pin moved to the new truth): the tab's set is the design's six in every room and on every view.
describe('owr-s2-32 step 4 — the Work tab’s column heads carry no menu button, as the design', () => {
  it('every column of the tab’s set draws its head plain (every room, every view); Customise’s extras keep theirs', () => {
    const preset = workPreset()
    for (const id of preset.shown) expect(withPreset({ colId: id, headerName: id, minWidth: 100 }, preset, false).suppressHeaderMenuButton, id).toBe(true)
    // a column a person adds from Customise keeps its button (its header wraps instead)
    expect(withPreset({ colId: 'customerUrgency', headerName: 'Customer urgency', minWidth: 120 }, preset, false).suppressHeaderMenuButton).toBeUndefined()
    expect(withPreset({ colId: 'waitingOn', headerName: 'Waiting on', minWidth: 120 }, preset, false).suppressHeaderMenuButton).toBeUndefined()
    expect(WORK_SET.every((id) => preset.plainHeads?.includes(id))).toBe(true)
  })
})
