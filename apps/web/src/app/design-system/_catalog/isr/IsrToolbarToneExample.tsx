'use client'

import { useState } from 'react'
import { Search } from 'lucide-react'
import { GridSearchSlot, NexusGrid, type ColDef } from '@/design-system/grid'
import { SummaryTable } from '@/design-system/components'
import { FilterBar, type FilterDimension } from '@/design-system/patterns'
import { Input } from '@/design-system/primitives'

/*
 * 2026-12-14 — ISR v2 W0-7: the "More filters" fold (`FilterBar more`, boards I01–I04), the compact search slot
 * (`GridSearchSlot compact`), the grid's row tone (`NexusGrid rowTone`, board R01) and SummaryTable row tones (board S03).
 * Verify: the toolbar stays on one line at 1440; More filters opens a dialog (Clear these · Done), shows "More filters: 2"
 * when two are set, Backspace on it clears them; the held one shows a lock and says why; the family row sits on the sunken
 * ground and the draft row is muted; the totals row has a rule above it. Light and dark, 1440 and 390.
 */
interface Row { id: string; product: string; suggested: number; tone: 'group' | 'dim' | null }
const ROWS: Row[] = [
  { id: 'f', product: 'GALE jacket (family)', suggested: 48, tone: 'group' },
  { id: 'm', product: 'GALE jacket · M', suggested: 24, tone: null },
  { id: 'l', product: 'GALE jacket · L · on PO-2655', suggested: 24, tone: 'dim' },
]
const COLS: ColDef<Row>[] = [
  { field: 'product', headerName: 'Product', flex: 1 },
  { field: 'suggested', headerName: 'Suggested', width: 130 },
]
/** Stable across renders (check-grid-option-identity). */
const rowId = (p: { data: Row }) => p.data.id
const OPTS = [{ value: 'it', label: 'Riccione' }, { value: 'de', label: 'Berlin' }]

export function IsrToolbarToneExample() {
  const [type, setType] = useState<string[]>([])
  const [wh, setWh] = useState<string[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const dims: FilterDimension[] = [{ key: 'type', label: 'Type', kind: 'multiselect', options: [{ value: 'sup', label: 'Supplier' }, { value: 'tr', label: 'Transfer' }], value: type, onChange: setType }]
  const more: FilterDimension[] = [
    { key: 'wh', label: 'Warehouse', kind: 'multiselect', options: OPTS, value: wh, onChange: setWh },
    { key: 'eta', label: 'ETA', kind: 'dateRange', from, to, onChange: (f, t) => { setFrom(f); setTo(t) } },
  ]
  const clear = () => { setType([]); setWh([]); setFrom(''); setTo('') }
  const on = type.length + wh.length + (from || to ? 1 : 0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-16)' }}>
      <div className="nds-toolbar" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--nds-space-8)' }}>
        <GridSearchSlot compact>
          <Input size="sm" type="search" aria-label="Search reference, PO, SKU or tracking" placeholder="Search ref, PO, SKU, tracking" leadingIcon={<Search size={13} aria-hidden />} />
        </GridSearchSlot>
        <FilterBar layout="chips" dimensions={dims} more={{ dimensions: more }} onClear={clear} activeCount={on} />
      </div>
      <div className="nds-toolbar" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--nds-space-8)' }}>
        <FilterBar layout="chips" dimensions={dims} more={{ dimensions: more, heldReason: 'Coming later: the list cannot filter by this yet' }} />
      </div>
      <NexusGrid<Row> plain rowData={ROWS} columnDefs={COLS} rowTone={(r) => r.tone} getRowId={rowId} />
      <SummaryTable label="Stock by location" columns={['Where', 'On hand']}
        rows={[
          { id: 'it', cells: ['Riccione', '12'] },
          { id: 'total', cells: ['Own stock', '12'], tone: 'total' },
          { id: 'fba', cells: ['Amazon FBA (read only)', '7'], tone: 'muted' },
        ]} />
    </div>
  )
}
