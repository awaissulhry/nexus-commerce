'use client'

/**
 * ISR v2 IN-5 — Receive from the window (footer Receive, Fill all expected, a line's Receive n). Until the Receive desk
 * (IN-7, board I20) is built this small dialog does the window's receiving: units arriving now per open line, one QC
 * bucket for the count, sent as new totals with the total the screen saw (`receive-line.ts`), so a line another
 * receiver moved books nothing and the window says so (409, I19).
 */
import { useMemo, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { Banner, Modal, useNarrow } from '@/design-system/components'
import { Button, Input, SegmentedControl } from '@/design-system/primitives'
import { receiveBody, type ReceiveQc, type ReceiveRow } from './windowModel'
import s from './window.module.css'

const QC_CHOICES: Array<{ value: ReceiveQc; label: string; hint: string }> = [
  { value: 'PASS', label: 'Good', hint: 'into stock now' },
  { value: 'HOLD', label: 'Held', hint: 'counted, not in stock until decided' },
  { value: 'FAIL', label: 'Failed', hint: 'counted, not in stock' },
]

export interface ReceiveDialogProps {
  title: string
  rows: ReceiveRow[]
  busy: boolean
  /** Why receiving is held (no permission); null = it can. */
  held: string | null
  onClose: () => void
  onSend: (items: Array<Record<string, unknown>>, units: number) => void
}

export function ReceiveDialog({ title, rows: start, busy, held, onClose, onSend }: ReceiveDialogProps) {
  const narrow = useNarrow()
  const [rows, setRows] = useState(start)
  const [qc, setQc] = useState<ReceiveQc>('PASS')
  const body = useMemo(() => receiveBody(rows, qc), [rows, qc])
  const open = rows.filter((r) => r.open > 0 || r.qty.trim())
  const firstFilled = rows.find((r) => r.qty.trim())?.itemId ?? open[0]?.itemId
  const setQty = (itemId: string, qty: string) => setRows((rs) => rs.map((r) => (r.itemId === itemId ? { ...r, qty } : r)))
  const sendHeld = busy ? 'Working…' : held ?? (body.bad.length ? `Not a whole number: ${body.bad.join(', ')}` : body.units === 0 ? 'Enter the units that arrived.' : null)
  return (
    <Modal open onClose={onClose} size="lg" title={`Receive · ${title}`} subtitle="Units arriving now, per line. Nothing is booked until you press Receive."
      footer={<>
        <Button touch={narrow} onClick={onClose}>Cancel</Button>
        <span className="grow" />
        <Button variant="primary" touch={narrow} heldReason={sendHeld} onClick={() => onSend(body.items, body.units)}>
          <ScanLine size={14} aria-hidden /> Receive {body.units > 0 ? `${body.units} unit${body.units === 1 ? '' : 's'}` : ''}
        </Button>
      </>}>
      <div className={s.stack}>
        {!open.length && <Banner tone="info" title="Every line has all its units">Over-receiving is booked on the Receive desk.</Banner>}
        <div className={s.qcChoice}>
          <span className={s.label}>These units are</span>
          <SegmentedControl ariaLabel="These units are" size="sm" value={qc} onChange={(v) => setQc(v as ReceiveQc)}
            options={QC_CHOICES.map((c) => ({ value: c.value, label: c.label }))} />
          <span className={s.muted}>{QC_CHOICES.find((c) => c.value === qc)?.hint}</span>
        </div>
        <div role="table" aria-label="Units arriving now" className={s.table}>
          <div role="row" className={`${s.tr} ${s.receiveRow} ${s.th}`}>
            <span role="columnheader">Product</span>
            <span role="columnheader" className={s.right}>Received</span>
            <span role="columnheader" className={s.right}>Arriving now</span>
          </div>
          {open.map((r) => (
            <div key={r.itemId} role="row" className={`${s.tr} ${s.receiveRow}`}>
              <span role="cell">
                <span className="nds-cell-title-row">{r.title}</span>
                <span className="nds-cell-sub"><span className="nds-cell-sku">{r.sku}</span>{r.variant && <span>{r.variant}</span>}</span>
              </span>
              <span role="cell" className={s.right}>{r.shown} of {r.expected}</span>
              <span role="cell" className={s.right}>
                <Input
                  type="number" inputMode="numeric" min={0} step={1} className={s.qtyInput}
                  aria-label={`Units of ${r.sku} arriving now (${r.open} not here yet)`}
                  placeholder={String(r.open)} value={r.qty}
                  data-autofocus={r.itemId === firstFilled ? true : undefined}
                  onChange={(e) => setQty(r.itemId, e.target.value)}
                />
              </span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
