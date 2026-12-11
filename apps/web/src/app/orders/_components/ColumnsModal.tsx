'use client'

/**
 * Orders › All orders — "Columns…" (the ⋯ menu): the old list's column picker, kept until the Owner decides (lead ruling
 * Q6, 2026-12-11). One tick per column of the lens on screen; Order and Outbound always show. The grid remembers the
 * choice with its layout (the saved views' `columnVisibility`).
 */
import { useEffect, useState } from 'react'
import { Modal } from '@/design-system/components'
import type { GridApi } from '@/design-system/grid'
import { Button, Checkbox } from '@/design-system/primitives'
import type { OrderRowView } from '../_lib/ordersListOutbound'
import s from '../orders.module.css'

/** Columns a person may hide: every one but the order itself and the way to Outbound. */
const FIXED = new Set(['order', 'outbound'])

interface ColumnsModalProps {
  open: boolean
  onClose: () => void
  /** The grid on screen; null while it is not drawn. */
  api: () => GridApi<OrderRowView> | null
}

export function ColumnsModal({ open, onClose, api }: ColumnsModalProps) {
  const [cols, setCols] = useState<Array<{ id: string; name: string; visible: boolean }>>([])
  useEffect(() => {
    if (!open) return
    const grid = api()
    setCols((grid?.getColumns() ?? [])
      .filter((c) => !FIXED.has(c.getColId()) && !c.getColId().startsWith('ag-Grid'))
      .map((c) => ({ id: c.getColId(), name: c.getColDef().headerName ?? c.getColId(), visible: c.isVisible() })))
  }, [open, api])
  const toggle = (id: string, visible: boolean) => {
    api()?.setColumnsVisible([id], visible)
    setCols((list) => list.map((c) => (c.id === id ? { ...c, visible } : c)))
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      sheet
      title="Columns"
      subtitle="Order and Outbound always show."
      footer={<Button data-autofocus onClick={onClose}>Done</Button>}
    >
      {cols.length === 0 ? (
        <p>The grid is not on screen.</p>
      ) : (
        <div className={s.columnList}>
          {cols.map((c) => (
            <Checkbox key={c.id} label={c.name} checked={c.visible} onChange={(e) => toggle(c.id, e.target.checked)} />
          ))}
        </div>
      )}
    </Modal>
  )
}
