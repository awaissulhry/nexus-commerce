'use client'

/**
 * Replenishment › Suggestions — "Dismiss n suggestions" (board R03): a reason from the list and the person's own words,
 * sent as the route's one free-text reason (`bulkModel.dismissReason`). A dismissed suggestion comes back after 14 days,
 * or sooner if it turns more urgent (decisions stick, A7).
 */
import { useState } from 'react'
import { Modal } from '@/design-system/components'
import { Button, Input, Radio } from '@/design-system/primitives'
import { DISMISS_RULE, DISMISS_RULE_MANY } from '../_lib/dismissed'
import { DISMISS_REASONS } from './bulkModel'
import type { SuggestionRow } from './suggestionsModel'
import s from './suggestions.module.css'

export interface DismissModalProps {
  rows: readonly SuggestionRow[]
  heldReason: string | null
  onClose: () => void
  /** The reason choice and the person's words. */
  onDismiss: (choice: string, words: string) => void
}

export function DismissModal({ rows, heldReason, onClose, onDismiss }: DismissModalProps) {
  const [choice, setChoice] = useState<string>('')
  const [words, setWords] = useState('')
  const n = rows.length
  const skus = rows.slice(0, 4).map(r => r.sku).join(', ') + (n > 4 ? ` +${n - 4} more` : '')
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      title={`Dismiss ${n} ${n === 1 ? 'suggestion' : 'suggestions'}`}
      subtitle={`${skus}. ${n === 1 ? DISMISS_RULE : DISMISS_RULE_MANY}`}
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" heldReason={heldReason} onClick={() => onDismiss(choice, words)}>Dismiss {n}</Button>
        </>
      )}
    >
      <fieldset className={s.reasons}>
        <legend className={s.popTitle}>Reason</legend>
        {DISMISS_REASONS.map(r => (
          <Radio key={r} name="dismiss-reason" label={r} value={r} checked={choice === r} onChange={() => setChoice(r)} />
        ))}
      </fieldset>
      <label className={s.reasons}>
        <span className={s.popTitle}>Your words (optional)</span>
        <Input value={words} onChange={e => setWords(e.target.value)} placeholder="Spring stock arrives with PO-2611" />
      </label>
    </Modal>
  )
}
