'use client'

import { XCircle } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { refuseHeld, REFUSE_MAX, type AnsweredBy } from '../../../catalogue-model'
import type { Notice, Phrase } from '../../../model'
import { NoticeLine, useWords } from '../../../parts'

export interface RefuseWindowProps {
  readonly number: string
  readonly customer: string
  readonly reason: string
  readonly busy: boolean
  readonly offline?: boolean
  readonly notice: Notice | null
  /** Somebody answered it while the reason was being typed: who, and how. */
  readonly answered?: AnsweredBy | null
  readonly onReason: (reason: string) => void
  readonly onSubmit: () => void
  readonly onClose: () => void
}

/**
 * The no to a sent order, with the words the customer reads: ONE window, opened beside the Incoming list and on the order's own page. When it was
 * answered meanwhile, nothing can be sent any more: the window says who did what, and the typed reason stays there to be read and copied.
 */
export function RefuseWindow({ number, customer, reason, busy, offline = false, notice, answered = null, onReason, onSubmit, onClose }: RefuseWindowProps) {
  const { t, say, when } = useWords()
  const held: Phrase | null = busy ? { key: 'common.working' } : refuseHeld(reason, offline)
  const late = busy ? null : answered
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
            {t(late ? 'common.close' : 'common.cancel')}
          </Button>
          {late ? null : (
            <Button variant="danger" heldReason={say(held)} onClick={onSubmit}>
              <XCircle size={14} aria-hidden /> {t('catalogue.refuse')}
            </Button>
          )}
        </span>
      }
    >
      <div className="fw-inq-dialog">
        {late ? (
          <Banner tone="warning" title={late.who === null ? t(`catalogue.answered.nameless.${late.how}`, { customer }) : t(`catalogue.answered.${late.how}`, { who: late.who, at: when(late.at) })}>
            {t(reason.trim() ? 'catalogue.answered.reasonKept' : 'catalogue.answered.nothingSent')}
          </Banner>
        ) : (
          <NoticeLine notice={notice} />
        )}
        <Field label={t(late ? 'catalogue.answered.yourReason' : 'catalogue.refuseReason')} {...(late ? {} : { hint: t('catalogue.refuseHint') })}>
          <Textarea value={reason} rows={4} honourRows maxLength={REFUSE_MAX} readOnly={late !== null} onChange={(event) => onReason(event.target.value)} />
        </Field>
        {!late && reason.trim() ? (
          <Banner tone="info" title={t('catalogue.refusePreview', { customer })}>
            <p className="fw-inq-text">{reason.trim()}</p>
          </Banner>
        ) : null}
      </div>
    </Modal>
  )
}
