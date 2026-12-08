'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import type { GridApi, GridReadyEvent, IRowNode } from 'ag-grid-community'
import { PreferencesModal } from '../../patterns/PreferencesModal'
import { TooltipPortalProvider } from '../../primitives/Tooltip'
import { gridGeometry } from '../../tokens/grid'
import { withGroupHeaderClass } from '../columns/groupTone'
import { GridSheet, GridSheetStatus, SHEET_GRID_OPTIONS } from '../hosts/GridSheet'
import { NexusGrid } from '../NexusGrid'
import { familyRootCount } from './familyExpansion'
import { FindReplacePanel, type FindReplaceRows } from './FindReplacePanel'
import type { FindReplaceCell } from './findReplaceModel'
import { SheetFamilyPager } from './SheetFamilyPager'
import { SheetToolbar } from './SheetToolbar'
import { SheetLoadError } from './SheetLoadError'
import { SHEET_STATE_OVERLAYS } from './sheetGridStates'
import type { SheetSurfaceModel } from './sheetSurfaceModel'
import './sheet-surface.css'

/**
 * The one product sheet renderer: the product studio's Shared product and every channel, and Bulk operations
 * (Bulk operations DS-1, 2026-12-08 — moved from the studio's `ProductSheetSurface`; the studio's chips, languages,
 * drawer and footer note now arrive through the model).
 */
