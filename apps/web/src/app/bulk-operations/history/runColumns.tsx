'use client'

/**
 * Bulk operations › History › Runs (HIST-1, board History-runs) — the grid's columns and cells:
 *   ☐ · Name (where it acted, or which run it rolls back; the row opens the run) · Type · Who · Started (newest first) ·
 *   Progress (a running run's compact JobProgress, else how long it took) · Done · failed · skipped · Status (+ a tag)
 */
import { memo } from 'react'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { JobProgress } from '@/design-system/components'
import { Pill, Tag } from '@/design-system/primitives'
import {
  dayAndTime, isRunning, reached, runFlag, runStatus, runSub, runTook, runType, type RunRow, jobTitle
} from './historyModel'
import s from './history.module.css'

/** What a cell asks the page (AG's `context`: a ref that never changes identity). */
export interface RunCellHandlers {
  /** "Now", for Today / Yesterday. */
  now: Date
}
export interface RunCellContext { readonly current: RunCellHandlers }
type Cell = ICellRendererParams<RunRow> & { context?: RunCellContext }

/** The row opens the run (a click, or Enter on a cell: RunsPanel), so the name is the row's text, as on the board. */
const NameCell = memo(function NameCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.stack}>
      <span className={s.name} title={jobTitle(data.jobName)}>{jobTitle(data.jobName)}</span>
      <span className={s.sub} title={runSub(data)}>{runSub(data)}</span>
    </span>
  )
})

const WhoCell = memo(function WhoCell({ data }: Cell) {
  if (!data) return null
  return <span className={s.stack}><span className={s.text} title={data.createdByName ?? undefined}>{data.createdByName ?? '—'}</span></span>
})

const StartedCell = memo(function StartedCell({ data, context }: Cell) {
  if (!data) return null
  const { day, time } = dayAndTime(data.startedAt ?? data.createdAt, context?.current.now)
  return (
    <span className={`${s.stack} ${s.nums}`}>
      <span>{day}</span>
      <span className={s.sub}>{time}</span>
    </span>
  )
})

const ProgressCell = memo(function ProgressCell({ data }: Cell) {
  if (!data) return null
  if (!isRunning(data)) return <span className={s.took}>{runTook(data)}</span>
  const done = reached(data)
  const label = `${done.toLocaleString('en-GB')} of ${data.totalItems.toLocaleString('en-GB')}`
  const started = new Date(data.startedAt ?? data.createdAt).getTime()
  return (
    <span className={s.progressCell}>
      <JobProgress size="compact" label={label} value={done} max={data.totalItems || undefined} startedAt={Number.isFinite(started) ? started : undefined} />
    </span>
  )
})

const CountsCell = memo(function CountsCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.nums}>
      <span aria-hidden="true">
        {data.processedItems.toLocaleString('en-GB')} · <span className={data.failedItems > 0 ? s.failInk : undefined}>{data.failedItems.toLocaleString('en-GB')}</span> · {data.skippedItems.toLocaleString('en-GB')}
      </span>
      <span className="nds-vh">{`${data.processedItems} done, ${data.failedItems} failed, ${data.skippedItems} skipped`}</span>
    </span>
  )
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  const st = runStatus(data.status)
  const flag = runFlag(data)
  return (
    <span className={s.stackStart}>
      <Pill tone={st.tone}>{st.words}</Pill>
      {flag && <Tag tone={flag.tone}>{flag.words}</Tag>}
    </span>
  )
})

/** The columns, in the board's order and widths. The name column takes the room that is left (no dead space). */
export const RUN_COLUMNS: ColDef<RunRow>[] = [
  { colId: 'name', headerName: 'Name', field: 'jobName', flex: 1, minWidth: 240, cellRenderer: NameCell, sortable: true },
  { colId: 'type', headerName: 'Type', width: 100, valueGetter: (p) => (p.data ? runType(p.data.actionType) : ''), sortable: true },
  { colId: 'who', headerName: 'Who', width: 124, cellRenderer: WhoCell, valueGetter: (p) => p.data?.createdByName ?? '', sortable: true },
  { colId: 'started', headerName: 'Started', width: 126, valueGetter: (p) => p.data?.startedAt ?? p.data?.createdAt ?? '', cellRenderer: StartedCell, sort: 'desc', sortable: true },
  { colId: 'progress', headerName: 'Progress', width: 176, cellRenderer: ProgressCell, sortable: false },
  { colId: 'counts', headerName: 'Done · failed · skipped', width: 144, cellRenderer: CountsCell, sortable: false, wrapHeaderText: true, autoHeaderHeight: true },
  { colId: 'status', headerName: 'Status', width: 120, cellRenderer: StatusCell, valueGetter: (p) => (p.data ? runStatus(p.data.status).words : ''), sortable: true },
]
