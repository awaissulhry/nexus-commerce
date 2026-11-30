'use client'

import { Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import type { BookCustomer } from '../api'
import { BOOK_NS, deleteOutcome } from '../model'

/**
 * owr-s3-2 — "Delete …?" (design ccBinModal + askModal; the Owner, 26 Nov; R30 a): ONE question first, with what will happen — no order
 * and no payment: deleted; with orders or payments: moved to the archive, so the money book stays right (it can come back). One
 * customer (the customer page) or the selection (the bulk bar). A centred window, 520 wide (a sheet on a phone).
 */
export function DeleteWindow({ customers, busy, onCancel, onDelete }: { customers: readonly BookCustomer[]; busy: boolean; onCancel: () => void; onDelete: () => void }) {
  const t = useT(BOOK_NS)
  const count = customers.length
  if (count === 0) return null
  const { deleted, archived } = deleteOutcome(customers)
  const title = count === 1 ? t('bin.one', { name: customers[0]!.name }) : t('bin.many', { count })
  return (
    <Modal
      open
      onClose={onCancel}
      size="md"
      className="fw-bk-win"
      title={
        <span className="fw-bk-mtitle">
          <span className="fw-bk-micon fw-bk-tone-red" aria-hidden>
            <Trash2 size={18} />
          </span>
          <span>{title}</span>
        </span>
      }
      footer={
        <>
          <Button onClick={onCancel}>{t('win.cancel')}</Button>
          <Button variant="danger" onClick={onDelete} heldReason={busy ? t('grid.saving') : null}>
            <Trash2 size={14} aria-hidden />
            {count === 1 ? t('bin.go') : t('bin.goMany', { count })}
          </Button>
        </>
      }
    >
      <p className="fw-bk-ask">
        {deleted > 0 ? t('bin.deleted', { count: deleted }) : null} {archived > 0 ? t('bin.archived', { count: archived }) : null}
      </p>
    </Modal>
  )
}
