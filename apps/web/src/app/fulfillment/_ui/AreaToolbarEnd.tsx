'use client'

/**
 * ISR v2 (P2 §1a, Addendum 1) — the right end of a Fulfillment area grid toolbar, in this order:
 *
 *   "Views: <name>"  ·  "Columns"  ·  "Export CSV"
 *
 *   <GridToolbar right={<AreaToolbarEnd views={gridState} columns={COLUMNS} defaultVisible={DEFAULT} visible={shown}
 *     onColumns={setShown} density={density} onDensity={setDensity} onExport={exportCsv} />} />
 *
 * Views  the DS `GridViewsMenu` on the page's `useGridState` (as on the Outbound Ship queue and Shipments pages).
 * Columns opens the DS `PreferencesModal`: which columns, in which order, and the density (DS `GridDensityToggle`, in
 *         the dialog, never in the toolbar). Density is a draft like the columns: Save applies both, Cancel neither.
 * Export the page's own CSV (held with a reason when there is nothing to export, as on the Outbound pages).
 *
 * Optional, in the same dialog and saved with Save like the columns (Replenishment board R03, R NEED 317):
 *   pageSize     the page-size choices (25 · 50 · 100 · 200)
 *   sticky       keep the first and the last column in view while the grid scrolls sideways
 *   autoRefresh  how often the list reads again: Live (the stream and the 30 s poll), 5 min or 15 min
 * Absent: not drawn (as before).
 */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { GridDensityToggle, GridViewsMenu, type GridDensityName, type GridViewsMenuProps } from '@/design-system/grid'
import { PREFERENCES_DEFAULTS, PreferencesModal, type PreferencesColumnSpec } from '@/design-system/patterns'
import { Button, SegmentedControl } from '@/design-system/primitives'

/** Auto-refresh: 0 = live (stream + 30 s poll), else minutes. */
export type AreaAutoRefresh = 0 | 5 | 15
const REFRESH_OPTIONS = [
  { value: '0', label: 'Live' }, { value: '5', label: '5 min' }, { value: '15', label: '15 min' },
]
/** What `useAreaLive`'s `intervalMs` is for an auto-refresh choice. */
export function autoRefreshMs(choice: AreaAutoRefresh): number {
  return choice === 0 ? 30_000 : choice * 60_000
}

/** What the trigger names when no saved view is applied. */
const NO_VIEW = 'Default view'

export interface AreaToolbarEndProps<TPage> {
  /** The page's `useGridState` (its views). */
  views: GridViewsMenuProps<TPage>['views']
  /** The person may not save views: the writing verbs stay in the menu, held with this reason. */
  viewsHeldReason?: string | null
  /** Every column the dialog lists, in their usual order. */
  columns: readonly PreferencesColumnSpec[]
  /** The columns "Reset" goes back to. */
  defaultVisible: readonly string[]
  /** The columns shown now, in order. */
  visible: readonly string[]
  onColumns: (visible: string[]) => void
  /** The names of the columns that wait here because the screen has no room for them: said on the button, never dropped in silence. */
  waiting?: readonly string[]
  density: GridDensityName
  onDensity: (density: GridDensityName) => void
  onExport: () => void
  /** Export cannot run now (e.g. "No rows to export"): held with this reason, never disabled. */
  exportHeldReason?: string | null
  pageSize?: { value: number; choices: readonly number[]; onChange: (size: number) => void }
  sticky?: { first: boolean; last: boolean; onChange: (sticky: { first: boolean; last: boolean }) => void }
  autoRefresh?: { value: AreaAutoRefresh; onChange: (value: AreaAutoRefresh) => void }
}

export function AreaToolbarEnd<TPage>({
  views, viewsHeldReason, columns, defaultVisible, visible, onColumns, density, onDensity, onExport, exportHeldReason,
  pageSize, sticky, autoRefresh, waiting = [],
}: AreaToolbarEndProps<TPage>) {
  const [open, setOpen] = useState(false)
  const [draftDensity, setDraftDensity] = useState(density)
  const [draftRefresh, setDraftRefresh] = useState<AreaAutoRefresh>(autoRefresh?.value ?? 0)
  const active = views.views.find((v) => v.id === views.activeId)
  return (
    <>
      <GridViewsMenu views={views} heldReason={viewsHeldReason ?? null} triggerLabel={`Views: ${active?.name ?? NO_VIEW}`} />
      <Button size="sm" title={waiting.length ? `No room on this screen for: ${waiting.join(', ')}` : undefined}
        aria-label={waiting.length ? `Columns, ${waiting.length} more: ${waiting.join(', ')}` : undefined}
        onClick={() => { setDraftDensity(density); setDraftRefresh(autoRefresh?.value ?? 0); setOpen(true) }}>{waiting.length ? `Columns +${waiting.length}` : 'Columns'}</Button>
      <Button size="sm" onClick={onExport} heldReason={exportHeldReason ?? null}><Download size={13} aria-hidden /> Export CSV</Button>
      <PreferencesModal
        open={open}
        onClose={() => setOpen(false)}
        title="Columns"
        allColumns={columns}
        defaultVisible={defaultVisible}
        value={{
          ...PREFERENCES_DEFAULTS,
          visibleColumns: [...visible],
          ...(pageSize ? { pageSize: pageSize.value } : {}),
          ...(sticky ? { stickyFirstColumn: sticky.first, stickyLastColumn: sticky.last } : {}),
        }}
        pageSizeChoices={pageSize ? [...pageSize.choices] : []}
        sortFieldOptions={[]}
        showSticky={!!sticky}
        workspaceSlot={(
          <>
            <fieldset className="nds-prefs-set">
              <legend>Density</legend>
              <GridDensityToggle value={draftDensity} onChange={setDraftDensity} />
            </fieldset>
            {autoRefresh && (
              <fieldset className="nds-prefs-set">
                <legend>Auto-refresh</legend>
                <SegmentedControl size="sm" ariaLabel="Auto-refresh" options={REFRESH_OPTIONS} value={String(draftRefresh)}
                  onChange={(v) => setDraftRefresh(Number(v) as AreaAutoRefresh)} />
              </fieldset>
            )}
          </>
        )}
        onConfirm={(next) => {
          onColumns(next.visibleColumns)
          if (draftDensity !== density) onDensity(draftDensity)
          if (pageSize && next.pageSize !== pageSize.value) pageSize.onChange(next.pageSize)
          if (sticky && (next.stickyFirstColumn !== sticky.first || next.stickyLastColumn !== sticky.last)) {
            sticky.onChange({ first: next.stickyFirstColumn, last: next.stickyLastColumn })
          }
          if (autoRefresh && draftRefresh !== autoRefresh.value) autoRefresh.onChange(draftRefresh)
        }}
      />
    </>
  )
}
