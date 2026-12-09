'use client'

/**
 * Bulk operations › Automation › Waiting for approval › Reject (AUTO-1, board Automation-approvals, Reject pop-up):
 * what rejecting changes, an optional reason, Cancel · Reject.
 */
import { useEffect, useState } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Textarea } from '@/design-system/primitives'
import { REJECT_CONSEQUENCES } from './automationModel'
import s from './automation.module.css'

export interface RejectModalProps {
  /** How many changes are being rejected; 0 = closed. */
  count: number
  busy: boolean
  onClose: () => void
  onReject: (reason: string | null) => void
}

export function RejectModal({ count, busy, onClose, onReject }: RejectModalProps) {
  const [reason, setReason] = useState('')
  useEffect(() => { if (count > 0) setReason('') }, [count])
  if (count === 0) return null
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={count === 1 ? 'Reject this change?' : `Reject ${count} changes?`}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={() => onReject(reason.trim() || null)} heldReason={busy ? 'Rejecting…' : undefined}>Reject</Button>
        </>
      )}
    >
      <div className={s.reviewBody}>
        <section aria-labelledby="reject-what">
          <h3 id="reject-what" className={s.blockTitle}>What this changes</h3>
          <ul className={s.list}>{REJECT_CONSEQUENCES.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
        <Field label="Reason (optional)">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why these should not run" rows={3} />
        </Field>
      </div>
    </Modal>
  )
}
