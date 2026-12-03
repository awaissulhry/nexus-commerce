'use client'

import { useState } from 'react'
import { Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'

/** The reason's length the server takes (product/styles contracts updateStyleBody.overrideReason). */
const REASON = { min: 3, max: 500 } as const

/**
 * owr-s4-f10 (finish walk W4; the Owner, 2026-12-04: "in manufacturing, everything should be able to be overridden") — "Change anyway":
 * how a product with a released revision is sized is frozen (prototype prod.js:71-73), yet the person who keeps the product's facts may
 * change it with a written reason (3 to 500 characters), kept in the audit. The window asks for the reason; nothing changes before it.
 */
export function ChangeAnywayWindow({ revision, busy, onCancel, onConfirm }: { revision: number | null; busy: boolean; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const t = useT('products')
  const [reason, setReason] = useState('')
  const held = busy ? t('held.busy') : reason.trim().length < REASON.min ? t('sizesAnyway.held') : null
  return (
    <Modal
      open
      onClose={onCancel}
      size="sm"
      title={t('sizesAnyway.title')}
      footer={
        <>
          <Button onClick={onCancel}>{t('common.back')}</Button>
          <Button variant="danger" heldReason={held} onClick={() => onConfirm(reason.trim())}>
            {t('sizesAnyway.go')}
          </Button>
        </>
      }
    >
      <p>{t('sizesAnyway.line', { revision: revision ?? 1 })}</p>
      <Field label={t('sizesAnyway.reason')}>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={REASON.max} autoFocus />
      </Field>
    </Modal>
  )
}
