'use client'

/**
 * Bulk operations › Exports › Scheduled (EXP-2, board Exports-scheduled):
 *   banners  exports are not e-mailed (when one is set to e-mail) · a schedule whose last file was not sent, with Pause it
 *   card     "4 scheduled exports · 3 on" — or, while rows are ticked, Pause (k of n) · Resume (k of n) · Delete… · Clear
 *   grid     ☐ · On · Name · Cadence · Delivery · Next run · Last run (scheduledColumns.tsx)
 *   note     webhooks only to allowed hosts, private addresses blocked; runs follow the rights of their person
 * No "Run due now": the scheduler runs what is due. Writes are not optimistic: the call, a re-read, a toast with the
 * server's counts.
 */
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react'
import { CalendarClock, Info, Trash2 } from 'lucide-react'
import { Banner, EmptyState, useActionConfirm, useToast } from '@/design-system/components'
import {
  GridCard, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry, type GridApi,
} from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import { useSameOrder } from '../_shell/sameOrder'
import { SCHEDULE_COLUMNS, type ScheduleCellContext, type ScheduleCellHandlers } from './scheduledColumns'
import { deleteSchedules, saveScheduleAgain, setSchedulesEnabled, type SchedulesState } from './exportsApi'
import {
  EMAIL_BANNER, SCHEDULED_NOTE, bulkReach, countWords, deleteQuestion, notSentBanners, resultWords, type ScheduleRow,
} from './scheduledModel'
import s from './exports.module.css'

export interface ScheduledExportsProps {
  schedules: SchedulesState
  /** Open New scheduled export (the empty list's button). */
  onNew: () => void
}

const BUSY = 'Saving the change… this takes a few seconds.'