export function SheetSurface<Row, Page>(model: SheetSurfaceModel<Row, Page>) {
  const columns = model.columns
  const channel = model.scope === 'channel'
  /* 2026-10-01 — every column name wears its group's colour (`sheetGroups.ts`); a def's own header class is kept. */
  const sourceDefs = model.grid.columnDefs
  // A def's width is the column's default only — the engine's rule for every grid now (`grid/columns/columnWidths.ts`):
  // the operator's (and the saved layout's) width survives a rebuild.
  const columnDefs = useMemo(() => sourceDefs && withGroupHeaderClass(sourceDefs, columns.headerClass), [sourceDefs, columns.headerClass])
  const ownDisplayedChanged = model.grid.onDisplayedColumnsChanged
  const redrawOnChange = columns.onDisplayedColumnsChanged
  const onDisplayedColumnsChanged = useCallback((event: Parameters<NonNullable<typeof ownDisplayedChanged>>[0]) => {
    ownDisplayedChanged?.(event)
    redrawOnChange()
  }, [ownDisplayedChanged, redrawOnChange])
  /* 2026-10-01 — a width or sort the operator changes is kept in their saved layout (`useSheetColumns`). */
  const ownResized = model.grid.onColumnResized
  const keepResized = columns.onColumnResized
  const onColumnResized = useCallback((event: Parameters<NonNullable<typeof ownResized>>[0]) => {
    ownResized?.(event)
    keepResized(event)
  }, [ownResized, keepResized])
  /* Bulk operations DS-4 — the grid's api, for Open all families · Close all families (a sheet with a pager). */
  const apiRef = useRef<GridApi<Row> | null>(null)
  const ownGridReady = model.grid.onGridReady
  const onGridReady = useCallback((event: GridReadyEvent<Row>) => {
    apiRef.current = event.api
    ownGridReady?.(event)
  }, [ownGridReady])
  const sourceRows = model.grid.rowData
  const getDataPath = model.grid.getDataPath
  const familyCount = useMemo(() => model.pager ? familyRootCount(sourceRows, getDataPath) : 0, [model.pager, sourceRows, getDataPath])
  const families = model.pager ? {
    count: familyCount,
    onOpenAll: () => { const api = apiRef.current; if (api && !api.isDestroyed()) api.expandAll() },
    onCloseAll: () => { const api = apiRef.current; if (api && !api.isDestroyed()) api.collapseAll() },
  } : undefined
  /* Bulk operations DS-5 — find and replace in the titles: the panel opens under the bar (from ⋯, or the host's own
     button when it controls `open`), reads the cells from the grid and hands the host ONE set of changes. */
  const findReplace = model.findReplace
  const [ownFindOpen, setOwnFindOpen] = useState(false)
  const findOpen = findReplace ? findReplace.open ?? ownFindOpen : false
  const setFindOpen = (open: boolean) => { if (findReplace?.onOpenChange) findReplace.onOpenChange(open); else setOwnFindOpen(open) }
  const readCells = (colIds: readonly string[], rows: FindReplaceRows['id']): FindReplaceCell[] => {
    const api = apiRef.current
    if (!findReplace || !api || api.isDestroyed()) return []
    const nodes: IRowNode<Row>[] = []
    if (rows === 'ticked') nodes.push(...api.getSelectedNodes())
    else api.forEachNode((node) => { nodes.push(node) })
    const cells: FindReplaceCell[] = []
    for (const node of nodes) {
      if (!node.data || node.id == null) continue
      for (const colId of colIds) {
        const column = api.getColumn(colId)
        const value = column ? api.getCellValue({ rowNode: node, colKey: colId }) : null
        if (!column || typeof value !== 'string' || !value) continue
        const facts = findReplace.column(colId)
        cells.push({ rowId: node.id, colId, where: findReplace.rowLabel(node.data), what: facts.label, value, editable: column.isCellEditable(node), cap: facts.cap ?? null })
      }
    }
    return cells
  }
  const ticked = model.toolbar.selected
  const findRows: FindReplaceRows[] = [
    ...(ticked > 0 ? [{ id: 'ticked' as const, label: `Ticked rows · ${ticked.toLocaleString('en')}`, words: `${ticked.toLocaleString('en')} ticked ${ticked === 1 ? 'row' : 'rows'}` }] : []),
    model.pager
      ? { id: 'all', label: `This page · ${familyCount.toLocaleString('en')} ${familyCount === 1 ? 'product' : 'products'}`, words: 'this page' }
      : { id: 'all', label: `All rows · ${(sourceRows?.length ?? 0).toLocaleString('en')}`, words: 'every row of this sheet' },
  ]
  const ownSortChanged = model.grid.onSortChanged
  const keepSort = columns.onSortChanged
  const onSortChanged = useCallback((event: Parameters<NonNullable<typeof ownSortChanged>>[0]) => {
    ownSortChanged?.(event)
    keepSort(event)
  }, [ownSortChanged, keepSort])
  /* 2026-09-26 — an EDITING grid: an empty cell is a value nobody entered, so it draws nothing
     (`emptyCells="blank"`; a cell that does not apply carries the engine's hatch instead). */
  /* 2026-09-27 — while only the languages change, the last sheet stays on screen: dimmed, and `inert`, so no edit can
     land in a language that is about to be replaced. The wrapper is always there (it is `display: contents`), so the
     grid is never remounted when it turns on or off. */
  const grid = <div className={`nds-sheet-hold${model.switching ? ' is-held' : ''}`} inert={model.switching || undefined} aria-busy={model.switching || undefined}><NexusGrid<Row>
    {...SHEET_GRID_OPTIONS}
    {...SHEET_STATE_OVERLAYS}
    {...model.grid}
    reloading={model.reloading}
    columnDefs={columnDefs}
    /* The header keeps a cell's classes until it is redrawn; these redraw it so the group colours follow the columns. */
    onDisplayedColumnsChanged={onDisplayedColumnsChanged}
    onColumnResized={onColumnResized}
    onSortChanged={onSortChanged}
    onGridReady={onGridReady}
    onDragStarted={columns.onDragStarted}
    onDragStopped={columns.onDragStopped}
    fill
    rows="media-line"
    emptyCells="blank"
    treeData
    /* The VIEW owns the column order (`useSheetColumns` applies it). Without this, AG reverts to the columnDefs order
       whenever they are rebuilt — a progress refresh, a readiness read — and the variation theme slid behind the
       identity fields (measured 2026-09-27 after a scope round trip). */
    maintainColumnOrder
    /* A header drag is kept like a Customise Save (`useSheetColumns.onColumnMoved`). */
    onColumnMoved={columns.onColumnMoved}
    onColumnPinned={columns.onColumnPinned}
    /* The sheet's locks freeze a column at the LEFT; a right pin could not be kept, so it is not offered. */
    pinSides="left"
    groupHeaderHeight={gridGeometry.stripH}
  /></div>
  const drawer = model.drawer
  const preferences = <>
    {model.beforePreferences}
    {model.preferences && <PreferencesModal {...model.preferences} />}
    {model.afterPreferences}
  </>
  return <>
    {model.before}
    {/* The row height is the operator's (toolbar, or a saved view). `GridSheet` provides it to the rows,
        the thumbnails and the loading skeleton alike; its own default is Compact, and so is ours. */}
    <GridSheet
      density={columns.density}
      toolbar={<><SheetToolbar
        {...model.toolbar}
        saveStatus={model.saveStatus}
        views={columns.gridState}
        presets={columns.presets}
        activePresetId={columns.activePresetId}
        languagesView={model.languagesView}
        onApplyPreset={columns.applyPreset}
        viewsEmptyLabel={columns.emptyLabel}
        activeCount={columns.activeCount}
        myLayout={columns.myLayout}
        myLayoutActive={columns.active.kind === 'custom'}
        onApplyMyLayout={columns.applyMyLayout}
        narrowToMatches={columns.narrowToMatches}
        onNarrowToMatches={columns.setNarrowToMatches}
        onSaveCurrentView={columns.saveCurrentAs}
        onUpdateCurrentView={columns.updateView}
        describeView={columns.describeView}
        productType={columns.productType}
        viewColumnCount={columns.viewColumnCount}
        density={columns.density}
        onDensity={columns.setDensity}
        chips={model.chips.list}
        activeChipId={model.chips.activeId}
        onChipToggle={model.chips.onToggle}
        families={families}
        onFindReplace={findReplace ? () => setFindOpen(!findOpen) : undefined}
        findReplaceOpen={findOpen}
      />{model.toolbarExtra}{findReplace && findOpen && <FindReplacePanel
        targets={findReplace.targets}
        rows={findRows}
        readCells={readCells}
        scope={model.scope}
        onApply={(changes) => findReplace.apply(changes)}
        onClose={() => setFindOpen(false)}
      />}</>}
      footer={(!model.loading || model.reloading) && !model.unavailable && <>
        {model.footerBefore}
        {model.pager && <SheetFamilyPager {...model.pager} saveStatus={model.saveStatus} />}
        <GridSheetStatus {...model.status} source={model.saveStatus} start={model.footerStart}>
          {model.footerLead}
          {model.footerNote}
          {model.footerExtra}
        </GridSheetStatus>
      </>}
    >
      {model.unavailable ? <SheetLoadError label={model.errorLabel} message={model.errorMessage} unavailable={model.backendMissing} onRetry={model.retry} /> : <>
        {model.notice}
        {channel ? <>
          {drawer}
          <div className="cs-sheet-body">
            <TooltipPortalProvider disabled>{grid}</TooltipPortalProvider>
            {model.gridOverlay}
          </div>
          {model.afterGrid}
          {preferences}
        </> : grid}
      </>}
    </GridSheet>
    {!channel && <>{model.afterGrid}{drawer}{preferences}</>}
    {model.after}
  </>
}
