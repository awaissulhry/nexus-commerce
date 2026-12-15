'use client'

/**
 * ISR v2 IN-8 — the scan edges drawn on the Receive desk: I24 "several open shipments → pick one" and I24 "no open line"
 * (a barcode says no product with it has an open line, IB-8).
 */
import { useState } from 'react'
import { AlertCircle, Check } from 'lucide-react'
import { Modal } from '@/design-system/components'
import { Button, RadioCard, Tag } from '@/design-system/primitives'
import { NO_MATCH_HINT, barcodeNoMatchWords, looksLikeBarcode, pickTitle, type PickRow } from './scanEdges'
import s from './receive.module.css'

export function ScanPickerModal({ code, rows, onPick, onClose }: { code: string; rows: PickRow[]; onPick: (row: PickRow) => void; onClose: () => void }) {
  const [picked, setPicked] = useState(rows[0]?.shipmentId ?? '')
  const row = rows.find((r) => r.shipmentId === picked) ?? rows[0]
  const name = row?.title.split(' · ')[0] ?? 'it'
  return (
    <Modal
      open
      size="md"
      title={pickTitle(code, rows.length)}
      subtitle="Pick the one this box came with. The oldest expected is first; Enter takes it."
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel · Esc</Button>
          <span className="grow" />
          <Button variant="primary" autoFocus onClick={() => row && onPick(row)} heldReason={row ? null : 'Pick a shipment'}><Check size={14} aria-hidden /> Open {name} · +1</Button>
        </>
      )}
    >
      <form
        className={s.dialog}
        onSubmit={(e) => { e.preventDefault(); if (row) onPick(row) }}
      >
        <div role="radiogroup" aria-label="Open shipments with this item" className={s.dialog}>
          {rows.map((r) => (
            <RadioCard
              key={r.shipmentId}
              name="scan-pick"
              value={r.shipmentId}
              checked={picked === r.shipmentId}
              selected={picked === r.shipmentId}
              onChange={() => setPicked(r.shipmentId)}
              title={r.title}
              description={<>{r.sub}{r.oldest ? <> · <Tag tone="info">oldest, first</Tag></> : null} · <b>{r.toGo}</b> to go</>}
            />
          ))}
        </div>
        <p className={s.info}>Not sure? Scan the packing list or the PO number: that shipment opens and the item goes onto it.</p>
      </form>
    </Modal>
  )
}

/** I24 no match: what to do with the item; a barcode says no product with it has an open line (IB-8). */
export function NoMatchPanel({ code, title, onWrongItem, onAside, wrongHeld }: {
  code: string
  title: string
  onWrongItem: (() => void) | null
  onAside: () => void
  wrongHeld?: string | null
}) {
  return (
    <div className={s.noMatch} role="alert">
      <div className={s.noMatchBox}>
        <AlertCircle size={18} aria-hidden />
        <span className={s.tileMain}>
          <b>{title}</b>
          <span>{NO_MATCH_HINT}</span>
        </span>
        <span className={s.row}>
          {onWrongItem && <Button touch onClick={onWrongItem} heldReason={wrongHeld ?? null}>Wrong item…</Button>}
          <Button touch variant="quiet" onClick={onAside}>Put aside</Button>
        </span>
      </div>
      {looksLikeBarcode(code) ? <p className={s.info}>{barcodeNoMatchWords(code)}</p> : null}
    </div>
  )
}
