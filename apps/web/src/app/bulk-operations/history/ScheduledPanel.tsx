'use client'

/**
 * Bulk operations › History › Scheduled (HIST-1, board History-scheduled; was `/bulk-operations/schedules`).
 *   toolbar  "5 schedules · 3 on" · a search by name — or, while schedules are ticked, Pause / Resume (partial reach:
 *            "Pause 1 of 2"; held with the reason when none can) · Delete… · Clear · "1 ran once and is left out of Resume"
 *   grid     ☐ · On · Name · Action · Cadence · Next run · Last run · Runs (scheduleColumns.tsx)
 *   note     automation rules make schedules; each fire is a real run under Runs
 *   empty    "Nothing is scheduled" · "Automation rules make schedules." · Open Automation
 * There is no "Run due now": the scheduler runs what is due (runtime/scheduler.ts).
 */
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react'
import { CalendarClock, Info, Pause, Play, Search, Trash2 } from 'lucide-react'
import { Banner, EmptyState, useActionConfirm, useToast } from '@/design-system/components'
import type { ActionImpact } from '@/design-system/grid'
import {
  GridCard, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry, type GridApi,
} from '@/design-system/grid'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useSameOrder } from '../_shell/sameOrder'
import { SCHEDULE_COLUMNS, type ScheduleCellContext, type ScheduleCellHandlers } from './scheduleColumns'
import { deleteSchedules, setSchedulesEnabled, type ListState } from './historyApi'
import {
  SCHEDULES_NOTE, ranOnce, scheduleBulk, scheduleCountWords, scheduleDeleteQuestion, scheduleResultWords, type ScheduleRow,
} from './historyModel'
import s from './history.module.css'

export interface ScheduledPanelProps {
  schedules: ListState<ScheduleRow>
  /** Open a run under Runs (a schedule's last run). */
  onOpenRun: (jobId: string) => void
}

/**
 * What Delete asks (the DS confirm's impact) for these schedules. A deleted schedule is gone for good from this page
 * (there is no form to make one); Claude or the API can schedule it again, without its run count: a lossy reversal,
 * so the confirm asks for a tick as well as the click. Without a reversal the DS confirm refuses and holds Delete.
 */
export function scheduleDeleteImpact(rows: readonly ScheduleRow[]): ActionImpact {
  const q = scheduleDeleteQuestion(rows)
  return {
    level: 'confirm', title: q.title, reach: 'local-destructive', consequences: [q.body], confirmLabel: q.confirmLabel,
    reversal: { verb: 'Schedule it again through Claude or the API', fidelity: 'lossy' },
    acknowledge: rows.length === 1 ? 'I understand this schedule stops for good' : 'I understand these schedules stop for good',
  }
}

