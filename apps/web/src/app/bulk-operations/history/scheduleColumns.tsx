'use client'

/**
 * Bulk operations › History › Scheduled (HIST-1, board History-scheduled) — the grid's columns and cells:
 *   ☐ · On (a switch: Pause / Resume; held for a one-time schedule that ran) · Name (+ what it is) · Action (+ where) ·
 *   Cadence (+ kind tag + time zone) · Next run (soonest first) · Last run (opens that run + its status) · Runs
 */
import { memo } from 'react'
import type { ColDef, ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Tag, Toggle } from '@/design-system/primitives'
import {
  RAN_ONCE_HELD, cadenceWords, formatIn, ranOnce, runScope, runStatus, runType, scheduleKind, scheduleNext, type ScheduleRow,
} from './historyModel'
import s from './history.module.css'

export interface ScheduleCellHandlers {
  setOn(row: ScheduleRow, on: boolean): void
  openRun(jobId: string): void
  /** Ids being changed now (their switch is held). */
  busy: ReadonlySet<string>
  now: Date
}
export interface ScheduleCellContext { readonly current: ScheduleCellHandlers }
type Cell = ICellRendererParams<ScheduleRow> & { context?: ScheduleCellContext }

const OnCell = memo(function OnCell({ data, context }: Cell) {
  if (!data || !context) return null
  const once = ranOnce(data)
  const on = !once && data.enabled
  const held = once ? RAN_ONCE_HELD : context.current.busy.has(data.id) ? 'Changing…' : undefined
  return (
    <Toggle
      size="sm"
      checked={on}
      aria-label={`${on ? 'Pause' : 'Resume'} ${data.name}`}
      aria-disabled={held ? true : undefined}
      aria-description={held}
      title={held}
      onChange={(next) => { if (!held) context.current.setOn(data, next) }}
    />
  )
})

const NameCell = memo(function NameCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={`${s.stack}${!data.enabled || ranOnce(data) ? ` ${s.dim}` : ''}`}>
      <span className={s.name} title={data.name}>{data.name}</span>
      {data.description && <span className={s.sub} title={data.description}>{data.description}</span>}
    </span>
  )
})

const ActionCell = memo(function ActionCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.stack}>
      <span>{runType(data.actionType)}</span>
      <span className={s.sub}>{runScope({ channel: data.channel, filters: null, actionType: data.actionType })}</span>
    </span>
  )
})

const CadenceCell = memo(function CadenceCell({ data, context }: Cell) {
  if (!data) return null
  const kind = scheduleKind(data)
  return (
    <span className={s.stack}>
      <span className={s.text} title={data.cronExpression ?? undefined}>{cadenceWords(data, context?.current.now)}</span>
      <span className={s.reachItem}><Tag tone={kind.tone}>{kind.words}</Tag><span className={s.sub}>{data.timezone}</span></span>
    </span>
  )
})

const NextCell = memo(function NextCell({ data, context }: Cell) {
  if (!data) return null
  const next = scheduleNext(data, context?.current.now)
  return <span className={`${s.nums}${next === 'Paused' || next === '—' ? ` ${s.sub}` : ''}`}>{next}</span>
})

const LastCell = memo(function LastCell({ data, context }: Cell) {
  if (!data || !context) return null
  if (!data.lastRunAt) return <span className={s.sub}>Not run yet</span>
  const when = formatIn(data.lastRunAt, data.timezone, context.current.now)
  const st = data.lastStatus ? runStatus(data.lastStatus) : null
  return (
    <span className={s.stackStart}>
      {data.lastJobId
        ? <Button variant="link" size="sm" inline onClick={() => context.current.openRun(data.lastJobId!)}>{when}</Button>
        : <span className={s.nums}>{when}</span>}
      {st && <Pill tone={st.tone}>{st.words}</Pill>}
    </span>
  )
})

/** The columns, in the board's order and widths. The name column takes the room that is left (no dead space). */
export const SCHEDULE_COLUMNS: ColDef<ScheduleRow>[] = [
  { colId: 'on', headerName: 'On', width: 64, cellRenderer: OnCell, sortable: false, resizable: false },
  { colId: 'name', headerName: 'Name', field: 'name', flex: 1, minWidth: 200, cellRenderer: NameCell, sortable: true },
  { colId: 'action', headerName: 'Action', width: 160, cellRenderer: ActionCell, valueGetter: (p) => (p.data ? runType(p.data.actionType) : ''), sortable: true },
  { colId: 'cadence', headerName: 'Cadence', width: 250, cellRenderer: CadenceCell, sortable: false },
  {
    colId: 'next', headerName: 'Next run', width: 160, cellRenderer: NextCell, sort: 'asc', sortable: true,
    // Soonest first; a paused or finished schedule sorts last.
    valueGetter: (p) => (p.data && p.data.enabled && p.data.nextRunAt ? p.data.nextRunAt : '9999'),
  },
  { colId: 'last', headerName: 'Last run', width: 170, cellRenderer: LastCell, valueGetter: (p) => p.data?.lastRunAt ?? '', sortable: true },
  { colId: 'runs', headerName: 'Runs', width: 80, type: 'rightAligned', field: 'runCount', sortable: true },
]
