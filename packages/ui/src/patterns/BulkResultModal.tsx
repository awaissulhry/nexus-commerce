'use client'

/**
 * Outbound v2 (P1 §1a) — what a bulk action did, row by row, with Retry for the rows that failed (boards O02d, O19b, O13).
 *
 *   list="failed" (O02d): "3 orders got no shipment" · each failed row "<b>402-…</b> — <the API's reason>" · Close, Retry
 *     (primary).
 *   list="all" (O19b): every row with a Done/Failed tag and its detail · Retry (secondary, with its price) and the page's
 *     own actions (`extra`, its primary last). The ✕ closes.
 *
 * The title and subtitle are the page's sentence (`bulkResultWords`); `note` is the aside under the list. Retry is held
 * with a reason when the page cannot retry now; it sends only the failed ids.
 */
import { memo, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'

import { Modal } from '../components/Modal'
import { Button } from '../primitives/Button'
import { Tag } from '../primitives/Tag'
import { bulkResultLine, failedIds, type BulkResultRow } from './bulkResult'

export interface BulkResultLabels {
  close: string
  /** The tag on a row that worked (list="all"). */
  done: string
  /** The tag on a row that failed (list="all"). */
  failed: string
}

export const BULK_RESULT_LABELS: BulkResultLabels = { close: 'Close', done: 'Done', failed: 'Failed' }

export interface BulkResultModalProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  rows: readonly BulkResultRow[]
  /** Which rows the list shows: only the failed ones (default) or every row with its tag. */
  list?: 'failed' | 'all'
  /** The aside under the list ("The created shipments moved to Shipments."). */
  note?: ReactNode
  /** Retry the failed rows. Left out when nothing failed. */
  retry?: { label: string; onRetry: (ids: string[]) => void; heldReason?: string | null }
  /** The page's own footer actions after Retry (its primary last). With them there is no Close button. */
  extra?: ReactNode
  labels?: Partial<BulkResultLabels>
}

export const BulkResultModal = memo(function BulkResultModal({
  open, onClose, title, subtitle, rows, list = 'failed', note, retry, extra, labels,
}: BulkResultModalProps) {
  const words = { ...BULK_RESULT_LABELS, ...labels }
  const failed = failedIds(rows)
  const canRetry = !!retry && failed.length > 0
  const retryButton = canRetry ? (
    <Button
      variant={extra ? 'secondary' : 'primary'}
      heldReason={retry.heldReason}
      onClick={() => retry.onRetry(failed)}
    >
      {extra && <RotateCcw size={14} aria-hidden />}
      {retry.label}
    </Button>
  ) : null
  const footer = extra ? <>{retryButton}{extra}</> : <><Button onClick={onClose}>{words.close}</Button>{retryButton}</>
  const shown = list === 'all' ? rows : rows.filter(row => !row.ok)

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} size={list === 'all' ? 'lg' : 'md'} footer={footer}>
      <ul className="nds-grid-confirm-list">
        {shown.map(row => list === 'all' ? (
          <li key={row.id}>
            <Tag tone={row.ok ? 'success' : 'danger'}>{row.ok ? words.done : words.failed}</Tag> {bulkResultLine(row)}
          </li>
        ) : (
          <li key={row.id}><b>{row.label}</b>{row.reason ? ` — ${row.reason}` : ''}</li>
        ))}
      </ul>
      {note && <div className={list === 'all' ? 'nds-grid-confirm-aside spaced' : 'nds-grid-confirm-aside'}>{note}</div>}
    </Modal>
  )
})
