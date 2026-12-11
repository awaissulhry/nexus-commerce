'use client'

/**
 * Outbound › Shipments — what a bulk label buy did (board O19b), row by row. The DS BulkResultModal knows only Done and
 * Failed and retries every failed row; a label buy has two more outcomes that must never be retried or called "failed":
 *
 *   Bought (success) · Failed (danger, nothing bought: the only rows Retry sends) · Not sure (warning, no known outcome:
 *   the row waits for the next read) · Bought, not recorded (warning, money moved: open the order)
 *
 * Footer as O19b: Retry failed (n) · € (secondary; it asks again at the prices on screen now), Print all as one PDF
 * (Coming later), Open n labels (primary). Built from DS parts (Modal, Tag, Button) and the DS confirm-list classes.
 */
import { Printer, RotateCcw } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'

export interface BuyResultWords {
  title: string
  subtitle: string
  rows: ReadonlyArray<{ id: string; label: string; tag: { tone: 'success' | 'danger' | 'warning'; text: string }; detail: string; reason?: string }>
  openLabel: string | null
}

export interface BuyResultModalProps {
  open: boolean
  onClose: () => void
  words: BuyResultWords
  retry: { label: string; heldReason: string | null; onRetry: () => void } | null
  pdfHeld: string
  onOpenLabels: (() => void) | null
}

export function BuyResultModal({ open, onClose, words, retry, pdfHeld, onOpenLabels }: BuyResultModalProps) {
  const footer = (
    <>
      {retry && (
        <Button heldReason={retry.heldReason} onClick={retry.onRetry}>
          <RotateCcw size={14} aria-hidden /> {retry.label}
        </Button>
      )}
      <Button heldReason={pdfHeld}><Printer size={14} aria-hidden /> Print all as one PDF <Tag tone="neutral">Coming later</Tag></Button>
      {onOpenLabels && words.openLabel && <Button variant="primary" onClick={onOpenLabels}>{words.openLabel}</Button>}
      {!onOpenLabels && <Button variant="primary" onClick={onClose}>Close</Button>}
    </>
  )
  return (
    <Modal open={open} onClose={onClose} title={words.title} subtitle={words.subtitle} size="lg" footer={footer}>
      <ul className="nds-grid-confirm-list">
        {words.rows.map((row) => (
          <li key={row.id}>
            <Tag tone={row.tag.tone}>{row.tag.text}</Tag> {[row.label, row.detail, row.reason].filter(Boolean).join(' · ')}
          </li>
        ))}
      </ul>
      <div className="nds-grid-confirm-aside spaced">Labels bought here are in Label printed. Each opens in its own tab to print.</div>
    </Modal>
  )
}
