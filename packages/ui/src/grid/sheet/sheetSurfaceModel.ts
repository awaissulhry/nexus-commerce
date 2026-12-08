import type { ReactNode } from 'react'
import type { PreferencesModalProps } from '../../patterns/PreferencesModal'
import type { GridDensityName } from '../../tokens/grid'
import type { GroupHeaderClassParams } from '../columns/groupTone'
import type { GridStateApi } from '../hooks/useGridState'
import type { SavedGridView } from '../hooks/useGridViews'
import type { GridSheetStatusProps } from '../hosts/GridSheet'
import type { NexusGridProps } from '../NexusGrid'
import type { GridViewPreset } from '../views/presets'
import type { FindReplaceCap, FindReplaceTarget } from './findReplaceModel'
import type { SheetFamilyPagerProps } from './SheetFamilyPager'
import type { SheetCellChange } from './sheetUndo'
import type { SheetToolbarProps } from './SheetToolbar'
import type { SheetSaveStatusStore } from './sheetSaveStatusStore'
import type { ViewChip } from './viewChips'

/**
 * What the surface reads from the host's column state: the views, the layout memory and the header events. The
 * product studio fills it with `useSheetColumns`; any host with the same powers can.
 */
export interface SheetSurfaceColumns<TPage> {
  gridState: GridStateApi<TPage>
  presets: readonly GridViewPreset[]
  activePresetId: string | null
  applyPreset: (preset: GridViewPreset) => void
  /** Which kind of column set is on: `custom` is the person's own layout ("My layout"). */
  active: { kind: string }
  /** What the views menu calls the screen when neither a preset nor a saved view is on: "My layout". */
  emptyLabel: string
  /** Attributes on screen in the active view — the Columns trigger's number. */
  activeCount: number | null
  myLayout: { count: number } | null
  applyMyLayout: () => void
  /** While a row filter is on, show only the columns with matches. */
  narrowToMatches: boolean
  setNarrowToMatches: (on: boolean) => void
  saveCurrentAs: (name: string) => Promise<unknown>
  updateView: (view: SavedGridView<TPage>) => Promise<unknown>
  describeView: (view: SavedGridView<TPage>) => { note?: string; title?: string } | null
  productType: { code: string; label: string } | null
  viewColumnCount: (view: SavedGridView<TPage>) => number | null
  /** The sheet's row height. A view that carries one sets it; so does the toolbar. */
  density: GridDensityName
  setDensity: (density: GridDensityName) => void
  /** A column name's group classes (tint, indent, the group's edge). */
  headerClass: (params: GroupHeaderClassParams) => string[]
  /** Redraw the header so its colours follow the columns. */
  onDisplayedColumnsChanged: () => void
  onDragStarted: () => void
  onDragStopped: () => void
  /** A header drag, a pin, a width or a sort the person changes is kept in their saved layout. */
  onColumnMoved: (event: { finished?: boolean; source?: string; column?: { getColId: () => string } | null }) => void
  onColumnPinned: (event: { source?: string }) => void
  onColumnResized: (event: { finished?: boolean; source?: string }) => void
  onSortChanged: (event: { source?: string }) => void
}

/** The Rows ▾ filters: the host keeps the list (already filtered by `isViewChipVisible`) and which one is on. */
export interface SheetSurfaceChips {
  list: readonly ViewChip[]
  activeId: string | null
  onToggle: (id: string | null) => void
}

/**
 * Find and replace in the sheet's titles (Bulk operations DS-5, contract C1). The surface opens the panel from ⋯, reads the
 * cells from the grid and shows the review; the host says which title columns, how a row and a column are named, and
 * writes the changes as ONE operation (one save, one ⌘Z — the studio's `useSheetUndo().operation`).
 */
