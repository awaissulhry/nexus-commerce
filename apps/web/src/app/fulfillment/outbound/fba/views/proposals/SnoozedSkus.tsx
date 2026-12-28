'use client'

/**
 * "Snoozed SKUs", under the proposals: which SKUs no run suggests, for which From → To, until when, by whom and why — and what
 * Amazon has of each now, because a snooze must never hide a stock-out. "Wake up now" ends one; its row stays in its place
 * until the page is read again. Below 720 px the same rows are cards. Words: `snoozeModel.ts`.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { AlarmClock } from 'lucide-react'

import { GridCard, NexusGrid, keepFromGrid, rendererOwnsKeyboard, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList, type CardFieldOverride } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'

import { RowIdentity } from '../../../../_ui/table/RowIdentity'
import { SNOOZE_LIST, amazonStock, byText, leftText, snoozeCounts, untilText, type SnoozeRow } from './snoozeModel'
import s from './proposals.module.css'

interface Shared {
  timeZone: string
  now: number
  phone: boolean
  /** Why a person may not wake a SKU up here, else null. */
  heldReason: string | null
  /** The SKU that is being woken up. */
  busyId: string | null
  rowOf: (row: SnoozeRow) => SnoozeRow
  onWake: (row: SnoozeRow) => void
}
const Ctx = createContext<Shared | null>(null)

/** The newest row by its id: the grid skips a cell whose value did not change. */
const cell = (draw: (row: SnoozeRow, c: Shared) => ReactNode) => function SnoozeCell(p: ICellRendererParams<SnoozeRow>) {
  const c = useContext(Ctx)
  return c && p.data ? <>{draw(c.rowOf(p.data), c)}</> : null
}

function Two({ top, sub }: { top: ReactNode; sub?: string | null }) {
  return <span className={s.two}>{top}{sub && <span className="nds-cell-sub" title={sub}>{sub}</span>}</span>
}

function Stock({ row }: { row: SnoozeRow }) {
  const a = amazonStock(row)
  return <Two top={<span className={a.out ? s.below : row.atAmazon ? undefined : s.muted}>{a.words}</span>} sub={a.sub} />
}

function Until({ row, c }: { row: SnoozeRow; c: Shared }) {
  return row.awake ? <Two top={<span>{SNOOZE_LIST.awake}</span>} sub={SNOOZE_LIST.awakeSub} /> : <Two top={<span>{untilText(row.until, c.timeZone)}</span>} sub={leftText(row.until, c.now)} />
}

const Why = ({ row, c }: { row: SnoozeRow; c: Shared }) => <Two top={<span title={row.reason}>{row.reason}</span>} sub={byText(row, c.timeZone)} />

/** The button keeps its place and its focus after the press; it then says that the SKU is awake. */
function Wake({ row, c }: { row: SnoozeRow; c: Shared }) {
  return (
    <Button
      variant="secondary" size="sm" touch={c.phone} aria-label={SNOOZE_LIST.wakeLabel(row.sku)}
      heldReason={row.awake ? SNOOZE_LIST.awakeWhy : c.heldReason ?? (c.busyId === row.id ? 'One moment…' : null)}
      onClickCapture={keepFromGrid}
      onClick={() => c.onWake(row)}
    >
      <AlarmClock size={14} aria-hidden /> {SNOOZE_LIST.wake}
    </Button>
  )
}

const nameOf = (row: SnoozeRow) => row.name ?? row.sku

const COLUMNS: ColDef<SnoozeRow>[] = [
  { colId: 'sku', headerName: 'SKU', minWidth: 250, flex: 3, cellRenderer: cell((row) => <RowIdentity row={row} image={row.imageUrl} title={<span className={s.cardTitle} title={nameOf(row)}>{nameOf(row)}</span>} sku={row.sku} />) },
  { colId: 'where', headerName: 'From → To', width: 176, cellRenderer: cell((row) => <Two top={<span title={row.where}>{row.where}</span>} />) },
  { colId: 'stock', headerName: 'At Amazon now', width: 150, cellRenderer: cell((row) => <Stock row={row} />) },
  { colId: 'until', headerName: 'Snoozed until', width: 160, cellRenderer: cell((row, c) => <Until row={row} c={c} />) },
  { colId: 'why', headerName: 'Why', minWidth: 180, flex: 2, cellRenderer: cell((row, c) => <Why row={row} c={c} />) },
  { colId: 'actions', headerName: '', width: 160, pinned: 'right', lockPinned: true, resizable: false, suppressKeyboardEvent: rendererOwnsKeyboard, cellRenderer: cell((row, c) => <span className={s.rowActions}><Wake row={row} c={c} /></span>) },
]
const DEFAULT_COL: ColDef<SnoozeRow> = { sortable: false, suppressHeaderMenuButton: true, suppressMovable: true, valueGetter: (p) => p.data?.id }
const ROW_ID = (p: { data: SnoozeRow }) => p.data.id
const CARD_COLUMNS: ColDef<SnoozeRow>[] = [
  { colId: 'title', headerName: 'SKU', valueGetter: (p) => (p.data ? nameOf(p.data) : '') },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'where', headerName: 'From → To', field: 'where' },
  { colId: 'stock', headerName: 'At Amazon now' },
  { colId: 'until', headerName: 'Snoozed until' },
  { colId: 'why', headerName: 'Why' },
  { colId: 'foot', headerName: '' },
]

export interface SnoozedSkusProps extends Omit<Shared, 'rowOf'> { rows: readonly SnoozeRow[] }

export function SnoozedSkus({ rows, ...shared }: SnoozedSkusProps) {
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows])
  const c: Shared = { ...shared, rowOf: (r) => byId.get(r.id) ?? r }
  const counts = snoozeCounts(rows)
  const count = <><b>{SNOOZE_LIST.title}</b> · {counts.asleep}{counts.out && <> · <span className={s.below}>{counts.out}</span></>}</>
  if (shared.phone) {
    const fields: Record<string, CardFieldOverride<SnoozeRow>> = {
      title: { role: 'title', draw: (r) => <b>{nameOf(r)}</b> },
      sku: { role: 'subtitle', draw: (r) => <span className="nds-cell-sub">{r.sku}</span> },
      stock: { draw: (r) => <Stock row={r} /> },
      until: { draw: (r) => <Until row={r} c={c} /> },
      why: { draw: (r) => <Why row={r} c={c} /> },
      foot: { role: 'footer', draw: (r) => <span className={s.rowActions}><Wake row={r} c={c} /></span> },
    }
    return (
      <GridCardList<SnoozeRow>
        touch label={SNOOZE_LIST.title} count={count} rows={rows} rowId={(r) => r.id} columns={CARD_COLUMNS} fields={fields} photo={(r) => ({ src: r.imageUrl })}
      />
    )
  }
  return (
    <Ctx.Provider value={c}>
      <GridCard>
        <GridToolbar count={count} right={<span className={s.muted}>{SNOOZE_LIST.why}</span>} />
        <NexusGrid<SnoozeRow>
          density="compact"
          rows="two-line"
          domLayout="autoHeight"
          suppressCellFocus={false}
          rowData={rows as SnoozeRow[]}
          getRowId={ROW_ID}
          columnDefs={COLUMNS}
          defaultColDef={DEFAULT_COL}
          onGridReady={ariaLabel}
        />
      </GridCard>
    </Ctx.Provider>
  )
}
const ariaLabel = (e: { api: { setGridAriaProperty: (key: 'label', value: string) => void } }) => e.api.setGridAriaProperty('label', SNOOZE_LIST.title)
