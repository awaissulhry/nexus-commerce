'use client'

/**
 * Bulk operations › Exports › Recent (EXP-1, board Exports-recent) — the grid's columns and cells:
 *   ☐ · Name (what went in the file; a failure's reason in red; columns left out) · What · Format · Rows (and size) ·
 *   Made by (a schedule's name under "Schedule") · When (newest first) · Status · Download + Delete…
 * Download is held with the reason (still making, failed, a right this viewer lacks); every button keeps its focus.
 */
import { memo } from 'react'
import { Download, Trash2 } from 'lucide-react'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Pill } from '@/design-system/primitives'
import {
  downloadHeld, formatOf, madeByOf, rowSub, rowsOf, sizeOf, statusOf, whatOf, whenOf, withheldLine, type ExportJobRow,
} from './exportsModel'
import s from './exports.module.css'

/** What a cell asks the page (AG's `context`: a ref that never changes identity). */
export interface ExportCellHandlers {
  download(row: ExportJobRow): void
  remove(row: ExportJobRow): void
  /** Why Delete is held for this person (no right), or null. */
  deleteHeld: string | null
  /** "Now", for Today / Yesterday. */
  now: Date
}
export interface ExportCellContext { readonly current: ExportCellHandlers }
type Cell = ICellRendererParams<ExportJobRow> & { context?: ExportCellContext }

const NameCell = memo(function NameCell({ data }: Cell) {
  if (!data) return null
  const left = withheldLine(data)
  const failed = data.status === 'FAILED' && data.errorMessage
  return (
    <span className={s.stack}>
      <span className={s.name} title={data.jobName}>{data.jobName}</span>
      {failed ? (
        <span className={s.subDanger} title={data.errorMessage ?? undefined}>{data.errorMessage}</span>
      ) : left ? (
        <span className={s.sub} title={left}>{left}</span>
      ) : (
        <span className={s.sub}>{rowSub(data)}</span>
      )}
    </span>
  )
})

const RowsCell = memo(function RowsCell({ data }: Cell) {
  if (!data) return null
  const size = data.status === 'COMPLETED' ? sizeOf(data.bytes) : ''
  return (
    <span className={s.stackEnd}>
      <span>{rowsOf(data)}</span>
      {size && <span className={s.sub}>{size}</span>}
    </span>
  )
})

const MadeByCell = memo(function MadeByCell({ data }: Cell) {
  if (!data) return null
  const { who, sub } = madeByOf(data.madeBy)
  return (
    <span className={s.stack}>
      <span className={s.clip}>{who}</span>
      {sub && <span className={s.sub}>{sub}</span>}
    </span>
  )
})

const WhenCell = memo(function WhenCell({ data, context }: Cell) {
  if (!data) return null
  const { day, time } = whenOf(data.createdAt, context?.current.now ?? new Date())
  return (
    <span className={s.stack}>
      <span>{day}</span>
      <span className={s.sub}>{time}</span>
    </span>
  )
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  const { words, tone } = statusOf(data.status)
  return <Pill tone={tone}>{words}</Pill>
})

const ActionsCell = memo(function ActionsCell({ data, context }: Cell) {
  if (!data || !context) return null
  const held = downloadHeld(data)
  return (
    <span className={s.actions}>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Download ${data.jobName}`}
        title={held ? undefined : 'Download'}
        heldReason={held}
        onClick={() => context.current.download(data)}
      >
        <Download size={15} aria-hidden />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Delete ${data.jobName}`}
        title={context.current.deleteHeld ? undefined : 'Delete…'}
        heldReason={context.current.deleteHeld ?? undefined}
        onClick={() => context.current.remove(data)}
      >
        <Trash2 size={15} aria-hidden />
      </Button>
    </span>
  )
})

/** The columns, in the board's order and widths. The name column takes the room that is left (no dead space). */
export const EXPORT_COLUMNS: ColDef<ExportJobRow>[] = [
  { colId: 'name', headerName: 'Name', field: 'jobName', flex: 1, minWidth: 200, cellRenderer: NameCell, sortable: true },
  { colId: 'what', headerName: 'What', width: 190, valueGetter: (p) => (p.data ? whatOf(p.data) : ''), sortable: true },
  { colId: 'format', headerName: 'Format', width: 110, valueGetter: (p) => (p.data ? formatOf(p.data) : ''), cellClass: s.mono, sortable: true },
  {
    colId: 'rows', headerName: 'Rows', width: 110, type: 'rightAligned', cellRenderer: RowsCell, sortable: true,
    valueGetter: (p) => (p.data && p.data.status === 'COMPLETED' ? p.data.rowCount : null),
  },
  { colId: 'madeBy', headerName: 'Made by', width: 150, cellRenderer: MadeByCell, valueGetter: (p) => (p.data ? madeByOf(p.data.madeBy).who : ''), sortable: true },
  { colId: 'when', headerName: 'When', width: 120, field: 'createdAt', cellRenderer: WhenCell, sort: 'desc', sortable: true },
  { colId: 'status', headerName: 'Status', width: 130, cellRenderer: StatusCell, valueGetter: (p) => (p.data ? statusOf(p.data.status).words : ''), sortable: true },
  {
    colId: 'actions', headerName: '', width: 104, cellRenderer: ActionsCell,
    sortable: false, resizable: false, suppressHeaderMenuButton: true, pinned: 'right',
  },
]
