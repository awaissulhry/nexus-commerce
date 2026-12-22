'use client'

import { useEffect, useId, useState } from 'react'
import { Check, Tag } from 'lucide-react'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { LABEL_REASONS } from '@nexus/factory-domain/quality/release/basket'
import { Field } from '@nexus/ui/components'
import { FloorButton } from '@nexus/ui/floor'
import { Modal, Textarea } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import './check.css'

/**
 * "Without the label: why?" — no garment label can be printed for this basket, and whoever may release it says why it goes without one:
 * one tap on a reason, or their own words. The record keeps the reason (the fixed ones in English). View only.
 */
export type LabelAction = { readonly type: 'labelOpen' } | { readonly type: 'labelReason'; readonly reason: string } | { readonly type: 'labelClose' }

export function LabelSheet({ open, language, onAction }: { readonly open: boolean; readonly language: string; readonly onAction: (action: LabelAction) => void }) {
  const tb = useT(BASKET_NS)
  const labels = useFloorWindowLabels()
  const id = useId()
  const [own, setOwn] = useState('')
  useEffect(() => {
    if (open) setOwn('')
  }, [open])
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const words = own.trim()
  return (
    <Modal open={open} onClose={() => onAction({ type: 'labelClose' })} title={tb('check.withoutTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
      <div className="fw-floor-dialog-body">
        {LABEL_REASONS.map((reason) => (
          <FloorButton key={reason.code} size="lg" variant="secondary" block icon={<Tag />} onClick={() => onAction({ type: 'labelReason', reason: reason.words.en })}>
            {reason.words[lang]}
          </FloorButton>
        ))}
        <Field label={tb('check.withoutOwn')} htmlFor={id}>
          <Textarea id={id} value={own} rows={2} maxLength={OVERRIDE_REASON.max} onChange={(event) => setOwn(event.target.value)} />
        </Field>
        <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={words.length >= OVERRIDE_REASON.min ? null : tb('check.withoutHeld')} onClick={() => onAction({ type: 'labelReason', reason: words })}>
          {tb('check.withoutTake')}
        </FloorButton>
      </div>
    </Modal>
  )
}
