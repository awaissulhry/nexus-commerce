/**
 * Bulk operations DS-1 (2026-12-08) — the studio sheet's surface moves into the design system, and the studio must not
 * change. This renders the studio's surface for both scopes (Shared product and a channel), and for the loading,
 * held and failed states, and compares the markup with the files in `__snapshots__/`. Those files were written from
 * the surface as it was BEFORE the move (the first commit of the PR); the move must leave every byte as it was.
 *
 * The record drawer is a stub (it is the studio's own part, rendered where the surface puts it). The menus are closed,
 * so their items are captured separately and compared too.
 *
 * After the move the studio fills the surface's model as its adapters do: the Rows ▾ chips and the languages flag from
 * the studio's contexts, its `StudioDock` as the drawer and its `SheetFooterNote` as the footer note.
 */
import { createElement as h, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef, MenuProps } from '@/design-system/components'
import { SheetSurface, createSheetSaveStatusStore } from '@/design-system/grid'

import type { ViewChip } from '../types'

const state = vi.hoisted(() => ({ menus: [] as MenuItemDef[][], active: 'missing-required' as string | null }))

vi.mock('@/design-system/components/Menu', async importOriginal => {
  const actual = await importOriginal<typeof import('@/design-system/components/Menu')>()
  return { ...actual, Menu: (props: MenuProps) => { state.menus.push([...props.items]); return h(actual.Menu, props) } }
})
vi.mock('next/navigation', () => ({ usePathname: () => '/w/w1/products/p1/edit', useParams: () => ({ workspaceId: 'w1', id: 'p1' }) }))
vi.mock('../drawer/StudioDock', () => ({
  StudioDock: (p: { columns: readonly unknown[]; scope: { label: string } }) => h('aside', { 'data-stub': 'studio-dock', 'data-columns': p.columns.length }, p.scope.label),
}))

const CHIPS: ViewChip[] = [
  { id: 'missing-required', label: 'Missing required', tone: 'warning', count: { n: 3, unit: 'cells' }, cells: { byRow: { r1: ['name', 'brand'], r2: ['name'] } } },
  { id: 'needs-translation', label: 'Needs translation', tone: 'neutral', hideWhenZero: false, count: { n: 0, unit: 'cells' }, cells: { byRow: {} } },
  { id: 'ai-drafts', label: 'AI drafts', count: null, note: 'Not counted yet', cells: { byRow: {} } },
]

import { StudioDock } from '../drawer/StudioDock'
import { SheetFooterNote } from './SheetFooterNote'

const noop = () => undefined
const asyncNoop = async () => null

function columnsFixture() {
  return {
    gridState: {
      views: [{ id: 'v1', name: 'Prices', payload: { schema: 2, columns: [] }, isDefault: false }],
      activeId: 'v1', save: asyncNoop, apply: noop, remove: asyncNoop, rename: asyncNoop, duplicate: asyncNoop, setDefault: asyncNoop, clearDefault: asyncNoop,
    },
    presets: [{ id: 'all', label: 'All attributes', columns: [] }, { id: 'required', label: 'Required', columns: [] }],
    activePresetId: null,
    active: { kind: 'saved' },
    emptyLabel: 'My layout',
    activeCount: 12,
    myLayout: { count: 9 },
    applyMyLayout: noop,
    narrowToMatches: true,
    setNarrowToMatches: noop,
    onColumnMoved: noop,
    onColumnPinned: noop,
    onColumnResized: noop,
    onSortChanged: noop,
    headerClass: () => ['nds-sheet-group'],
    onDisplayedColumnsChanged: noop,
    onDragStarted: noop,
    onDragStopped: noop,
    applyPreset: noop,
    saveCurrentAs: asyncNoop,
    updateView: asyncNoop,
    describeView: () => null,
    density: 'compact',
    setDensity: noop,
    productType: { code: 'JACKET', label: 'Jacket' },
    viewColumnCount: () => 12,
  }
}

type Fixture = { scope: 'master' | 'channel'; loading?: boolean; switching?: boolean; reloading?: boolean; unavailable?: boolean }

