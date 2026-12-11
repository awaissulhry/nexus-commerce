'use client'

/**
 * Outbound › Shipments — what a bulk Mark shipped or Void did, row by row (O19b's frame, printedModel.stepResultWords).
 * Shipped / Voided (success) · Failed (danger, a definite no: the only rows "Retry failed" sends, after asking again) ·
 * Not sure (warning, no known outcome: the row waits for the next read) · Voided, not recorded (warning, open the order).
 * Built from DS parts (Modal, Tag, Button) and the DS confirm-list classes, as BuyResultModal.
 */
import { RotateCcw } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import type { StepResultWords } from './printedModel'

export interface StepResultModalProps {
  words: StepResultWords | null
  onClose: () => void
  retry: { heldReason: string | null; onRetry: () => void } | null
}

export function StepResultModal({ words, onClose, retry }: StepResultModalProps) {
  if (!words) return null
  const footer = (
    <>
      {retry && words.retryLabel && (
        <Button heldReason={retry.heldReason} onClick={retry.onRetry}>
          <RotateCcw size={14} aria-hidden /> {words.retryLabel}
        </Button>
      )}
      <Button variant="primary" onClick={onClose}>Close</Button>
    </>
  )
  return (
    <Modal open onClose={onClose} title={words.title} subtitle={words.subtitle} size="lg" footer={footer}>
      <ul className="nds-grid-confirm-list">
        {words.rows.map((row) => (
          <li key={row.id}>
            <Tag tone={row.tag.tone}>{row.tag.text}</Tag> {[row.label, row.reason].filter(Boolean).join(' · ')}
          </li>
        ))}
      </ul>
      <div className="nds-grid-confirm-aside spaced">{words.aside}</div>
    </Modal>
  )
}
