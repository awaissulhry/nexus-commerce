'use client'

/**
 * Bulk operations › History › Runs (HIST-1, board History-runs): the bulk runs, newest first.
 *   filters  status chips (All · Running · Completed · Partial · Failed · Cancelled) · Type · Who · Started · Clear
 *   toolbar  the count · a search by run name (it searches the loaded runs, and says so) — or, while runs are ticked,
 *            "Cancel" (partial reach: "Cancel 1 of 2"; held when none is running) and Clear
 *   grid     ☐ · Name · Type · Who · Started · Progress · Done · failed · skipped · Status (runColumns.tsx)
 *   footer   "Showing 1–9 of 9 · started in the last 30 days" · "A running run updates here as it goes."
 *   note     what a run's window does; Roll back puts back only what still holds the run's value
 * A row's name opens its window (RunDetailModal): items before → after, Retry failed, Cancel, Roll back.
 * A failed read is a danger banner with Try again (the last good list stays), never an empty list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Info, Search, XCircle } from 'lucide-react'
import { Banner, useActionConfirm, useToast } from '@/design-system/components'
import { FilterBar } from '@/design-system/patterns'
import {
  GridCard, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry, type GridApi,
  type NexusGridProps,
} from '@/design-system/grid'
import { Button, FilterChip, Input, Skeleton } from '@/design-system/primitives'
import { RUN_COLUMNS, type RunCellContext, type RunCellHandlers } from './runColumns'
import { RunDetailModal } from './RunDetailModal'
import { cancelRuns, readRun, useActors, type RunsState } from './historyApi'
import {
  DEFAULT_STARTED, RUN_CHIPS, RUN_TYPES, STARTED_CHOICES, actorOptions, cancelAction, cancelResultWords, runCountWords, runsPagerWords,
  type RunChip, type RunRow,
} from './historyModel'
import s from './history.module.css'

export interface RunsFilters {
  chip: RunChip
  types: string[]
  who: string[]
  started: string
  /** HIST-2 — the search, on the server: a run name, or a SKU in the run's items. */
  q: string
}

export interface RunsPanelProps {
  runs: RunsState
  filters: RunsFilters
  onFilters: (next: RunsFilters) => void
  /** The run whose window is open (`?jobId=`), and how to open or close one. */
  openId: string | null
  onOpen: (id: string | null) => void
}

