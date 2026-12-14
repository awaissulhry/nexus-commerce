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
 */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { GridDensityToggle, GridViewsMenu, type GridDensityName, type GridViewsMenuProps } from '@/design-system/grid'
import { PREFERENCES_DEFAULTS, PreferencesModal, type PreferencesColumnSpec } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'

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
  density: GridDensityName
  onDensity: (density: GridDensityName) => void
  onExport: () => void
  /** Export cannot run now (e.g. "No rows to export"): held with this reason, never disabled. */
  exportHeldReason?: string | null
}

export function AreaToolbarEnd<TPage>({
  views, viewsHeldReason, columns, defaultVisible, visible, onColumns, density, onDensity, onExport, exportHeldReason,
}: AreaToolbarEndProps<TPage>) {
  const [open, setOpen] = useState(false)
  const [draftDensity, setDraftDensity] = useState(density)
  const active = views.views.find((v) => v.id === views.activeId)
  return (
    <>
      <GridViewsMenu views={views} heldReason={viewsHeldReason ?? null} triggerLabel={`Views: ${active?.name ?? NO_VIEW}`} />
      <Button size="sm" onClick={() => { setDraftDensity(density); setOpen(true) }}>Columns</Button>
      <Button size="sm" onClick={onExport} heldReason={exportHeldReason ?? null}><Download size={13} aria-hidden /> Export CSV</Button>
      <PreferencesModal
        open={open}
        onClose={() => setOpen(false)}
        title="Columns"
        allColumns={columns}
        defaultVisible={defaultVisible}
        value={{ ...PREFERENCES_DEFAULTS, visibleColumns: [...visible] }}
        pageSizeChoices={[]}
        sortFieldOptions={[]}
        showSticky={false}
        workspaceSlot={(
          <fieldset className="nds-prefs-set">
            <legend>Density</legend>
            <GridDensityToggle value={draftDensity} onChange={setDraftDensity} />
          </fieldset>
        )}
        onConfirm={(next) => {
          onColumns(next.visibleColumns)
          if (draftDensity !== density) onDensity(draftDensity)
        }}
      />
    </>
  )
}