export interface SheetFindReplace<Row> {
  apply(changes: SheetCellChange[]): void
  /** "Title · IT", then "All languages on screen" when several are. */
  targets: readonly FindReplaceTarget[]
  /** The row as the person knows it: its SKU. */
  rowLabel(row: Row): string
  /** A column's name in the review ("Title · EN") and its channel limit, if any. */
  column(colId: string): { label: string; cap?: FindReplaceCap | null }
  /** Controlled open state, for a host that opens it from its own button too (the bulk page's "Find and replace…"). */
  open?: boolean
  onOpenChange?(open: boolean): void
}

type CommonToolbarProps = 'views' | 'presets' | 'activePresetId' | 'languagesView' | 'onApplyPreset'
  | 'viewsEmptyLabel' | 'onSaveCurrentView' | 'onUpdateCurrentView' | 'describeView'
  | 'chips' | 'activeChipId' | 'onChipToggle' | 'density' | 'onDensity'
  | 'activeCount' | 'myLayout' | 'myLayoutActive' | 'onApplyMyLayout' | 'narrowToMatches' | 'onNarrowToMatches'
  | 'saveStatus' | 'families' | 'onFindReplace' | 'findReplaceOpen'

/**
 * Contract C1 (Bulk operations, 2026-12-08). A host (the product studio's Shared product and channel adapters, the
 * Bulk operations sheet) supplies the data and its own actions; `SheetSurface` owns the UI.
 */
export interface SheetSurfaceModel<Row, Page> {
  scope: 'master' | 'channel'
  loading: boolean
  /** Only the languages changed and the new read is on its way: the last sheet stays on screen, dimmed and held. */
  switching?: boolean
  /**
   * `loading`, and it is a re-read of the rows on screen (a Reload, "changed elsewhere — refresh"): the grid keeps them
   * under the engine's loading veil and the footer stays (grid audit F8). Every hold on `loading` still holds.
   */
  reloading?: boolean
  unavailable: boolean
  backendMissing: boolean
  errorLabel: string
  errorMessage?: string | null
  retry: () => void
  columns: SheetSurfaceColumns<Page>
  toolbar: Omit<SheetToolbarProps<Page>, CommonToolbarProps>
  toolbarExtra?: ReactNode
  saveStatus: SheetSaveStatusStore
  status: Omit<GridSheetStatusProps, 'pending' | 'saving' | 'refused' | 'warned' | 'lastSavedAt' | 'source'>
  /** The Rows ▾ filters. */
  chips: SheetSurfaceChips
  /** Two or more content languages are on: the language filters lead the Rows menu. */
  languagesView: boolean
  /** The footer's note slot (the studio renders its `SheetFooterNote` here). */
  footerNote: ReactNode
  footerBefore?: ReactNode
  /** The status strip's START slot, bottom left before the row count: Add rows. */
  footerStart?: ReactNode
  /** Rendered inside the status strip BEFORE the note slot — the channel scope's cross-channel notice sat there. */
  footerLead?: ReactNode
  footerExtra?: ReactNode
  /**
   * A sheet that pages by family (Bulk operations DS-4): the family pager, its own bar between the grid and the status
   * strip, held while a save is on its way. With it the toolbar counts the families on screen and ⋯ can open or close
   * them all. The studio's one-family sheet has none.
   */
  pager?: SheetFamilyPagerProps
  /** Find and replace in the titles (DS-5): the ⋯ item, the panel under the bar and its review. */
  findReplace?: SheetFindReplace<Row>
  notice?: ReactNode
  grid: Omit<NexusGridProps<Row>, 'fill' | 'rows' | 'treeData' | 'groupHeaderHeight'>
  gridOverlay?: ReactNode
  /** The record drawer, or `null` for a sheet that has none. The channel scope draws it beside the grid. */
  drawer: ReactNode | null
  preferences: PreferencesModalProps | null
  before?: ReactNode
  afterGrid?: ReactNode
  beforePreferences?: ReactNode
  afterPreferences?: ReactNode
  after?: ReactNode
}
