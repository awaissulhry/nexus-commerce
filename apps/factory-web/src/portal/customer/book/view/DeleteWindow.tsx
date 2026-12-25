'use client'

import { useState } from 'react'
import { Archive, Eraser, Trash2 } from 'lucide-react'
import { Button, RadioCard } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import type { BookCustomer } from '../api'
import { BOOK_NS, deleteOutcome } from '../model'

/**
 * owr-s3-2 — "Delete …?" (design ccBinModal + askModal; the Owner, 26 Nov; R30 a): ONE question first, with what will happen — no order
 * and no payment: deleted; with orders or payments: moved to the archive, so the money book stays right (it can come back). One
 * customer (the customer page) or the selection (the bulk bar). A centred window, 520 wide (a sheet on a phone). The counts come from
 * each customer's `archivesOnDelete` (the server's: an order or a payment), so "archived" is said truthfully.
 *
 * owr-s3-3 (lead 68; GDPR art. 17 — no design draws it, kept by law): for ONE customer with orders or payments a second choice, "Erase
 * the personal data": the orders and the money stay, the name, contacts, addresses and links go (`onErase`).
 *
 * owr-s3-8 (look C-4, C-21): the window's icon tile is the shared one (factory Modal `icon` + `tone`, BASE owr-b-10: the design's
 * rounded tile), and each choice wears its icon tile at the left and its round mark at the right (design `.choice`).
 */
export function DeleteWindow({ customers, busy, onCancel, onDelete, onErase }: { customers: readonly BookCustomer[]; busy: boolean; onCancel: () => void; onDelete: () => void; onErase?: () => void }) {
  const t = useT(BOOK_NS)
  const [choice, setChoice] = useState<'archive' | 'erase'>('archive')
  const count = customers.length
  if (count === 0) return null
  const { deleted, archived } = deleteOutcome(customers)
  const title = count === 1 ? t('bin.one', { name: customers[0]!.name }) : t('bin.many', { count })
  const erasable = count === 1 && archived === 1 && !!onErase
  const erase = erasable && choice === 'erase'
  return (
    <Modal
      open
      onClose={onCancel}
      size="md"
      className="fw-book-win"
      width={520} // owr-s3-13 (owr-b-18 18.1; prototype `.modal.paymodal` v2.css:852): the design's 520 from the frame, not book.css
      icon={Trash2}
      tone="red"
      title={title}
      footer={
        <>
          <Button onClick={onCancel}>{t('win.cancel')}</Button>
          <Button variant="danger" onClick={erase ? onErase : onDelete} heldReason={busy ? t('grid.saving') : null}>
            {erase ? <Eraser size={14} aria-hidden /> : <Trash2 size={14} aria-hidden />}
            {erase ? t('bin.goErase') : count === 1 ? t('bin.go') : t('bin.goMany', { count })}
          </Button>
        </>
      }
    >
      {erasable ? (
        <div className="fw-book-choices" role="radiogroup" aria-label={title}>
          <RadioCard
            name="fw-bk-bin"
            checked={choice === 'archive'}
            selected={choice === 'archive'}
            onChange={() => setChoice('archive')}
            title={
              <span className="fw-book-choice">
                <span className="fw-book-chi" aria-hidden>
                  <Archive size={17} />
                </span>
                {t('bin.choiceArchive')}
              </span>
            }
            description={t('bin.archived', { count: 1 })}
          />
          <RadioCard
            name="fw-bk-bin"
            checked={choice === 'erase'}
            selected={choice === 'erase'}
            onChange={() => setChoice('erase')}
            title={
              <span className="fw-book-choice">
                <span className="fw-book-chi" aria-hidden>
                  <Eraser size={17} />
                </span>
                {t('bin.choiceErase')}
              </span>
            }
            description={t('bin.choiceEraseSub')}
          />
        </div>
      ) : (
        <p className="fw-book-ask">
          {deleted > 0 ? t('bin.deleted', { count: deleted }) : null} {archived > 0 ? t('bin.archived', { count: archived }) : null}
        </p>
      )}
    </Modal>
  )
}
