'use client'

import { useMemo, useState } from 'react'

import {
  GridSheetNote, SHEET_SHORTCUT_HINT, SheetSurface, createSheetSaveStatusStore, isViewChipVisible,
  type ColDef, type GridStateApi, type GridViewPreset, type SavedGridView, type SheetSurfaceColumns, type ViewChip,
} from '@/design-system/grid'
import type { GridDensityName } from '@/design-system/tokens/grid'

/**
 * The product sheet surface (Bulk operations DS-1, 2026-12-08) — the one renderer of the product studio's Information
 * sheet and of Bulk operations. The host fills `SheetSurfaceModel`: the rows and columns, the toolbar's verbs, the
 * Rows ▾ filters (`chips`), the footer note and an optional drawer. In-memory only: nothing here reaches the server.
 *
 * Verify in light and dark, at 1280 and 390 px: Columns ▾ names the view and its count; Rows ▾ names the filter on with
 * its count and a ✕ that clears it; Import is absent with its reason in ⋯; the row height control folds into ⋯ when
 * the bar is narrow. Keyboard: Tab reaches search, Columns, Rows, the row height, Customise and ⋯.
 *
 * DS-4 (2026-12-08): this sheet pages by family — the count reads "2 families · 5 rows", ⋯ offers Open all families ·
 * Close all families, the family pager sits between the grid and the status strip, and the search is the server kind
 * (it searches after typing stops; here it filters the two families in memory).
 *
 * DS-5 (2026-12-08): ⋯ → Find and replace… opens the panel under the bar. Find "Demo", replace "Sample": the review marks
 * the words, flags a title over the sample 24-character limit and keeps it out unless "Include it" is ticked; Replace
 * writes the titles here (in memory; the studio writes them as one save and one ⌘Z). Esc closes the panel.
 */
interface SampleRow { id: string; parentId: string | null; sku: string; name: string; price: number }

const ROWS: SampleRow[] = [
  { id: 'p1', parentId: null, sku: 'DEMO-JACKET', name: 'Demo jacket', price: 189 },
  { id: 'p1-s', parentId: 'p1', sku: 'DEMO-JACKET-S', name: 'Demo jacket S', price: 189 },
  { id: 'p1-m', parentId: 'p1', sku: 'DEMO-JACKET-M', name: 'Demo jacket M', price: 189 },
  { id: 'p2', parentId: null, sku: 'DEMO-GLOVES', name: 'Demo gloves', price: 49 },
  { id: 'p2-l', parentId: 'p2', sku: 'DEMO-GLOVES-L', name: '', price: 49 },
]
const COLUMNS: ColDef<SampleRow>[] = [
  { colId: 'name', headerName: 'Title', field: 'name', flex: 1, minWidth: 180, editable: true },
  { colId: 'price', headerName: 'Base price', field: 'price', width: 120 },
]
const AUTO_GROUP: ColDef<SampleRow> = { headerName: 'Product', field: 'sku', minWidth: 220, pinned: 'left' }
const PRESETS: GridViewPreset[] = [{ id: 'all', label: 'All attributes', columns: ['name', 'price'] }, { id: 'required', label: 'Required', columns: ['name'] }]
const CHIPS: ViewChip[] = [
  { id: 'missing-required', label: 'Missing required', tone: 'warning', count: { n: 1, unit: 'cells' }, cells: { byRow: { 'p2-l': ['name'] } } },
  { id: 'ai-drafts', label: 'AI drafts', count: null, note: 'Not counted yet', cells: { byRow: {} } },
]
const noop = () => undefined
const getRowId = (p: { data: SampleRow }) => p.data.id
const getDataPath = (row: SampleRow) => (row.parentId ? [row.parentId, row.id] : [row.id])

export function SheetSurfaceExample() {
  const [data, setData] = useState(ROWS)
  const [search, setSearch] = useState('')
  const [activeChip, setActiveChip] = useState<string | null>(null)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const [activePresetId, setActivePresetId] = useState<string | null>('all')
  const saveStatus = useMemo(() => createSheetSaveStatusStore(() => ({ pending: 0, saving: false, refused: 0, refusedRowIds: new Set<string>(), warned: 0, retryable: 0, offline: false })), [])
  const views = useMemo(() => ({
    views: [] as SavedGridView<null>[], activeId: null,
    apply: noop, save: async () => null, rename: async () => {}, duplicate: async () => null, setDefault: async () => {}, clearDefault: async () => {}, remove: async () => {},
  }) as unknown as GridStateApi<null>, [])
  const columns = useMemo<SheetSurfaceColumns<null>>(() => ({
    gridState: views, presets: PRESETS, activePresetId, applyPreset: (p) => setActivePresetId(p.id),
    active: { kind: 'preset' }, emptyLabel: 'My layout', activeCount: PRESETS.find((p) => p.id === activePresetId)?.columns.length ?? null,
    myLayout: null, applyMyLayout: noop, narrowToMatches: false, setNarrowToMatches: noop,
    saveCurrentAs: async () => null, updateView: async () => null, describeView: () => null, productType: null, viewColumnCount: () => null,
    density, setDensity, headerClass: () => [], onDisplayedColumnsChanged: noop, onDragStarted: noop, onDragStopped: noop,
    onColumnMoved: noop, onColumnPinned: noop, onColumnResized: noop, onSortChanged: noop,
  }), [views, activePresetId, density])
  const active = CHIPS.find((c) => c.id === activeChip) ?? null
  const rows = data.filter((r) => (!search || r.sku.toLowerCase().includes(search.toLowerCase())) && (!active || (active.cells.byRow[r.id]?.length ?? 0) > 0))
  return (
    <div id="sheet-surface-example" style={{ height: 360, display: 'flex', flexDirection: 'column' }}>
      <SheetSurface<SampleRow, null>
        scope="master"
        loading={false}
        unavailable={false}
        backendMissing={false}
        errorLabel="the sample sheet"
        retry={noop}
        columns={columns}
        toolbar={{
          visible: rows.length, total: ROWS.length, selected: 0, search, onSearch: setSearch, searchMode: 'server', onReload: noop,
          absent: [{ control: 'import', reason: 'Import a file on Catalog transfer' }],
        }}
        saveStatus={saveStatus}
        status={{ rows: rows.length }}
        pager={{ page: 1, pageCount: 1, pageSize: 25, families: new Set(rows.map((r) => r.parentId ?? r.id)).size, onPage: noop, onPageSize: noop }}
        chips={{ list: CHIPS.filter((c) => isViewChipVisible(c, activeChip)), activeId: activeChip, onToggle: setActiveChip }}
        languagesView={false}
        footerNote={<GridSheetNote kind="hint">{SHEET_SHORTCUT_HINT}</GridSheetNote>}
        grid={{ rowData: rows, columnDefs: COLUMNS, autoGroupColumnDef: AUTO_GROUP, getRowId, getDataPath, groupDefaultExpanded: -1 }}
        findReplace={{
          targets: [{ id: 'title', label: 'Title · EN', colIds: ['name'] }],
          rowLabel: (row) => row.sku,
          column: () => ({ label: 'Title · EN', cap: { max: 24, from: 'the sample channel' } }),
          apply: (changes) => setData((list) => list.map((row) => {
            const change = changes.find((c) => c.rowId === row.id && c.colId === 'name')
            return change ? { ...row, name: String(change.after) } : row
          })),
        }}
        drawer={null}
        preferences={null}
      />
    </div>
  )
}
