'use client'

/**
 * Bulk operations › Exports › Scheduled (EXP-2, board Exports-scheduled) — the grid's columns and cells:
 *   ☐ · On (the switch pauses / resumes at once) · Name (what goes in the file; "Save this schedule again…" with
 *   Save again when its runs follow nobody) · Cadence (in words, Recurring / Once / Paused) · Delivery (how, where to,
 *   and what really happens to the file) · Next run · Last run (→ Recent, and what happened to its file).
 */
import { memo } from 'react'
import { Mail, Webhook } from 'lucide-react'
import { switchColumn, type ColDef, type ICellRendererParams, type SwitchHandlers } from '@/design-system/grid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import {
  SAVE_AGAIN_LINE, cadenceWords, deliveryOf, kindOf, lastRunWords, lastStatusOf, nextRunWords, whatSummary, type ScheduleRow,
} from './scheduledModel'
import s from './exports.module.css'

/** What a cell asks the page (AG's `context`: a ref whose `current` is always the latest). */
export interface ScheduleCellHandlers extends SwitchHandlers<ScheduleRow> {
  saveAgain(row: ScheduleRow): void
  /** Why the switch and Save again are held (a change is being saved), or null. */
  busy: string | null
  now: Date
}
export interface ScheduleCellContext { readonly current: ScheduleCellHandlers }
type Cell = ICellRendererParams<ScheduleRow> & { context?: ScheduleCellContext }

const NameCell = memo(function NameCell({ data, context }: Cell) {
  if (!data) return null
  return (
    <span className={s.stack}>
      <span className={data.enabled ? s.name : `${s.name} ${s.dim}`} title={data.name}>{data.name}</span>
      <span className={s.sub}>{whatSummary(data)}</span>
      {data.needsPerson && (
        <span className={s.lineWithAction}>
          <span className={s.subWarning} title={SAVE_AGAIN_LINE}>{SAVE_AGAIN_LINE}</span>
          <Button
            size="xs"
            variant="link"
            aria-label={`Save again: ${data.name}`}
            heldReason={context?.current.busy ?? undefined}
            onClick={() => context?.current.saveAgain(data)}
          >
            Save again
          </Button>
        </span>
      )}
    </span>
  )
})

const CadenceCell = memo(function CadenceCell({ data }: Cell) {
  if (!data) return null
  const kind = kindOf(data)
  return (
    <span className={s.stack}>
      <span className={s.clip}>{cadenceWords(data)}</span>
      <span><Tag tone={kind.tone}>{kind.words}</Tag></span>
    </span>
  )
})

const DeliveryCell = memo(function DeliveryCell({ data }: Cell) {
  if (!data) return null
  const d = deliveryOf(data)
  const Icon = d.icon === 'mail' ? Mail : Webhook
  const ink = d.tone === 'danger' ? s.subDanger : d.tone === 'warning' ? s.subWarning : s.sub
  return (
    <span className={s.stack}>
      <span className={s.deliveryLine}>
        <Icon size={14} aria-hidden className={s.deliveryIcon} />
        <span className={s.deliveryKind}>{d.kind}</span>
        <span className={d.mono ? `${s.deliveryTarget} ${s.monoText}` : s.deliveryTarget} title={d.target}>{d.target}</span>
      </span>
      <span className={ink} title={d.note}>{d.note}</span>
    </span>
  )
})

const NextRunCell = memo(function NextRunCell({ data, context }: Cell) {
  if (!data) return null
  return <span className={data.enabled ? undefined : s.muted}>{nextRunWords(data, context?.current.now ?? new Date())}</span>
})

const LastRunCell = memo(function LastRunCell({ data, context }: Cell) {
  if (!data) return null
  const pill = lastStatusOf(data.lastStatus)
  const words = lastRunWords(data, context?.current.now ?? new Date())
  return (
    <span className={s.stack}>
      {data.lastRunAt ? <Link href="/bulk-operations/exports" className={s.cellLink}>{words}</Link> : <span className={s.muted}>{words}</span>}
      {pill && <span><Pill tone={pill.tone}>{pill.words}</Pill></span>}
    </span>
  )
})

/**
 * The columns, in the board's order and widths; the name column takes the room that is left. A cell redraws only when
 * its value changes, so each value holds everything its cell shows (a pause changes the tag, the dimmed name, …).
 */
export const SCHEDULE_COLUMNS: ColDef<ScheduleRow>[] = [
  {
    ...switchColumn<ScheduleRow>('enabled', {
      header: 'On',
      label: (r) => (r.enabled ? `Pause ${r.name}` : `Resume ${r.name}`),
    }),
    colId: 'on', width: 96, resizable: false,
  },
  {
    colId: 'name', headerName: 'Name', flex: 1, minWidth: 220, cellRenderer: NameCell, sortable: true,
    valueGetter: (p) => (p.data ? `${p.data.name}\u0000${whatSummary(p.data)}\u0000${p.data.enabled}\u0000${p.data.needsPerson}` : ''),
  },
  {
    colId: 'cadence', headerName: 'Cadence', width: 210, cellRenderer: CadenceCell,
    valueGetter: (p) => (p.data ? `${cadenceWords(p.data)} · ${kindOf(p.data).words}` : ''),
  },
  {
    colId: 'delivery', headerName: 'Delivery', width: 340, cellRenderer: DeliveryCell,
    valueGetter: (p) => { if (!p.data) return ''; const d = deliveryOf(p.data); return `${d.kind} ${d.target} · ${d.note}` },
  },
  {
    colId: 'nextRun', headerName: 'Next run', width: 150, cellRenderer: NextRunCell, sort: 'asc', sortable: true,
    valueGetter: (p) => (p.data ? (p.data.enabled ? p.data.nextRunAt ?? '' : `paused ${p.data.nextRunAt ?? ''}`) : ''),
  },
  {
    colId: 'lastRun', headerName: 'Last run', width: 170, cellRenderer: LastRunCell, sortable: true,
    valueGetter: (p) => (p.data ? `${p.data.lastRunAt ?? ''} ${p.data.lastStatus ?? ''}` : ''),
  },
]
