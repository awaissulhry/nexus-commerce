'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import type { Money, Payment } from '../api'
import { BOOK_NS } from '../model'

/**
 * owr-s3-3 — "Take this payment out?" (design payOffModal, R28 a): a wrong payment is the brand's own to take out; the window says the
 * payment, when and how, what stays open after, and that "What changed" keeps it. A centred window, 520 wide (a sheet on a phone).
 */
export function PayOffWindow({ name, payment, money: sums, words, onCancel, onTakeOut }: {
  name: string
  payment: Payment
  money: Money | undefined
  words: { readonly money: (minor: number) => string; readonly day: (day: string, short?: boolean) => string; readonly method: string }
  onCancel: () => void
  /** Takes it out; answers the refusal's words, or null when it was taken. */
  onTakeOut: () => Promise<string | null>
}) {
  const t = useT(BOOK_NS)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const after = Math.max(0, (sums?.open ?? 0) + payment.amount)
  const go = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const refused = await onTakeOut()
      if (refused) setProblem(refused)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onCancel}
      size="md"
      className="fw-book-win"
      width={520} // owr-s3-13 (owr-b-18 18.1; prototype `.modal.paymodal` v2.css:852): the design's 520 from the frame, not book.css
      // owr-s3-8 (look C-15): the shared window tile (factory Modal icon + tone, BASE owr-b-10: the design's rounded red tile with ×)
      icon={X}
      tone="red"
      title={
        <span className="fw-book-mtitle-t">
          <span>{t('off.title')}</span>
          <small>{name}</small>
        </span>
      }
      footer={
        <>
          <Button onClick={onCancel}>{t('win.cancel')}</Button>
          <Button variant="danger" onClick={() => void go()} heldReason={busy ? t('grid.saving') : null}>
            <X size={14} aria-hidden />
            {t('off.go')}
          </Button>
        </>
      }
    >
      <div className="fw-book-winbody">
        <div className="fw-book-money is-three">
          <div>
            <div className="fw-book-money-k">{t('off.payment')}</div>
            <div className="fw-book-money-v">{words.money(payment.amount)}</div>
          </div>
          <div>
            <div className="fw-book-money-k">{t('off.whenHow')}</div>
            <div className="fw-book-money-v is-sm">{`${words.day(payment.paidOn, true)} · ${words.method}`}</div>
          </div>
          <div className="is-owe">
            <div className="fw-book-money-k">{t('off.after')}</div>
            <div className="fw-book-money-v">{words.money(after)}</div>
          </div>
        </div>
        <p className="fw-book-ask">{t('off.body')}</p>
        {problem ? (
          <p className="fw-book-refused" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}
