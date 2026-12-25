'use client'

/**
 * ISR v2 IN-5 — the window's Receipts tab (board I13): every receipt, newest first — product, when, who, +qty, QC
 * bucket, lot, bin, the stock movement (good units only; held and failed units have none until they are released) and
 * the note. "Undo last receipt…" books the newest receipt back as a lower total through the same receive route
 * (409-safe, keyed: `windowModel.undoBody`); a receipt split into good + held goes back in one press. A lot opens the
 * recall lookup (GET /fulfillment/inbound/lots/:lot) with a link to Stock › Lots.
 */
import { useEffect, useState } from 'react'
import { ExternalLink, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Modal, Thumbnail, useNarrow } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import { withWindow } from '../../_area/window/windowParam'
import { answerWords } from '../../_lib/readErrorWords'
import { SHIPMENT_WINDOW } from '../_lib/inboundParams'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { receiptRows, type ReceiptRow, type UndoView, type WindowShipment } from './windowModel'
import s from './window.module.css'

export const STOCK_LOTS_HREF = '/fulfillment/stock/lots'
const STOCK_MOVEMENTS_HREF = '/fulfillment/stock/movements'

export interface ReceiptsTabProps {
  shipment: WindowShipment
  undo: UndoView | null
  /** Why Undo is held beyond the receipt's own reason (no permission, working…). */
  undoHeld: string | null
  onUndo: () => void
  onLot: (lot: string) => void
}

export function ReceiptsTab({ shipment, undo, undoHeld, onUndo, onLot }: ReceiptsTabProps) {
  const narrow = useNarrow()
  const rows = receiptRows(shipment)
  if (!rows.length) {
    return <EmptyState title="Nothing received yet" description="Each count booked on this shipment shows here, newest first." />
  }
  const units = rows.reduce((n, r) => n + Number(r.qty), 0)
  const held = undoHeld ?? undo?.held ?? null
  return (
    <div className={s.stack}>
      <div className={s.unitsRow}>
        <p className={`${s.note} ${s.grow}`}>{rows.length} receipt{rows.length === 1 ? '' : 's'} · {units} units · newest first.</p>
        {undo && (
          <Button size="sm" touch={narrow} onClick={onUndo} heldReason={held}><Undo2 size={14} aria-hidden /> Undo last receipt…</Button>
        )}
      </div>
      {narrow ? (
        <div className={s.cards}>
          {rows.map((r, i) => <ReceiptCard key={r.id} row={r} last={i === 0} onLot={onLot} />)}
        </div>
      ) : (
        <GridDensityProvider value="compact">
          <div className={s.scroll}>
            <div role="table" aria-label="Receipts" className={`${s.table} ${s.receiptsTable}`}>
              <div role="row" className={`${s.tr} ${s.receiptRow} ${s.th}`}>
                <span role="columnheader">Product</span>
                <span role="columnheader">When</span>
                <span role="columnheader">Who</span>
                <span role="columnheader" className={s.right}>Qty</span>
                <span role="columnheader">QC</span>
                <span role="columnheader">Lot</span>
                <span role="columnheader">Bin</span>
                <span role="columnheader">Stock movement</span>
                <span role="columnheader">Note</span>
              </div>
              {rows.map((r, i) => (
                <div key={r.id} role="row" className={`${s.tr} ${s.receiptRow}${i === 0 ? ` ${s.lastRow}` : ''}`}>
                  <span role="cell">
                    <span className="nds-cell-identity">
                      <Thumbnail src={r.photo} alt={r.title} />
                      <span className="nds-cell-identity-meta">
                        <span className="nds-cell-title-row">{r.title}</span>
                        <span className="nds-cell-sub"><span className="nds-cell-sku" title={r.sku}>{r.sku}</span>{r.variant && <span>{r.variant}</span>}</span>
                      </span>
                    </span>
                  </span>
                  <span role="cell" className="nds-cell-strong">{r.when}{i === 0 && <span className="nds-cell-sub">Last</span>}</span>
                  <span role="cell">{r.who}</span>
                  <span role="cell" className={`${s.right} nds-cell-strong`}>{r.qty}</span>
                  <span role="cell"><Tag tone={r.qc.tone}>{r.qc.word}</Tag></span>
                  <span role="cell">{r.lot ? <LotButton lot={r.lot} onLot={onLot} /> : '—'}</span>
                  <span role="cell" className="nds-cell-sku">{r.bin}</span>
                  <span role="cell"><Movement row={r} /></span>
                  <span role="cell" className={s.noteCell} title={r.note}>{r.note}</span>
                </div>
              ))}
            </div>
          </div>
        </GridDensityProvider>
      )}
    </div>
  )
}

