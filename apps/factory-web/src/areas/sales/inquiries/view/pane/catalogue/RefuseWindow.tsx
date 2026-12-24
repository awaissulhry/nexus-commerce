'use client'

import { XCircle } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { refuseHeld, REFUSE_MAX } from '../../../catalogue-model'
import type { Notice, Phrase } from '../../../model'
import { NoticeLine, useWords } from '../../../parts'

/** The no to a sent order, with the words the customer reads: ONE window, opened beside the Incoming list and on the order's own page. */
export function RefuseWindow({ number, customer, reason, busy, offline = false, notice, onReason, onSubmit, onClose }: { readonly number: string; readonly customer: string; readonly reason: string; readonly busy: boolean; readonly offline?: boolean; readonly notice: Notice | null; readonly onReason: (reason: string) => void; readonly onSubmit: () => void; readonly onClose: () => void }) {
  const { t, say } = useWords()
  const held: Phrase | null = busy ? { key: 'common.working' } : refuseHeld(reason, offline)
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={t('catalogue.refuseTitle', { number })}
      subtitle={customer}
      footer={
        <span className="fw-inq-buttons">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" heldReason={say(held)} onClick={onSubmit}>
            <XCircle size={14} aria-hidden /> {t('catalogue.refuse')}
          </Button>
        </span>
      }
    >
      <div className="fw-inq-dialog">
        <NoticeLine notice={notice} />
        <Field label={t('catalogue.refuseReason')} hint={t('catalogue.refuseHint')}>
          <Textarea value={reason} rows={4} honourRows maxLength={REFUSE_MAX} onChange={(event) => onReason(event.target.value)} />
        </Field>
        {reason.trim() && (
          <Banner tone="info" title={t('catalogue.refusePreview', { customer })}>
            <p className="fw-inq-text">{reason.trim()}</p>
          </Banner>
        )}
      </div>
    </Modal>
  )
}