export default function ScheduledExports({ schedules, onNew }: ScheduledExportsProps) {
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const [api, setApi] = useState<GridApi<ScheduleRow> | null>(null)
  const [ticked, setTicked] = useState<ScheduleRow[]>([])
  const [busy, setBusy] = useState(false)
  const rows = useSameOrder(schedules.rows)
  const now = new Date()

  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])

  const setEnabled = useCallback(async (ids: readonly string[], enabled: boolean) => {
    if (ids.length === 0) return
    setBusy(true)
    const { done, failed } = await setSchedulesEnabled(ids, enabled)
    setBusy(false)
    const { words, tone } = resultWords(enabled ? 'Resumed' : 'Paused', done, failed)
    toast(words, tone)
    await schedules.refresh()
  }, [toast, schedules])

  const remove = useCallback(async (picked: readonly ScheduleRow[]) => {
    if (picked.length === 0) return
    const ok = await confirm.ask({ level: 'confirm', ...deleteQuestion(picked) })
    if (!ok) return
    setBusy(true)
    const { done, failed } = await deleteSchedules(picked.map((r) => r.id))
    setBusy(false)
    const { words, tone } = resultWords('Deleted', done, failed)
    toast(words, tone)
    clear()
    await schedules.refresh()
  }, [confirm, toast, clear, schedules])

  const saveAgain = useCallback(async (row: ScheduleRow) => {
    setBusy(true)
    const res = await saveScheduleAgain(row.id)
    setBusy(false)
    if ('error' in res) toast(res.error, 'danger')
    else toast(`“${row.name}” saved again: its runs now follow your rights, cost columns included when you may see costs.`, 'success')
    await schedules.refresh()
  }, [toast, schedules])

  // The cells call the page through a ref whose `current` is always the latest handlers.
  const handlers = useRef<ScheduleCellHandlers>({ saveAgain: () => {}, busy: null, now })
  handlers.current = {
    onSwitch: (row, next) => { if (!busy) void setEnabled([row.id], next) },
    saveAgain: (row) => { void saveAgain(row) },
    busy: busy ? BUSY : null,
    now,
  }
  const context = useMemo<ScheduleCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ScheduleRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: ScheduleRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<ScheduleRow> }) => setApi(e.api), [])
  // Also after a re-read: the ticked rows' state (on / off) drives Pause / Resume, so they are read again from the grid.
  const onSelectionChanged = useCallback((e: { api: GridApi<ScheduleRow> }) => setTicked(e.api.getSelectedRows()), [])

  const pause = bulkReach(ticked, 'Pause')
  const resume = bulkReach(ticked, 'Resume')
  const counts = rows ? countWords(rows) : null
  const banners = rows ? notSentBanners(rows, now) : []
  const anyEmail = rows?.some((r) => r.delivery === 'email') ?? false

  return (
    <>
      {schedules.error && (
        <Banner
          tone="danger"
          title={rows ? 'The list could not be read again. It shows what was read last.' : 'The scheduled exports could not be read.'}
          action={<Button size="sm" onClick={() => void schedules.refresh()} heldReason={schedules.loading ? 'Reading the list…' : undefined}>Try again</Button>}
        >
          {schedules.error}
        </Banner>
      )}

      {(anyEmail || banners.length > 0) && (
        <div className={s.banners}>
          {anyEmail && <Banner tone="info" title={EMAIL_BANNER.title}>{EMAIL_BANNER.description}</Banner>}
          {banners.map((b) => (
            <Banner
              key={b.id}
              tone="warning"
              title={b.title}
              action={<Button size="sm" onClick={() => void setEnabled([b.id], false)} heldReason={busy ? BUSY : undefined}>Pause it</Button>}
            >
              {b.description}
            </Banner>
          ))}
        </div>
      )}

      {rows && rows.length === 0 && !schedules.error ? (
        <EmptyState
          icon={<CalendarClock size={24} aria-hidden />}
          title="No scheduled exports yet"
          description="A scheduled export makes the same file again and again, and sends it to a webhook or saves it as a notification."
          action={<Button size="sm" variant="primary" onClick={onNew}>New scheduled export</Button>}
        />
      ) : (rows || !schedules.error) && (
        <GridCard
          toolbar={(
            <GridToolbar
              count={ticked.length > 0
                ? <><b>{ticked.length}</b> selected</>
                : counts ? <><b>{counts.total}</b> {counts.total === 1 ? 'scheduled export' : 'scheduled exports'} · <b>{counts.on}</b> on</> : '—'}
            >
              {ticked.length > 0 && (
                <GridSelectionActions>
                  <Button size="sm" onClick={() => void setEnabled(pause.ids, false)} heldReason={busy ? BUSY : pause.held}>
                    <SelectionLabel>{pause.label}</SelectionLabel>
                  </Button>
                  <Button size="sm" onClick={() => void setEnabled(resume.ids, true)} heldReason={busy ? BUSY : resume.held}>
                    <SelectionLabel>{resume.label}</SelectionLabel>
                  </Button>
                  <Button size="sm" variant="danger-outline" aria-label="Delete…" onClick={() => void remove(ticked)} heldReason={busy ? BUSY : undefined}>
                    <Trash2 size={13} aria-hidden /> <SelectionLabel>Delete…</SelectionLabel>
                  </Button>
                  <Button size="sm" variant="link" onClick={clear}>Clear</Button>
                </GridSelectionActions>
              )}
            </GridToolbar>
          )}
        >
          {!rows ? (
            <div className={s.pad}><Skeleton height={240} /></div>
          ) : (
            <NexusGrid<ScheduleRow>
              domLayout="autoHeight"
              rows="media-line"
              rowData={rows}
              columnDefs={SCHEDULE_COLUMNS}
              getRowId={getRowId}
              context={context}
              rowSelection={rowSelection}
              selectionColumnDef={selectionColumnDef}
              onGridReady={onGridReady}
              onSelectionChanged={onSelectionChanged}
              onRowDataUpdated={onSelectionChanged}
            />
          )}
        </GridCard>
      )}

      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>{SCHEDULED_NOTE}</span>
      </p>

      {confirm.element}
    </>
  )
}
