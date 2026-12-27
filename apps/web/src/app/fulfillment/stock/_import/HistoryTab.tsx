'use client'

/**
 * ISR v2 ST-16 — the History tab (board S11b "History tab"): the last 50 imports, newest first.
 *
 *   Job · When · By · File · Mode (SET · Both) · Location · Applied / failed · State (Applied, Partial, Reverted 3 Dec,
 *   a running job's own bar) · Details · Revert… · Failed rows
 *
 * Details opens the job (every row's result, both files, Retry the failed with the job's settings, Revert). A running
 * job is read again every 4 s until it ends.
 */
import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Download, RotateCcw, Undo2 } from 'lucide-react'
import { Banner, Modal, ProgressBar } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, NexusGrid, numericColumn, rendererOwnsKeyboard,
  type ColDef, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { dayWords, whenWords } from '../../_lib/whenWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { download, jobExportPath, readJob } from './importApi'
import { canRevert, failureWords, jobModeWords, jobRef, jobState, pageOf, type ImportJob, type JobResult } from './importModel'
import s from './import.module.css'

export interface HistoryContext {
  revertedAt: (id: string | null | undefined) => string | null
  held: string | null
  onDetails: (job: ImportJob) => void
  onRevert: (job: ImportJob) => void
  onFailed: (job: ImportJob) => void
}
type Cell = ICellRendererParams<ImportJob, unknown, { ref: RefObject<HistoryContext> }>

const JobCell = memo(function JobCell({ data }: Cell) {
  return data ? <span className={s.mono} title={data.id}>{jobRef(data.id)}</span> : null
})
const StateCell = memo(function StateCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  if (data.status === 'APPLYING') {
    const pct = data.totalRows > 0 ? Math.round(((data.processedRows ?? 0) / data.totalRows) * 100) : 0
    return <span className={s.cellLines}><ProgressBar ariaLabel={`Job ${jobRef(data.id)} running`} value={pct} height={5} /><span className={s.sub}>{data.processedRows ?? 0} of {data.totalRows}</span></span>
  }
  const st = jobState(data, ctx.revertedAt(data.revertedByJobId), (at) => dayWords(at))
  return <span className={s.cellLines}><Tag tone={st.tone}>{st.words}</Tag>{data.revertedByJobId && data.revertedByJobId !== 'PENDING' && <span className={s.sub}>reverted once · {jobRef(data.revertedByJobId)}</span>}</span>
})
const ActionsCell = memo(function ActionsCell({ data, context }: Cell) {
  const ctx = context?.ref.current
  if (!data || !ctx) return null
  return (
    <span className={s.nowrap} onClick={(e) => e.stopPropagation()}>
      <Button size="sm" variant="quiet" onClick={() => ctx.onDetails(data)}>Details</Button>
      {canRevert(data) && <Button size="sm" variant="quiet" heldReason={ctx.held} onClick={() => ctx.onRevert(data)}>Revert…</Button>}
      {data.failed > 0 && <Button size="sm" variant="quiet" onClick={() => ctx.onFailed(data)}><Download size={13} aria-hidden /> Failed rows</Button>}
    </span>
  )
})

const COLUMNS: ColDef<ImportJob>[] = [
  { colId: 'job', headerName: 'Job', cellRenderer: JobCell, width: 84 },
  { colId: 'when', headerName: 'When', valueGetter: (p) => whenWords(p.data?.appliedAt ?? p.data?.createdAt), width: 124 },
  { colId: 'by', headerName: 'By', valueGetter: (p) => p.data?.createdBy ?? '—', width: 100 },
  { colId: 'file', headerName: 'File', valueGetter: (p) => p.data?.filename ?? '(no file)', minWidth: 130, flex: 1 },
  { colId: 'mode', headerName: 'Mode', valueGetter: (p) => (p.data ? jobModeWords(p.data) : ''), width: 136 },
  { colId: 'location', headerName: 'Location', valueGetter: (p) => p.data?.locationCode ?? '', width: 100 },
  { colId: 'applied', headerName: 'Applied / failed', valueGetter: (p) => (p.data ? `${p.data.succeeded} / ${p.data.failed}` : ''), width: 112, ...numericColumn },
  { colId: 'state', headerName: 'State', cellRenderer: StateCell, width: 148, autoHeight: true },
  { colId: 'actions', headerName: '', cellRenderer: ActionsCell, width: 280, pinned: 'right', suppressKeyboardEvent: rendererOwnsKeyboard },
]
const DEFAULT_COLDEF: ColDef<ImportJob> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }
const ROW_ID: NonNullable<NexusGridProps<ImportJob>['getRowId']> = (p) => p.data.id

