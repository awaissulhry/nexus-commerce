'use client'

/**
 * ISR v2 IN-8 — I46 "Undo the last receipt?" from This session (Undo on the newest save, or the U key). The receipt is
 * read back from its shipment, then booked back as a lower total through the same receive route as the window's
 * "Undo last receipt" (`sessionUndo` → `undoBody`: key `undo:<receipt id>`, the total the screen saw). A line that moved
 * answers 409 and nothing happens; a lost answer is tried again with the same key.
 */
import { useCallback, useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { whenWords } from '../../_lib/whenWords'
import { getShipment, postReceive } from './receiveApi'
import { lineTitle, receiveAnswer, type ReceiveItemBody, type ReceiveShipment, type SessionRow } from './receiveModel'
import { sessionUndo, undoneRow, type SessionUndo } from './scanEdges'
import s from './receive.module.css'

export interface UndoLastProps {
  row: SessionRow
  onClose: () => void
  /** Booked: the correction's log row. */
  onDone: (row: SessionRow) => void
  feedback: (kind: 'good' | 'bad') => void
  held?: string | null
}

export function UndoLastModal({ row, onClose, onDone, feedback, held = null }: UndoLastProps) {
  const [undo, setUndo] = useState<SessionUndo | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ words: string; retry: boolean } | null>(null)

  const load = useCallback(async () => {
    setReadError(null)
    const res = await getShipment<ReceiveShipment>(row.shipmentId)
    if (res.status === 200 && res.body) {
      const u = sessionUndo(row, res.body)
      if (u) setUndo(u)
      else setReadError('This shipment has no receipt to undo.')
    } else setReadError(res.status == null ? 'Nexus did not answer.' : (res.body as { error?: string } | null)?.error ?? `Nexus answered ${res.status}.`)
  }, [row])
  useEffect(() => { void load() }, [load])

  const doUndo = useCallback(async () => {
    if (!undo || undo.held || busy) return
    setBusy(true)
    setRefusal(null)
    try {
      const res = await postReceive(row.shipmentId, undo.body as unknown as { items: ReceiveItemBody[] })
      const answer = receiveAnswer(res.status, res.body)
      if (answer.kind === 'booked') {
        feedback('good')
        onDone(undoneRow(row, undo, Date.now()))
        return
      }
      feedback('bad')
      // A lost answer: the same key books once, so Try again sends exactly this again.
      setRefusal({ words: answer.sentence, retry: answer.kind === 'unknown' })
      if (answer.kind !== 'unknown') void load()
    } finally {
      setBusy(false)
    }
  }, [undo, busy, row, feedback, onDone, load])

  const minus = undo ? undo.view.line.quantityReceived - undo.view.after : 0
  const r = undo?.view.receipt
  const parts = undo?.view.parts ?? []
  const unitsOf = (...qc: string[]) => parts.reduce((n, p) => n + (qc.includes((p.qcStatus ?? 'PASS').toUpperCase()) ? p.quantity : 0), 0)
  const onHold = unitsOf('HOLD'), failed = unitsOf('FAIL'), good = minus - onHold - failed
  const one = [good, onHold, failed].filter((n) => n > 0).length === 1
  const result = [[good, 'good'], [onHold, 'on hold'], [failed, 'failed']].filter(([n]) => Number(n) > 0).map(([n, word]) => (one ? word : `${n} ${word}`)).join(' · ')
  const heldWords = held ?? (busy ? 'Undoing…' : !undo ? 'Reading…' : undo.held)

  return (
    <Modal
      open
      size="md"
      title="Undo the last receipt?"
      subtitle="Only the newest receipt of this session, one at a time."
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Keep it</Button>
          <span className="grow" />
          {refusal?.retry
            ? <Button variant="primary" onClick={() => void doUndo()} heldReason={busy ? 'Undoing…' : null}>Try again</Button>
            : <Button variant="primary" autoFocus onClick={() => void doUndo()} heldReason={heldWords}><Undo2 size={14} aria-hidden /> Undo · −{minus || row.units}</Button>}
        </>
      )}
    >
      <div className={s.dialog}>
        {readError ? <Banner tone="danger" title="Could not read the receipt">{readError}</Banner> : null}
        {refusal ? <Banner tone={refusal.retry ? 'warning' : 'danger'} title={refusal.retry ? 'Not sure it was undone' : 'Not undone'}>{refusal.words}</Banner> : null}
        {!undo && !readError ? <Skeleton height={140} /> : null}
        {undo && r ? (
          <>
            <div className={s.lineHead}>
              <span className={s.tileMain}>
                <span className={s.tileTitle} title={lineTitle(undo.view.line as never)}>{lineTitle(undo.view.line as never)}</span>
                <span className={s.tileSku}>{undo.view.line.sku}</span>
              </span>
            </div>
            <div className={s.facts}>
              <div className={s.fact}>
                <span className={s.factLabel}>Receipt</span>
                <b>{whenWords(r.receivedAt)}</b>
                <span className={s.muted}>{row.who || 'Not recorded'}</span>
              </div>
              <div className={s.fact}>
                <span className={s.factLabel}>Units</span>
                <b>+{minus}</b>
                <span className={s.muted}>{[result, r.lotNumber ? `lot ${r.lotNumber}` : '', r.binCode ? `bin ${r.binCode}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
              <div className={s.fact}>
                <span className={s.factLabel}>Stock</span>
                <b>{good ? `−${good}` : '0'}</b>
                <span className={s.muted}>{good ? [undo.shipment.warehouse, r.binCode ? `bin ${r.binCode}` : ''].filter(Boolean).join(' · ') || 'into stock before' : 'was not in stock'}</span>
              </div>
              <div className={s.fact}>
                <span className={s.factLabel}>Line</span>
                <b>{undo.view.line.quantityReceived} → {undo.view.after}</b>
                <span className={s.muted}>of {undo.view.line.quantityExpected} · shipment {undo.shipment.before} → {undo.shipment.after} of {undo.shipment.expected}</span>
              </div>
            </div>
            <p className={s.info}>
              Undo books a new line with −{minus}. The first one stays in the history. If somebody changed the line meanwhile, or the units are no longer on the shelf,
              nothing happens and you see why.
              {undo.view.line.quantityReceived > (undo.view.line.quantityExpected ?? 0) ? ' If you reported “too many” with this save, that problem stays: close it in Problems.' : ''}
            </p>
            {undo.held ? <Banner tone="warning" title="Cannot be undone here">{undo.held}</Banner> : null}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
