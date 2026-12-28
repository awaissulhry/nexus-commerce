'use client'

/**
 * "Do you really want this?", one window for the whole app: `await confirm({ title, description, confirmLabel, tone })` through
 * `useConfirm()` (ConfirmProvider.tsx). New build of 25 December 2026 on the design system's window: long words scroll inside it, its foot
 * stays, it stands over a drawer by itself, and on a phone the buttons are as high as everywhere.
 */
import type { ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'danger', onConfirm, onClose, busy = false }: {
  open: boolean
  title: string
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'warning' | 'info'
  onConfirm: () => void | Promise<void>
  onClose: () => void
  busy?: boolean
}) {
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} size="sm" busy={busy} title={title}
      // The focus starts on Cancel: an Enter by mistake must not delete.
      footer={<><Button data-autofocus onClick={onClose} heldReason={busy ? 'One moment…' : null}>{cancelLabel}</Button><Button variant={tone === 'danger' ? 'danger' : 'primary'} heldReason={busy ? 'One moment…' : null} onClick={() => void onConfirm()}>{confirmLabel}</Button></>}>
      <div>{description ?? 'Are you sure?'}</div>
    </Modal>
  )
}