export interface HistoryTabProps {
  jobs: ImportJob[] | null
  readFailed: boolean
  error: string | null
  reading: boolean
  onRetry: () => void
  held: string | null
  phone: boolean
  onRevert: (job: ImportJob) => void
  onRetryRows: (job: ImportJob) => void
  onFileError: (words: string) => void
  openJobId: string | null
  onOpenJob: (id: string | null) => void
}

export function HistoryTab({ jobs, readFailed, error, reading, onRetry, held, phone, onRevert, onRetryRows, onFileError, openJobId, onOpenJob }: HistoryTabProps) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const byId = useMemo(() => new Map((jobs ?? []).map((j) => [j.id, j] as const)), [jobs])
  const ctxRef = useRef<HistoryContext>(null as unknown as HistoryContext)
  ctxRef.current = {
    revertedAt: (id) => (id ? byId.get(id)?.createdAt ?? null : null),
    held,
    onDetails: (j) => onOpenJob(j.id),
    onRevert,
    onFailed: (j) => { void download(jobExportPath(j.id, 'failed', 'csv'), `stock-import-failed-${j.id.slice(-6)}.csv`).then((e) => { if (e) onFileError(e) }) },
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const shown = pageOf(jobs ?? [], page, pageSize)

  let body
  if (readFailed) body = <div className={s.emptyCentre}><ReadError thing="the import history" error={error} shown={false} onRetry={onRetry} reading={reading} /></div>
  else if (!jobs) body = <GridLoadingOverlay rows={5} />
  else if (!jobs.length) body = <div className={s.emptyCentre}><GridNoRowsOverlay title="No imports yet" message="An applied import shows here with who ran it, what it wrote, and Revert." /></div>
  else body = <NexusGrid<ImportJob> domLayout="autoHeight" rows="two-line" density="compact" rowData={shown} getRowId={ROW_ID} columnDefs={COLUMNS} defaultColDef={DEFAULT_COLDEF} context={context} suppressCellFocus={false} />

  return (
    <>
      <GridCard
        toolbar={<GridToolbar count={jobs ? <><b>{jobs.length}</b> {jobs.length === 1 ? 'import' : 'imports'} · newest first · the last 50 are kept here</> : undefined} />}
        footer={jobs && jobs.length > 0 ? <AreaGridFooter offset={(page - 1) * pageSize} pageSize={pageSize} total={jobs.length} onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} /> : undefined}
      >
        {body}
      </GridCard>
      {openJobId && (
        <JobDialog
          id={openJobId}
          listed={byId.get(openJobId) ?? null}
          phone={phone}
          held={held}
          onClose={() => onOpenJob(null)}
          onRevert={onRevert}
          onRetryRows={onRetryRows}
          onFileError={onFileError}
        />
      )}
    </>
  )
}

type ResultRow = JobResult & { key: string }
const RESULT_COLUMNS: ColDef<ResultRow>[] = [
  { colId: 'raw', headerName: 'In your file', valueGetter: (p) => p.data?.raw ?? '', minWidth: 150, flex: 1 },
  { colId: 'sku', headerName: 'SKU', valueGetter: (p) => p.data?.sku ?? '', minWidth: 150, flex: 1 },
  { colId: 'qty', headerName: 'Qty', valueGetter: (p) => p.data?.quantity ?? '—', width: 80, ...numericColumn },
  { colId: 'wh', headerName: 'Warehouse', valueGetter: (p) => (p.data?.warehouseApplied ? 'written' : '—'), width: 110 },
  { colId: 'ch', headerName: 'Channel', valueGetter: (p) => (p.data?.channelApplied ? 'written' : '—'), width: 100 },
  { colId: 'result', headerName: 'Result', valueGetter: (p) => (p.data?.applied ? 'Applied' : failureWords(p.data?.error ?? 'skipped')), minWidth: 260, flex: 2, wrapText: true, autoHeight: true },
]
const RESULT_ROW_ID: NonNullable<NexusGridProps<ResultRow>['getRowId']> = (p) => p.data.key
const RESULT_COLDEF: ColDef<ResultRow> = { sortable: false, resizable: true, suppressHeaderMenuButton: true }