function modelFixture(f: Fixture) {
  const saveStatus = createSheetSaveStatusStore(() => ({ pending: 0, saving: false, refused: 0, refusedRowIds: new Set<string>(), warned: 0, retryable: 0, offline: false }))
  const label = f.scope === 'master' ? 'Shared product · IT' : 'eBay · IT'
  return {
    scope: f.scope,
    loading: !!f.loading,
    switching: f.switching,
    reloading: f.reloading,
    unavailable: !!f.unavailable,
    backendMissing: false,
    errorLabel: 'the information sheet',
    errorMessage: null,
    retry: noop,
    columns: columnsFixture(),
    toolbar: {
      visible: 2, total: 3, selected: 0, search: 'JKT', onSearch: noop,
      descriptor: h('span', { className: 'fixture-descriptor' }, label),
      onCustomise: noop, onExport: noop, exportPurpose: f.scope === 'master' ? 'editing' : 'review', exportCounts: { view: 9, all: 40 },
      onImport: noop, onReload: noop, loading: !!f.loading, unavailable: !!f.unavailable,
      overflow: [{ id: 'formula-history', label: 'Formula history…', onSelect: noop }],
      status: [{ tone: 'info', label: 'Loading languages…', detail: 'The sheet keeps the languages it shows.' }],
      absent: f.scope === 'channel' ? [{ control: 'import', reason: 'Import works on the Shared product.' }] : undefined,
    },
    toolbarExtra: h('span', { className: 'fixture-toolbar-extra' }, 'extra'),
    saveStatus,
    status: { rows: 2 },
    footerNote: { layoutRecovery: null, showRefusedOnly: false, onToggleRefused: noop, onRetry: noop },
    footerBefore: h('div', { className: 'fixture-footer-before' }, 'before'),
    footerStart: h('button', { type: 'button', className: 'fixture-footer-start' }, 'Add rows'),
    footerLead: h('span', { className: 'fixture-footer-lead' }, 'lead'),
    footerExtra: h('span', { className: 'fixture-footer-extra' }, 'extra'),
    notice: h('div', { className: 'fixture-notice' }, 'notice'),
    grid: {
      rowData: [{ id: 'r1', sku: 'JKT-1' }, { id: 'r2', sku: 'JKT-1-S' }],
      columnDefs: [{ field: 'sku', headerName: 'SKU' }, { field: 'name', headerName: 'Title' }],
      getRowId: (p: { data: { id: string } }) => p.data.id,
      getDataPath: (row: { id: string }) => [row.id],
      groupDefaultExpanded: -1,
    },
    gridOverlay: h('div', { className: 'fixture-grid-overlay' }, 'overlay'),
    drawer: { resolveRow: () => null, columns: [{ key: 'name' }], scope: { label }, loading: false, error: null, onWrite: asyncNoop, onRevealCell: noop },
    preferences: null,
    before: h('div', { className: 'fixture-before' }, 'before'),
    afterGrid: h('div', { className: 'fixture-after-grid' }, 'after grid'),
    beforePreferences: h('div', { className: 'fixture-before-preferences' }, 'before preferences'),
    afterPreferences: h('div', { className: 'fixture-after-preferences' }, 'after preferences'),
    after: h('div', { className: 'fixture-after' }, 'after'),
  }
}

/** The studio's surface, as the studio renders it: its adapters fill the chips, the languages flag, the drawer and the note. */
function renderStudioSurface(f: Fixture): string {
  const { drawer, footerNote, ...model } = modelFixture(f)
  return renderToStaticMarkup(h(SheetSurface as never, {
    ...model,
    chips: { list: CHIPS, activeId: state.active, onToggle: () => undefined },
    languagesView: ['it', 'en'].length > 1,
    drawer: drawer && h(StudioDock as never, drawer as never),
    footerNote: h(SheetFooterNote, { ...footerNote, source: model.saveStatus }),
  } as never))
}

const text = (node: ReactNode): string | null => node == null ? null : isValidElement(node) ? renderToStaticMarkup(node) : String(node)
const menuItems = () => state.menus.map(items => items.map(i => ({ id: i.id, label: text(i.label as ReactNode), description: text(i.description as ReactNode), title: i.title ?? null, disabled: !!i.disabled, checked: i.checked ?? null, separator: !!i.separator })))

const CASES: Array<[string, Fixture]> = [
  ['master', { scope: 'master' }],
  ['channel', { scope: 'channel' }],
  ['channel-switching', { scope: 'channel', switching: true }],
  ['master-loading', { scope: 'master', loading: true }],
  ['master-reloading', { scope: 'master', loading: true, reloading: true }],
  ['channel-unavailable', { scope: 'channel', unavailable: true }],
]

describe('the studio sheet surface renders the same markup after it moved into the design system', () => {
  it.each(CASES)('%s', async (name, fixture) => {
    state.menus = []
    const html = renderStudioSurface(fixture)
    await expect(html).toMatchFileSnapshot(`./__snapshots__/sheet-surface.${name}.html`)
    await expect(JSON.stringify(menuItems(), null, 2)).toMatchFileSnapshot(`./__snapshots__/sheet-surface.${name}.menus.json`)
  })

  it('no filter on: the Rows menu names All rows', async () => {
    state.menus = []
    state.active = null
    try {
      const html = renderStudioSurface({ scope: 'master' })
      await expect(html).toMatchFileSnapshot('./__snapshots__/sheet-surface.master-no-filter.html')
    } finally {
      state.active = 'missing-required'
    }
  })
})
