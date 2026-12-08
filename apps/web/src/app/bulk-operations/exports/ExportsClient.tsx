'use client'

/**
 * Bulk operations › Exports › Recent (EXP-1, board Exports-recent): the recent files in a grid card, newest first.
 *   toolbar  the count · a search by name — or, while rows are ticked, "Delete N…" and Clear · how often the list
 *            reads itself again
 *   grid     ☐ · Name · What · Format · Rows · Made by · When · Status · Download + Delete… (exportColumns.tsx)
 *   footer   "Showing 1–8 of 8"
 *   note     cost columns follow the rights of the person who made the export; Delete is for good
 * A failed read is a danger banner with Try again (the last good list stays), never an empty list.
 */
import { useCallback, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Info, Search, Trash2 } from 'lucide-react'
import { Banner, Listbox, useActionConfirm, useToast } from '@/design-system/components'
import {
  GridCard, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, GridToolbar, NexusGrid, SelectionLabel, gridGeometry,
  type GridApi,
} from '@/design-system/grid'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { EXPORT_COLUMNS, type ExportCellContext, type ExportCellHandlers } from './exportColumns'
import { deleteExports, downloadExport, type ExportJobsState } from './exportsApi'
import {
  REFRESH_CHOICES, countWords, deleteLabel, deleteQuestion, deleteResultWords, downloadHeld, searchRows, type ExportJobRow,
} from './exportsModel'
import s from './exports.module.css'

export interface ExportsClientProps {
  jobs: ExportJobsState
  /** Why this person may not delete (no export right), or null. */
  deleteHeld: string | null
  /** Open New export (the empty list's button). */
  onNew: () => void
  /** Why New export is held, or undefined. */
  newHeld?: string
}

export default function ExportsClient({ jobs, deleteHeld, onNew, newHeld }: ExportsClientProps) {
  const { toast } = useToast()
  const confirm = useActionConfirm()
  const [search, setSearch] = useState('')
  const [api, setApi] = useState<GridApi<ExportJobRow> | null>(null)
  const [ticked, setTicked] = useState<ExportJobRow[]>([])
  const [deleting, setDeleting] = useState(false)

  const all = jobs.rows
  const rowData = useMemo(() => (all ? searchRows(all, search) : []), [all, search])

  const clear = useCallback(() => { if (api && !api.isDestroyed()) api.deselectAll() }, [api])

  const remove = useCallback(async (rows: readonly ExportJobRow[]) => {
    if (rows.length === 0) return
    const ok = await confirm.ask({ level: 'confirm', ...deleteQuestion(rows) })
    if (!ok) return
    setDeleting(true)
    const { deleted, failed } = await deleteExports(rows.map((r) => r.id))
    setDeleting(false)
    const { words, tone } = deleteResultWords(deleted, failed)
    toast(words, tone)
    clear()
    await jobs.refresh()
  }, [confirm, toast, clear, jobs])

  const download = useCallback(async (row: ExportJobRow) => {
    if (downloadHeld(row)) return
    const res = await downloadExport(row)
    if ('error' in res) toast(res.error, 'danger')
  }, [toast])

  // The cells call the page through a ref that never changes identity (AG keeps its context object).
  const handlers = useRef<ExportCellHandlers>({ download: () => {}, remove: () => {}, deleteHeld: null, now: new Date() })
  handlers.current = {
    download: (row) => { void download(row) },
    remove: (row) => { void remove([row]) },
    deleteHeld,
    now: new Date(),
  }
  const context = useMemo<ExportCellContext>(() => ({ get current() { return handlers.current } }), [])

  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ExportJobRow>>['rowSelection']>>(() => ({
    mode: 'multiRow', checkboxes: true, headerCheckbox: true, enableClickSelection: false,
  }), [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false }), [])
  const getRowId = useCallback((p: { data: ExportJobRow }) => p.data.id, [])
  const onGridReady = useCallback((e: { api: GridApi<ExportJobRow> }) => setApi(e.api), [])
  const onSelectionChanged = useCallback((e: { api: GridApi<ExportJobRow> }) => setTicked(e.api.getSelectedRows()), [])
  const noRowsParams = useMemo(() => (search.trim()
    ? { title: 'No export matches', message: 'Clear the search to see every export.', action: { label: 'Clear the search', onClick: () => setSearch('') } }
    : {
        title: 'No exports yet',
        message: 'A file of products, listings or stock appears here once you make one.',
        action: <Button size="sm" variant="primary" onClick={onNew} heldReason={newHeld}>New export</Button>,
      }), [search, onNew, newHeld])

  const shown = rowData.length
  const held = deleting ? 'Deleting… this takes a few seconds.' : deleteHeld ?? undefined

  return (
    <>
      {jobs.error && (
        <Banner
          tone="danger"
          title={all ? 'The list could not be read again. It shows what was read last.' : 'The list of exports could not be read.'}
          action={<Button size="sm" onClick={() => void jobs.refresh()} heldReason={jobs.loading ? 'Reading the list…' : undefined}>Try again</Button>}
        >
          {jobs.error}
        </Banner>
      )}

      {(all || !jobs.error) && (
        <GridCard
          toolbar={(
            <GridToolbar
              count={ticked.length > 0
                ? <><b>{ticked.length.toLocaleString('en-US')}</b> selected</>
                : all ? <><b>{shown.toLocaleString('en-US')}</b> {countWords(shown)}</> : '—'}
              right={(
                <Listbox
                  size="sm"
                  ariaLabel="Refresh the list"
                  options={REFRESH_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
                  value={String(jobs.everyMinutes)}
                  onChange={(v) => jobs.setEveryMinutes(Number(v))}
                  width={176}
                />
              )}
            >
              {ticked.length > 0 ? (
                <GridSelectionActions>
                  <Button size="sm" variant="danger-outline" aria-label={deleteLabel(ticked.length)} onClick={() => void remove(ticked)} heldReason={held}>
                    <Trash2 size={13} aria-hidden /> <SelectionLabel>{deleteLabel(ticked.length)}</SelectionLabel>
                  </Button>
                  <Button size="sm" variant="link" onClick={clear}>Clear</Button>
                </GridSelectionActions>
              ) : (
                <GridSearchSlot>
                  <Input
                    size="sm"
                    leadingIcon={<Search size={13} aria-hidden />}
                    placeholder="Export name…"
                    aria-label="Search exports"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </GridSearchSlot>
              )}
            </GridToolbar>
          )}
          footer={all ? (
            <span className={s.pagerWords}>
              {shown === 0 ? 'Showing 0 of 0' : `Showing 1–${shown.toLocaleString('en-US')} of ${shown.toLocaleString('en-US')}`}
            </span>
          ) : undefined}
        >
          {!all ? (
            <div className={s.pad}><Skeleton height={240} /></div>
          ) : (
            <NexusGrid<ExportJobRow>
              domLayout="autoHeight"
              rows="two-line"
              rowData={rowData}
              columnDefs={EXPORT_COLUMNS}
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
      )}

      <p className={s.note}>
        <Info size={14} aria-hidden className={s.noteIcon} />
        <span>Cost columns are in a file only when the person who made the export may see costs. Delete removes the file and its row for good.</span>
      </p>

      {confirm.element}
    </>
  )
}