/** One job: its rows, its files, Retry the failed (job's own settings), Revert. */
function JobDialog({ id, listed, phone, held, onClose, onRevert, onRetryRows, onFileError }: {
  id: string; listed: ImportJob | null; phone: boolean; held: string | null
  onClose: () => void; onRevert: (job: ImportJob) => void; onRetryRows: (job: ImportJob) => void; onFileError: (words: string) => void
}) {
  const [job, setJob] = useState<ImportJob | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const listedAt = listed?.progressAt ?? listed?.appliedAt ?? listed?.status
  useEffect(() => {
    let alive = true
    readJob(id).then((a) => { if (!alive) return; if (a.ok) { setJob(a.value); setFailed(null) } else setFailed(a.error) })
    return () => { alive = false }
  }, [id, listedAt])
  const j = job ?? listed
  const results = job?.results ?? []
  const file = (scope: 'failed' | 'all', format: 'csv' | 'xlsx') => {
    void download(jobExportPath(id, scope, format), `stock-import-${scope}-${id.slice(-6)}.${format}`).then((e) => { if (e) onFileError(e) })
  }
  const unique = useMemo<ResultRow[]>(() => results.map((r, i) => ({ ...r, key: String(i) })), [results])
  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={j ? `Import ${jobRef(j.id)} · ${j.filename ?? '(no file)'}` : 'Import'}
      subtitle={j ? `${whenWords(j.createdAt)} · ${jobModeWords(j)} · ${j.locationCode}${j.createdBy ? ` · by ${j.createdBy}` : ''}` : undefined}
      footer={j ? <>
        <span className={s.row}>
          {results.some((r) => !r.applied) && <Button size="sm" variant="quiet" touch={phone} onClick={() => file('failed', 'csv')}><Download size={13} aria-hidden /> Failed rows</Button>}
          {results.length > 0 && <Button size="sm" variant="quiet" touch={phone} onClick={() => file('all', 'xlsx')}><Download size={13} aria-hidden /> All rows (XLSX)</Button>}
        </span>
        <span className={s.row}>
          {results.some((r) => !r.applied && typeof r.quantity === 'number') && (
            <Button size="sm" touch={phone} heldReason={held} onClick={() => { onRetryRows({ ...j, results }); onClose() }}><RotateCcw size={13} aria-hidden /> Retry the failed (job’s own settings)</Button>
          )}
          {canRevert(j) && <Button size="sm" touch={phone} heldReason={held} onClick={() => onRevert(j)}><Undo2 size={13} aria-hidden /> Revert…</Button>}
        </span>
      </> : undefined}
    >
      <div className={s.cardBody}>
        {failed && <Banner tone="danger" title="The job was not read">{failed}</Banner>}
        {j && (
          <span className={s.row}>
            <Tag tone={jobState(j).tone}>{jobState(j).words}</Tag>
            <span><b className={s.num}>{j.succeeded}</b> applied</span>
            {j.failed > 0 && <span className={s.danger}><b className={s.num}>{j.failed}</b> failed</span>}
            {j.skipped > 0 && <span className={s.muted}><b className={s.num}>{j.skipped}</b> skipped</span>}
          </span>
        )}
        {j?.errorSummary && <p className={s.foot}>{j.errorSummary}</p>}
        {!job && !failed ? <GridLoadingOverlay rows={4} />
          : results.length === 0 ? <p className={s.foot}>No per-row results are kept for this job.</p>
            : (
              <>
                <NexusGrid<ResultRow> domLayout="autoHeight" density="compact" rowData={pageOf(unique, page, 50)} getRowId={RESULT_ROW_ID} columnDefs={RESULT_COLUMNS} defaultColDef={RESULT_COLDEF} />
                {unique.length > 50 && <AreaGridFooter offset={(page - 1) * 50} pageSize={50} total={unique.length} onPage={(o) => setPage(Math.floor(o / 50) + 1)} onPageSize={() => undefined} />}
              </>
            )}
      </div>
    </Modal>
  )
}