export default function ScheduledPanel({ schedules, onOpenRun }: ScheduledPanelProps) {
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const [search, setSearch] = useState('')
  const [api, setApi] = useState<GridApi<ScheduleRow> | null>(null)
  const [ticked, setTicked] = useState<ScheduleRow[]>([])
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  const all = useSameOrder(schedules.rows)
  const rowData = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (all ?? []).filter((r) => !q || r.name.toLowerCase().includes(q))
  }, [all, search])
  const onCount = (all ?? []).filter((r) => r.enabled && !ranOnce(r)).length
  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])

  const setOn = useCallback(async (ids: readonly string[], on: boolean) => {
    if (ids.length === 0) return
    setBusy(new Set(ids))
    const { done, failed } = await setSchedulesEnabled(ids, on)
    setBusy(new Set())
    const { words, tone } = scheduleResultWords(on ? 'Resumed' : 'Paused', done, failed)
    toast(words, tone)
    await schedules.refresh()
  }, [toast, schedules])

  const remove = useCallback(async (rows: readonly ScheduleRow[]) => {
    if (rows.length === 0) return
    const ok = await confirm.ask(scheduleDeleteImpact(rows))
    if (!ok) return
    setBusy(new Set(rows.map((r) => r.id)))
    const { done, failed } = await deleteSchedules(rows.map((r) => r.id))
    setBusy(new Set())
    const { words, tone } = scheduleResultWords('Deleted', done, failed)
    toast(words, tone)
    clear()
    await schedules.refresh()
  }, [confirm, toast, clear, schedules])

  const handlers = useRef<ScheduleCellHandlers>({ setOn: () => {}, openRun: () => {}, busy: new Set(), now: new Date() })
  handlers.current = { setOn: (row, on) => { void setOn([row.id], on) }, openRun: onOpenRun, busy, now: new Date() }
  const context = useMemo<ScheduleCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ScheduleRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: ScheduleRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<ScheduleRow> }) => setApi(e.api), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<ScheduleRow> }) => setTicked(e.api.getSelectedRows()), [])
  const noRowsParams = useMemo(() => ({ title: 'No schedule matches', message: 'Clear the search to see every schedule.', action: { label: 'Clear the search', onClick: () => setSearch('') } }), [])

  const bulk = scheduleBulk(ticked)
  const working = busy.size > 0 ? 'Changing… this takes a few seconds.' : undefined

  if (schedules.error && !all) {
    return (
      <Banner tone="danger" title="The schedules could not be read." action={<Button size="sm" onClick={() => void schedules.refresh()} heldReason={schedules.loading ? 'Reading the list…' : undefined}>Try again</Button>}>
        {schedules.error}
      </Banner>
    )
  }

  if (all && all.length === 0) {
    return (
      <GridCard toolbar={<GridToolbar count={<><b>0</b> schedules</>} />}>
        <EmptyState
          icon={<CalendarClock size={24} aria-hidden />}
          title="Nothing is scheduled"
          description="Automation rules make schedules."
          action={<Button asChild size="sm"><Link href="/bulk-operations/automation">Open Automation</Link></Button>}
        />
      </GridCard>
    )
  }

  return (
    <>
      {schedules.error && (
        <Banner tone="danger" title="The schedules could not be read again. They show what was read last." action={<Button size="sm" onClick={() => void schedules.refresh()}>Try again</Button>}>
          {schedules.error}
        </Banner>
      )}
      <GridCard
        toolbar={(
          <GridToolbar
            count={ticked.length > 0 ? undefined : all
              ? <><b>{all.length.toLocaleString('en-GB')}</b> {scheduleCountWords(all.length)} · <b>{onCount.toLocaleString('en-GB')}</b> on</>
              : '—'}
            wrap
          >
            {ticked.length > 0 ? (
              <GridSelectionActions>
                <SelectionLabel>{`${ticked.length} selected`}</SelectionLabel>
                <Button size="sm" onClick={() => void setOn(bulk.pause.ids, false)} heldReason={working ?? bulk.pause.heldReason}>
                  <Pause size={13} aria-hidden /> {bulk.pause.label}
                </Button>
                <Button size="sm" onClick={() => void setOn(bulk.resume.ids, true)} heldReason={working ?? bulk.resume.heldReason}>
                  <Play size={13} aria-hidden /> {bulk.resume.label}
                </Button>
                <Button size="sm" onClick={() => void remove(ticked)} heldReason={working}>
                  <Trash2 size={13} aria-hidden /> Delete…
                </Button>
                <Button size="sm" variant="quiet" onClick={clear}>Clear</Button>
                {bulk.leftOut && <span className={s.selNote}>{bulk.leftOut}</span>}
              </GridSelectionActions>
            ) : (
              <GridSearchSlot>
                <Input size="sm" leadingIcon={<Search size={13} aria-hidden />} placeholder="Schedule name…" aria-label="Search schedules" value={search} onChange={(e) => setSearch(e.target.value)} />
              </GridSearchSlot>
            )}
          </GridToolbar>
        )}
      >
        {!all ? (
          <div className={s.pad}><Skeleton height={240} /></div>
        ) : (
          <NexusGrid<ScheduleRow>
            domLayout="autoHeight"
            rows="two-line"
            rowData={rowData}
            columnDefs={SCHEDULE_COLUMNS}
            getRowId={getRowId}
            context={context}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            noRowsOverlayComponent={GridNoRowsOverlay}
            noRowsOverlayComponentParams={noRowsParams}
          />
        )}
      </GridCard>
      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{SCHEDULES_NOTE}</span>
      </p>
      {confirm.element}
    </>
  )
}