function LotButton({ lot, onLot }: { lot: string; onLot: (lot: string) => void }) {
  return <Button variant="link" inline className={s.lotLink} onClick={() => onLot(lot)} title={`Who else received lot ${lot}`}>{lot}</Button>
}

function Movement({ row }: { row: ReceiptRow }) {
  if (row.movement.kind === 'words') return <span className="nds-cell-muted">{row.movement.words}</span>
  // No page shows one stock movement yet: the link opens this SKU's movements; the whole id is in its title.
  return <Link href={`${STOCK_MOVEMENTS_HREF}?q=${encodeURIComponent(row.sku)}`} className={`nds-cell-sku ${s.link}`} title={`Open the stock movements of ${row.sku}. This one: ${row.movement.id}`}>{row.movement.id.slice(-8)}</Link>
}

function ReceiptCard({ row, last, onLot }: { row: ReceiptRow; last: boolean; onLot: (lot: string) => void }) {
  return (
    <div className={s.lineCard}>
      <div className={s.cardHead}>
        <span className="nds-cell-strong">{row.when}{last ? ' · Last' : ''}</span>
        <span className={s.cardQty}><b>{row.qty}</b> <Tag tone={row.qc.tone}>{row.qc.word}</Tag></span>
      </div>
      <span className="nds-cell-identity">
        <Thumbnail src={row.photo} alt={row.title} />
        <span className="nds-cell-identity-meta">
          <span className="nds-cell-title-row">{row.title}</span>
          <span className="nds-cell-sub"><span className="nds-cell-sku">{row.sku}</span>{row.variant && <span>{row.variant}</span>}</span>
        </span>
      </span>
      <span className="nds-cell-sub">{row.who} · lot {row.lot ? <LotButton lot={row.lot} onLot={onLot} /> : '—'} · bin {row.bin}</span>
      {row.note !== '—' && <span className="nds-cell-sub">{row.note}</span>}
    </div>
  )
}

// ── Undo last receipt ──

export function UndoDialog({ undo, busy, onKeep, onUndo }: { undo: UndoView; busy: boolean; onKeep: () => void; onUndo: () => void }) {
  const units = undo.line.quantityReceived - undo.after
  const inStock = undo.parts.filter((p) => !['HOLD', 'FAIL'].includes((p.qcStatus ?? 'PASS').toUpperCase()))
  const good = inStock.reduce((n, p) => n + p.quantity, 0)
  const bin = inStock[0]?.binCode
  const count = (n: number) => `${n} unit${n === 1 ? '' : 's'}`
  return (
    <Modal open onClose={onKeep} size="md" title="Undo the last receipt?" subtitle={undo.words}
      footer={<>
        <Button data-autofocus onClick={onKeep}>Keep it</Button>
        <Button variant="danger" onClick={onUndo} heldReason={busy ? 'Working…' : undo.held}><Undo2 size={14} aria-hidden /> Undo receipt</Button>
      </>}>
      <div className={s.stack}>
        <p className={s.para}>
          Books a correction on the line {undo.line.product?.title ? `${undo.line.product.title} · ` : ''}{undo.line.sku}: {count(units)} back,
          its received total goes from {undo.line.quantityReceived} to {undo.after}.
          {good
            ? ` ${count(good)} ${good === 1 ? 'leaves' : 'leave'} stock${bin ? ` at ${bin}` : ''} (a new movement; the first one stays in the log).${good < units ? ` ${count(units - good)} on hold or failed ${units - good === 1 ? 'was' : 'were'} never in stock.` : ''}`
            : ' They were never in stock, so no stock moves.'}
        </p>
        <p className={s.para}>After undo: <b>{undo.after}</b> of {undo.line.quantityExpected} received.</p>
        <p className={s.note}>
          If the units are no longer on the shelf, or the line changed meanwhile, nothing happens and you see why.
        </p>
      </div>
    </Modal>
  )
}