export default function RunsPanel({ runs, filters, onFilters, openId, onOpen }: RunsPanelProps) {
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const [search, setSearch] = useState('')
  const [api, setApi] = useState<GridApi<RunRow> | null>(null)
  const [ticked, setTicked] = useState<RunRow[]>([])
  const [cancelling, setCancelling] = useState(false)

  const all = runs.rows
  const rowData = useMemo(() => all ?? [], [all])
  const people = actorOptions(useActors('runs'))
  const set = useCallback((patch: Partial<RunsFilters>) => onFilters({ ...filters, ...patch }), [filters, onFilters])
  const active = (filters.chip !== 'all' ? 1 : 0) + (filters.types.length ? 1 : 0) + (filters.who.length ? 1 : 0) + (filters.started !== DEFAULT_STARTED ? 1 : 0)
  const clearFilters = useCallback(() => onFilters({ chip: 'all', types: [], who: [], started: DEFAULT_STARTED, q: '' }), [onFilters])
  // The search asks the server once typing pauses (300 ms).
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return
    const timer = window.setTimeout(() => onFilters({ ...filters, q: search }), 300)
    return () => window.clearTimeout(timer)
  }, [search, filters, onFilters])

  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])
  const cancel = cancelAction(ticked)

  const runCancel = useCallback(async (ids: readonly string[]) => {
    if (ids.length === 0) return
    const ok = await confirm.ask({
      level: 'confirm',
      title: ids.length === 1 ? 'Cancel this run?' : `Cancel ${ids.length} runs?`,
      reach: 'channel',
      consequences: ['Items not sent yet are not sent.', 'Items already sent keep their new value.'],
      confirmLabel: ids.length === 1 ? 'Cancel run' : `Cancel ${ids.length} runs`,
    })
    if (!ok) return
    setCancelling(true)
    const { cancelled, failed } = await cancelRuns(ids)
    setCancelling(false)
    const { words, tone } = cancelResultWords(cancelled, failed)
    toast(words, tone)
    clear()
    await runs.refresh()
  }, [confirm, toast, clear, runs])

  // The cells call the page through a ref that never changes identity (AG keeps its context object).
  const handlers = useRef<RunCellHandlers>({ now: new Date() })
  handlers.current = { now: new Date() }
  const context = useMemo<RunCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<RunRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: RunRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<RunRow> }) => setApi(e.api), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<RunRow> }) => setTicked(e.api.getSelectedRows()), [])
  // A row opens its run: a click (not on the tick box), or Enter on a cell (the DS grid's record pattern, WordsView).
  const onRowClicked = useCallback<NonNullable<NexusGridProps<RunRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, [role="dialog"], .ag-selection-checkbox')) return
    if (e.data) onOpen(e.data.id)
  }, [onOpen])
  const onCellKeyDown = useCallback<NonNullable<NexusGridProps<RunRow>['onCellKeyDown']>>((e) => {
    const key = e.event as KeyboardEvent | null | undefined
    if (key?.key !== 'Enter' || !e.data) return
    const target = key.target as HTMLElement | null
    if (target?.closest?.('a, button, input, [role="dialog"]')) return
    const col = 'column' in e ? e.column.getColId() : null
    if (col && col.startsWith('ag-Grid')) return
    onOpen(e.data.id)
  }, [onOpen])
  const noRowsParams = useMemo(() => (search.trim() || active > 0
    ? { title: 'No runs match this filter', message: 'Pick another status, or wait for a run to land in this one.', action: { label: 'Show all runs', onClick: () => { setSearch(''); clearFilters() } } }
    : filters.started !== 'all'
      ? { title: `No runs started in the ${STARTED_CHOICES.find((c) => c.value === filters.started)?.label.toLowerCase() ?? 'chosen time'}`, message: 'Older runs show with a longer start window.', action: { label: 'Show runs of any time', onClick: () => set({ started: 'all' }) } }
      : { title: 'No bulk runs yet', message: 'A run appears here when a schedule, an automation rule or a bulk change starts one.' }), [search, active, clearFilters, filters.started, set])

  const shown = rowData.length
  const ids = useMemo(() => rowData.map((r) => r.id), [rowData])
  const listed = openId ? (all?.find((r) => r.id === openId) ?? null) : null
  // A link to a run the list does not hold (older, or filtered out): read it on its own.
  const [alone, setAlone] = useState<RunRow | null>(null)
  useEffect(() => {
    if (!openId || listed || !all) { setAlone(null); return }
    let live = true
    void readRun(openId).then((res) => {
      if (!live) return
      if (res.ok) setAlone(res.body.job)
      else { toast(`That run could not be opened: ${res.error}`, 'danger'); onOpen(null) }
    })
    return () => { live = false }
  }, [openId, listed, all, toast, onOpen])
  const openRun = listed ?? (alone && alone.id === openId ? alone : null)

  return (
    <>
      <FilterBar
        layout="inline"
        presets={RUN_CHIPS.map((c) => (
          <FilterChip key={c.key} pressed={filters.chip === c.key} onClick={() => set({ chip: c.key })}>{c.label}</FilterChip>
        ))}
        dimensions={[
          { key: 'type', label: 'Type', kind: 'multiselect', options: RUN_TYPES.map((t) => ({ value: t.value, label: t.label })), value: filters.types, onChange: (v) => set({ types: v }), placeholder: 'All' },
          {
            key: 'who', label: 'Who', kind: 'multiselect', options: people, value: filters.who, onChange: (v) => set({ who: v }), placeholder: 'Anyone',
            heldReason: people.length === 0 ? 'Nobody has started a run yet' : null,
          },
          { key: 'started', label: 'Started', kind: 'listbox', options: STARTED_CHOICES.map((c) => ({ value: c.value, label: c.label })), value: filters.started, onChange: (v) => set({ started: v }) },
        ]}
        onClear={clearFilters}
        activeCount={active}
      />

      {runs.error && (
        <Banner
          tone="danger"
          title={all ? 'The list could not be read again. It shows what was read last.' : 'The list of runs could not be read.'}
          action={<Button size="sm" onClick={() => void runs.refresh()} heldReason={runs.loading ? 'Reading the list…' : undefined}>Try again</Button>}
        >
          {runs.error}
        </Banner>
      )}

      {(all || !runs.error) && (
        <GridCard
          toolbar={(
            <GridToolbar
              count={ticked.length > 0 ? undefined : all ? <><b>{shown.toLocaleString('en-GB')}</b> {runCountWords(shown)}</> : '—'}
              wrap
            >
              {ticked.length > 0 ? (
                <GridSelectionActions>
                  <SelectionLabel>{`${ticked.length} selected`}</SelectionLabel>
                  <Button size="sm" aria-label={cancel.label} onClick={() => void runCancel(cancel.ids)} heldReason={cancelling ? 'Cancelling… this takes a few seconds.' : cancel.heldReason}>
                    <XCircle size={13} aria-hidden /> {cancel.label}
                  </Button>
                  <Button size="sm" variant="quiet" onClick={clear}>Clear</Button>
                  <span className={s.selNote}>Retry and Roll back: open one run. Each shows what it changes first.</span>
                </GridSelectionActions>
              ) : (
                <GridSearchSlot>
                  <Input
                    size="sm"
                    leadingIcon={<Search size={13} aria-hidden />}
                    placeholder="Run name, SKU…"
                    aria-label="Search runs by name or SKU"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </GridSearchSlot>
              )}
            </GridToolbar>
          )}
          footer={all ? (
            <div className={s.pager}>
              <span>{runsPagerWords(shown, filters.started)}</span>
              <span className={s.pagerNote}>A running run updates here as it goes.</span>
            </div>
          ) : undefined}
        >
          {!all ? (
            <div className={s.pad}><Skeleton height={320} /></div>
          ) : (
            <NexusGrid<RunRow>
              domLayout="autoHeight"
              rows="two-line"
              rowData={rowData}
              columnDefs={RUN_COLUMNS}
              getRowId={getRowId}
              context={context}
              rowSelection={rowSelection}
              selectionColumnDef={selectionColumnDef}
              onGridReady={onGridReady}
              onSelectionChanged={onSelectionChanged}
              onRowClicked={onRowClicked}
              onCellKeyDown={onCellKeyDown}
              noRowsOverlayComponent={GridNoRowsOverlay}
              noRowsOverlayComponentParams={noRowsParams}
            />
          )}
        </GridCard>
      )}

      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>Open a run to see each item before → after, retry the failed ones, cancel it while it runs, or roll it back. Roll back puts back only the items that still hold this run&apos;s value.</span>
      </p>

      {openRun && (
        <RunDetailModal
          run={openRun}
          nav={ids.includes(openRun.id) ? { ids, current: openRun.id, onGo: onOpen, noun: 'run' } : undefined}
          onClose={() => onOpen(null)}
          onChanged={() => runs.refresh()}
          onCancel={(id) => runCancel([id])}
        />
      )}
      {confirm.element}
    </>
  )
}
