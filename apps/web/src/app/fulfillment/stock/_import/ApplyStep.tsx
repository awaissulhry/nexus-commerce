'use client'

/**
 * ISR v2 ST-16 — step 5 · Apply (board S11b "5 · Apply (running)" and "Done").
 *
 *   Running   the bar (applied · failed · to go), "Job #… · 132 of 176 rows · 38 rows/s · about 1 s left · progress read
 *             every second", Cancel the job (stops between batches; rows already written stay and show in History)
 *   Done      Applied 174 of 176 · 2 failed, each failed row with its reason (changed since the preview in words), the
 *             failed rows as CSV / XLSX, Retry the failed (the job's own settings), Revert this job… (once), View in
 *             History, Import another file
 *   Revert    one dialog (also opened from History): through the ledger, at most once, recorded as its own job
 */
import { CircleStop, Download, History, RotateCcw, Undo2, Upload } from 'lucide-react'
import { Banner, Card, Modal, ProgressBar } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { download, jobExportPath } from './importApi'
import { canRevert, changedSincePreview, failureWords, jobRef, progressWords, speedWords, type ImportJob } from './importModel'
import type { ImportWizard } from './useImportWizard'
import s from './import.module.css'

export interface ApplyStepProps {
  w: ImportWizard
  phone: boolean
  held: string | null
  onRevert: (job: ImportJob) => void
  onHistory: () => void
  onFileError: (words: string) => void
}

export function ApplyStep({ w, phone, held, onRevert, onHistory, onFileError }: ApplyStepProps) {
  const p = w.progress
  if (!p) return null
  if (!w.job) {
    const pct = p.total > 0 ? Math.round((p.processed / p.total) * 100) : 0
    const speed = speedWords(p)
    return (
      <Card header="5 · Apply (running)" headingLevel={2}>
        <div className={s.progress}>
          <ProgressBar ariaLabel="Rows written" value={pct} height={10} tone={p.failed > 0 ? 'partial' : 'complete'} />
          <span role="status" aria-live="polite"><b className={s.num}>{progressWords(p)}</b></span>
          <span className={s.sub}>
            Job {jobRef(p.jobId)} · {p.processed.toLocaleString('en-GB')} of {p.total.toLocaleString('en-GB')} rows{speed ? ` · ${speed}` : ''} · progress read every second.
            Cancel stops between batches; rows already written stay and show in History.
          </span>
          <span>
            <Button size="sm" touch={phone} heldReason={held ?? (w.cancelling ? 'Asking the job to stop…' : TERMINAL_HELD(p.status))} onClick={() => void w.cancelJob()}>
              <CircleStop size={14} aria-hidden /> Cancel the job
            </Button>
          </span>
        </div>
      </Card>
    )
  }

  const job = w.job
  const failed = (job.results ?? []).filter((r) => !r.applied && !!r.error && r.error !== 'unresolved')
  const changed = changedSincePreview(job.results ?? [])
  const retryable = (job.results ?? []).some((r) => !r.applied && typeof r.quantity === 'number')
  const wrote = job.succeeded
  const title = job.status === 'CANCELLED'
    ? `Cancelled · ${wrote} of ${job.totalRows} applied before it stopped`
    : job.status === 'FAILED'
      ? `The job failed · ${wrote} of ${job.totalRows} applied`
      : `Applied ${wrote} of ${job.totalRows}${job.failed ? ` · ${job.failed} failed` : ''}${job.skipped ? ` · ${job.skipped} skipped` : ''}`
  const tone = job.status === 'APPLIED' && !job.failed ? 'success' : job.status === 'FAILED' ? 'danger' : 'warning'
  const file = async (scope: 'failed' | 'all', format: 'csv' | 'xlsx') => {
    const err = await download(jobExportPath(job.id, scope, format), `stock-import-${scope}-${job.id.slice(-6)}.${format}`)
    if (err) onFileError(err)
  }
  return (
    <Card header="Done" headingLevel={2}>
      <div className={s.cardBody}>
        <Banner tone={tone} title={title}>
          {failed.length > 0 && (
            <ul className={s.failList}>
              {failed.slice(0, 8).map((r, i) => <li key={`${r.raw}-${i}`}><span className={s.mono}>{r.sku || r.raw}</span>: {failureWords(r.error)}</li>)}
              {failed.length > 8 && <li className={s.sub}>and {failed.length - 8} more: download the failed rows.</li>}
            </ul>
          )}
          {changed > 0 && <p className={s.sub}>{changed} {changed === 1 ? 'product was' : 'products were'} sold or received after the preview: Retry previews {changed === 1 ? 'it' : 'them'} again on today’s numbers.</p>}
          {job.errorSummary && <p className={s.sub}>{job.errorSummary}</p>}
        </Banner>
        <div className={s.row}>
          {retryable && (
            <Button size="sm" touch={phone} heldReason={held ?? (w.busy ? 'Matching the SKUs…' : null)} onClick={() => void w.retry(job)}>
              <RotateCcw size={14} aria-hidden /> Retry the {job.failed || failed.length} failed (job’s own settings)
            </Button>
          )}
          {canRevert(job) && (
            <Button size="sm" touch={phone} heldReason={held} onClick={() => onRevert(job)}><Undo2 size={14} aria-hidden /> Revert this job…</Button>
          )}
          <Button size="sm" variant="link" touch={phone} onClick={onHistory}><History size={14} aria-hidden /> View in History</Button>
        </div>
        <div className={s.between}>
          {failed.length > 0 ? (
            <span className={s.row}>
              <Button size="sm" variant="quiet" touch={phone} onClick={() => void file('failed', 'csv')}><Download size={13} aria-hidden /> Failed rows CSV</Button>
              <Button size="sm" variant="quiet" touch={phone} onClick={() => void file('failed', 'xlsx')}><Download size={13} aria-hidden /> XLSX</Button>
            </span>
          ) : <span />}
          <Button size="sm" variant="primary" touch={phone} onClick={w.reset}><Upload size={14} aria-hidden /> Import another file</Button>
        </div>
      </div>
    </Card>
  )
}

const TERMINAL_HELD = (status: string) => (status === 'APPLYING' ? null : 'The job has ended')

/** Revert a job: confirm, then one POST; the server reverts at most once (409 says why). */
export function RevertDialog({ job, busy, error, phone, onClose, onConfirm }: { job: ImportJob; busy: boolean; error: string | null; phone: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      title={`Revert ${job.filename ?? 'this import'}?`}
      footer={<>
        <Button touch={phone} onClick={onClose}>Keep it</Button>
        <Button touch={phone} variant="danger" heldReason={busy ? 'Reverting…' : null} onClick={onConfirm}><Undo2 size={14} aria-hidden /> Revert the job</Button>
      </>}
    >
      <div className={s.cardBody}>
        <p className={s.foot}>
          Every warehouse change of job {jobRef(job.id)} ({job.succeeded} {job.succeeded === 1 ? 'row' : 'rows'}) is booked back through the ledger as its own job, and channel numbers it wrote go back to what they were.
          A job can be reverted once. Sales since the import are kept.
        </p>
        {error && <Banner tone="danger" title="Not reverted">{error}</Banner>}
      </div>
    </Modal>
  )
}
