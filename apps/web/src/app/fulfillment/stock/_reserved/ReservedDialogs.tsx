'use client'

/**
 * ISR v2 ST-5 — Stock › Reserved's dialogs (DS Modal; Esc closes, the focus goes back to the button that opened it):
 *
 *   ConfirmDialog          "Release 1 unit?" / "Write off 2 units?" / "Release 3 reservations?" — one press, one write
 *   NewReservationDialog   S05 "New reservation": a SKU, an own warehouse, units, why (Manual · Promotion · Damaged ·
 *                          Quarantine · For an order + its order id), a note. Manual / Promotion / Damaged / Quarantine go
 *                          to POST /api/stock/holds; For an order to POST /api/stock/reserve (PENDING_ORDER). The server's
 *                          refusal keeps its words (INSUFFICIENT_AVAILABLE, NO_STOCK_LEVEL, PROTECTED_LOCATION …).
 */
import { useState } from 'react'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import { parseCount } from '../_overview/countModel'
import { resolveProduct } from '../_window/productWindowApi'
import { refusedHere } from '../_window/WindowDialogs'
import { placeHold, type NewHoldReason, type WriteAnswer } from './reservedApi'
import s from './reserved.module.css'

export function ConfirmDialog({ title, subtitle, confirm, cancel, busyWords, onConfirm, onClose, danger }: {
  title: string; subtitle: string; confirm: string; cancel: string; busyWords: string; onConfirm: () => Promise<void>; onClose: () => void; danger?: boolean
}) {
  const narrow = useNarrow()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (busy) return
    setBusy(true)
    try { await onConfirm() } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title={title}
      footer={<>
        <Button data-autofocus touch={narrow} onClick={onClose}>{cancel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} touch={narrow} heldReason={busy ? busyWords : null} onClick={() => void go()}>{confirm}</Button>
      </>}>
      <p className={s.confirmLine}>{subtitle}</p>
    </Modal>
  )
}

const WHY: ReadonlyArray<{ id: NewHoldReason; label: string; hint: string }> = [
  { id: 'MANUAL_HOLD', label: 'Manual', hint: 'Kept back by hand until you release it.' },
  { id: 'PENDING_ORDER', label: 'For an order', hint: 'Kept for one order; it ends by itself when the order ships or is cancelled.' },
  { id: 'PROMOTION', label: 'Promotion', hint: 'Kept for a promotion or a bundle until you release it.' },
  { id: 'DAMAGED', label: 'Damaged', hint: 'Stays on the shelf, off sale and off the listings; release it or write it off.' },
  { id: 'QUARANTINE', label: 'Quarantine', hint: 'Stays on the shelf, off sale and off the listings; release it or write it off.' },
]

export interface Warehouse { id: string; code: string }

export function NewReservationDialog({ warehouses, onClose, onDone }: {
  warehouses: readonly Warehouse[]
  onClose: () => void
  onDone: (a: WriteAnswer, words: string) => void
}) {
  const narrow = useNarrow()
  const [sku, setSku] = useState('')
  const [loc, setLoc] = useState(warehouses[0]?.id ?? '')
  const [qty, setQty] = useState('1')
  const [why, setWhy] = useState<NewHoldReason>('MANUAL_HOLD')
  const [orderId, setOrderId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [skuError, setSkuError] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const n = parseCount(qty)
  const qtyError = n === null ? 'Type a whole number.' : n <= 0 ? 'Reserve at least 1.' : null
  const held = busy ? 'Reserving…'
    : !sku.trim() ? 'Type the SKU.'
      : !loc ? 'No own warehouse to reserve at.'
        : qtyError ?? (why === 'PENDING_ORDER' && !orderId.trim() ? 'Type the order number.' : null)
  const code = warehouses.find((w) => w.id === loc)?.code ?? ''
  const save = async () => {
    if (held || n === null) return
    setBusy(true)
    setSkuError(null)
    setRefused(null)
    try {
      const found = await resolveProduct(sku.trim(), null)
      if (!found.ok || !found.body) { setSkuError(found.words ?? 'No product has this SKU.'); return }
      const a = await placeHold({ productId: found.body.id, locationId: loc, quantity: n, reason: why, ...(why === 'PENDING_ORDER' ? { orderId: orderId.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
      if (refusedHere(a)) { setRefused(a.error ?? 'The server said no. Nothing was reserved.'); return }
      onDone(a, `${n} × ${sku.trim()} reserved at ${code}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} size="sm" title="New reservation" subtitle="Reserved units stay on the shelf and leave Available"
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <Button variant="primary" touch={narrow} heldReason={held} onClick={() => void save()}>Reserve</Button>
      </>}>
      <form className={s.dialogForm} onSubmit={(e) => { e.preventDefault(); void save() }}>
        {refused && <Banner tone="danger" title="Not reserved">{refused}</Banner>}
        <Field label="SKU" error={skuError} hint="A size’s own SKU: a parent holds no units.">
          <Input touch={narrow} autoFocus value={sku} onChange={(e) => { setSku(e.target.value); setSkuError(null) }} aria-label="SKU" />
        </Field>
        <div className={s.two}>
          <Field label="Warehouse">
            <Select touch={narrow} value={loc} onChange={(e) => setLoc(e.target.value)}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
            </Select>
          </Field>
          <Field label="Units" error={qty.trim() ? qtyError : null}>
            <Input touch={narrow} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Units to reserve" />
          </Field>
        </div>
        <Field label="Why" hint={WHY.find((w) => w.id === why)?.hint}>
          <Select touch={narrow} value={why} onChange={(e) => setWhy(e.target.value as NewHoldReason)}>
            {WHY.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </Select>
        </Field>
        {why === 'PENDING_ORDER'
          ? <Field label="Order number" hint="As it stands on the order."><Input touch={narrow} value={orderId} onChange={(e) => setOrderId(e.target.value)} aria-label="Order number" /></Field>
          : <Field label="Note" hint="Kept with the reservation’s movement."><Input touch={narrow} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" /></Field>}
      </form>
    </Modal>
  )
}