// ── Lot recall lookup ──

interface LotAnswer {
  lotNumber: string
  items: Array<{ itemId: string; sku: string; product?: { title: string | null; variant: string | null; thumbnailUrl: string | null } | null; quantityReceived: number; shipment: { id: string; reference: string | null; status: string } }>
}

const shipmentLink = (id: string) => `${INBOUND_ROOT}?stage=all&${withWindow(SHIPMENT_WINDOW, '', id)}`

export function LotDialog({ lot, onClose, nameOf }: { lot: string; onClose: () => void; nameOf: (shipmentId: string, reference: string | null) => string }) {
  const [answer, setAnswer] = useState<LotAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    setAnswer(null)
    setError(null)
    fetch(`${getBackendUrl()}/api/fulfillment/inbound/lots/${encodeURIComponent(lot)}`, { cache: 'no-store', signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (res.ok) setAnswer(body as LotAnswer)
        else setError(answerWords(res.status, body))
      })
      .catch(() => { if (!ctrl.signal.aborted) setError('Nexus did not answer.') })
    return () => ctrl.abort()
  }, [lot, round])
  return (
    <Modal open onClose={onClose} size="md" title={`Lot ${lot} · recall lookup`}
      subtitle="Every shipment line that received this lot."
      footer={<>
        <Button variant="link" asChild><Link href={STOCK_LOTS_HREF}>Open the lot in Stock › Lots <ExternalLink size={12} aria-hidden /></Link></Button>
        <span className="grow" />
        <Button data-autofocus onClick={onClose}>Close</Button>
      </>}>
      {error ? (
        <Banner tone="warning" title={`Could not read lot ${lot}`} action={<Button size="sm" onClick={() => setRound((n) => n + 1)}>Try again</Button>}>{error}</Banner>
      ) : !answer ? (
        <div className={s.stack} aria-busy="true"><Skeleton width="80%" height={14} /><Skeleton width="60%" height={14} /></div>
      ) : (
        <GridDensityProvider value="compact">
        <div role="table" aria-label={`Lines with lot ${lot}`} className={s.table}>
          <div role="row" className={`${s.tr} ${s.lotRow} ${s.th}`}>
            <span role="columnheader">Product</span>
            <span role="columnheader">Shipment</span>
            <span role="columnheader" className={s.right}>Units</span>
          </div>
          {answer.items.map((it) => (
            <div key={it.itemId} role="row" className={`${s.tr} ${s.lotRow}`}>
              <span role="cell">
                <span className="nds-cell-identity">
                  <Thumbnail src={it.product?.thumbnailUrl ?? null} alt={it.product?.title ?? it.sku} />
                  <span className="nds-cell-identity-meta">
                    <span className="nds-cell-title-row">{it.product?.title ?? it.sku}</span>
                    <span className="nds-cell-sub"><span className="nds-cell-sku">{it.sku}</span>{it.product?.variant && <span>{it.product.variant}</span>}</span>
                  </span>
                </span>
              </span>
              <span role="cell"><Link href={shipmentLink(it.shipment.id)} className={s.link} onClick={onClose} title="Open the shipment">{nameOf(it.shipment.id, it.shipment.reference)}</Link>{it.shipment.status === 'CLOSED' ? ' · closed' : ''}</span>
              <span role="cell" className={s.right}>{it.quantityReceived}</span>
            </div>
          ))}
        </div>
        </GridDensityProvider>
      )}
    </Modal>
  )
}
