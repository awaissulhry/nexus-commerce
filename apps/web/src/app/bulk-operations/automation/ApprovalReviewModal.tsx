'use client'

/**
 * Bulk operations › Automation › Waiting for approval › Review (AUTO-1, board Automation-approvals, Review pop-up).
 *   header   the rule · "14 price changes · queued today 10:43 · expires in 21 h"
 *   facts    Started by · Action · Changes (pill)
 *   table    Product | the value now → new, read NOW (`GET …/:id/preview`, up to 25 rows) · "Showing 25 of 140."
 *   footer   Close · Reject… · Approve (held without 'Price edit' for a price change)
 */
import { useEffect, useState } from 'react'
import { Banner, KeyValue, Modal, SummaryTable } from '@/design-system/components'
import { ChangeValue } from '@/design-system/grid'
import { Button, Pill, Skeleton } from '@/design-system/primitives'
import { dayAndTime, runType } from '../history/historyModel'
import { readApprovalPreview, type ApprovalPreview } from './automationApi'
import {
  PRICE_APPROVE_HELD, approvalCause, approvalChanges, approvalCountWords, approvalProducts, approvalWhat, changesPill, expiresWords, valueText,
  type ApprovalRow,
} from './automationModel'
import s from './automation.module.css'

export interface ApprovalReviewModalProps {
  approval: ApprovalRow | null
  canPrice: boolean
  /** Ids being decided now (the buttons are held). */
  busy: boolean
  onClose: () => void
  onApprove: (row: ApprovalRow) => void
  onReject: (row: ApprovalRow) => void
}

export function ApprovalReviewModal({ approval, canPrice, busy, onClose, onApprove, onReject }: ApprovalReviewModalProps) {
  const [preview, setPreview] = useState<ApprovalPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const id = approval?.id ?? null

  useEffect(() => {
    if (!id) return
    let live = true
    setPreview(null)
    setError(null)
    void readApprovalPreview(id).then((r) => {
      if (!live) return
      if (r.ok) setPreview(r.preview); else setError(r.error)
    })
    return () => { live = false }
  }, [id, attempt])

  if (!approval) return null
  const changes = approvalChanges(approval)
  const products = approvalProducts(approval)
  const q = dayAndTime(approval.createdAt)
  const e = expiresWords(approval.expiresAt)
  const noun = changes.prices ? 'price ' : changes.stock ? 'stock ' : ''
  const sub = `${products != null ? `${products.toLocaleString('en-GB')} ${noun}${approvalCountWords(products)} · ` : ''}queued ${q.day.toLowerCase()} ${q.time} · ${e.words.toLowerCase()}`
  const held = busy ? 'Deciding…' : changes.prices && !canPrice ? PRICE_APPROVE_HELD : undefined

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={approval.ruleName}
      subtitle={sub}
      footer={(
        <>
          <Button onClick={onClose}>Close</Button>
          <span className="grow" />
          <Button onClick={() => onReject(approval)} heldReason={busy ? 'Deciding…' : undefined}>Reject…</Button>
          <Button variant="primary" onClick={() => onApprove(approval)} heldReason={held}>Approve</Button>
        </>
      )}
    >
      <div className={s.reviewBody}>
        <KeyValue
          dense
          items={[
            { label: 'Started by', value: approvalCause(approval) },
            { label: 'Action', value: approvalWhat(approval) },
            { label: 'Changes', value: <Pill tone="warning">{changesPill(changes)}</Pill> },
          ]}
        />
        {error && (
          <Banner tone="danger" title="What it would change could not be read." action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
            {error}
          </Banner>
        )}
        {!preview && !error && <Skeleton height={160} />}
        {preview && preview.steps.map((step, i) => {
          if (step.error) return <Banner key={i} tone="warning" title="This change cannot be previewed now.">{step.error}</Banner>
          if (step.affectedCount == null) return <p key={i} className={s.held}>This change was queued before previews were kept.</p>
          const shown = step.sampleItems.length
          return (
            <div key={i} className={s.reviewBody}>
              <SummaryTable
                label={`${step.actionType ? runType(step.actionType) : 'Changes'} waiting for approval`}
                columns={['Product', step.actionType ? runType(step.actionType) : 'Value']}
                stackOnPhone
                rows={step.sampleItems.map((item) => ({
                  id: item.id,
                  cells: [
                    <span key="p"><span className={s.mono}>{item.sku ?? '—'}</span>{item.name ? ` · ${item.name}` : ''}</span>,
                    item.status === 'skipped'
                      ? <span key="v" className={s.held}>Left out{item.reason ? `: ${item.reason}` : ''}</span>
                      : <ChangeValue key="v" compact hideLabels changes={[{ label: 'Value', from: valueText(item.currentValue), to: valueText(item.newValue) }]} />,
                  ],
                }))}
              />
              <p className={s.tableMore}>
                {step.affectedCount === 0
                  ? 'Nothing matches any more: approving makes a job that changes nothing.'
                  : `Showing ${shown.toLocaleString('en-GB')} of ${step.affectedCount.toLocaleString('en-GB')}. Values as they would be now.`}
              </p>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
