'use client'

/**
 * ISR v2 ST-9 — where a lot came from and where every unit went (boards S08 "Recall lookup", S08P "Trace by phone",
 * S08b recall panel). One read per lot: GET /api/stock/lots/:id/trace (back: receipt, PO, supplier lot; forward: every
 * movement of the lot with its order / return) + the lot's serials.
 *
 *   TraceCards    Back · where it came from | the lot and its units bar | Forward · where it went (+ Copy order IDs,
 *                 Open recall)
 *   RecallPanel   the `?recall=` panel: header (Release reservations… · Close recall), units bar, the red FEFO line,
 *                 tabs Affected orders (Copy order IDs: the buyers to tell, GPSR Art. 19) · Provenance
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, ShieldAlert } from 'lucide-react'
import { Banner, SummaryTable, Tabs, useNarrow, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { windowHref } from '../../_area/window/windowParam'
import { SHIPMENT_WINDOW } from '../../inbound/_lib/inboundParams'
import { readLotSerials, readTrace } from './lotsApi'
import { dayWords, recallRef, shareWords, traceSplit, unitsWords, type ApiSerial, type LotTrace, type RecallRow, type TraceSplit } from './lotsModel'
import { poHref as purchaseOrderHref } from '../../replenishment/_orders/ordersParams'
import s from './lots.module.css'
import { orderAddress } from '../../../orders/_window/orderTabs'

export interface TraceRead { trace: LotTrace | null; serials: ApiSerial[] | null; failed: string | null; loading: boolean; reload: () => void }

export function useLotTrace(lotId: string | null, stamp: number): TraceRead {
  const [trace, setTrace] = useState<LotTrace | null>(null)
  const [serials, setSerials] = useState<ApiSerial[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    setTrace(null); setSerials(null); setFailed(null)
    if (!lotId) return
    const ctl = new AbortController()
    setLoading(true)
    Promise.all([readTrace(lotId, ctl.signal), readLotSerials(lotId, ctl.signal).catch(() => null)])
      .then(([t, sn]) => { setTrace(t); setSerials(sn) })
      .catch((e: unknown) => { if (!ctl.signal.aborted) setFailed(e instanceof Error ? e.message : 'The trace did not answer.') })
      .finally(() => { if (!ctl.signal.aborted) setLoading(false) })
    return () => ctl.abort()
  }, [lotId, stamp, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { trace, serials, failed, loading, reload }
}

export function splitOf(t: LotTrace | null): TraceSplit | null {
  const lot = t?.forward?.lot ?? t?.backward?.lot
  return lot ? traceSplit(lot, t?.forward?.movements ?? []) : null
}

/** The stacked bar: with buyers (blue) · returned (amber) · on our shelf (green) · other (grey). */
export function SplitBar({ split, reservedNote }: { split: TraceSplit; reservedNote?: string }) {
  const parts = [
    { key: 'buyers', label: 'With buyers', v: split.withBuyers, cls: s.segBuyers },
    { key: 'returned', label: 'Returned', v: split.returned, cls: s.segReturned },
    { key: 'shelf', label: reservedNote ? `On our shelf, ${reservedNote}` : 'On our shelf', v: split.onShelf, cls: s.segShelf },
    { key: 'other', label: 'Counted out or written off', v: split.other, cls: s.segOther },
  ].filter((p) => p.v > 0 || p.key !== 'other')
  const sum = parts.reduce((t, p) => t + p.v, 0)
  return (
    <div className={s.split}>
      <div className={s.splitBar} role="img" aria-label={parts.map((p) => `${p.label} ${p.v}`).join(', ')}>
        {sum > 0 && parts.filter((p) => p.v > 0).map((p) => <span key={p.key} className={p.cls} style={{ flexGrow: p.v }} />)}
      </div>
      <ul className={s.legend}>
        {parts.map((p) => <li key={p.key}><span className={`${s.swatch} ${p.cls}`} aria-hidden />{p.label} <b>{p.v}</b> <span className={s.muted}>{shareWords(p.v, split)}</span></li>)}
      </ul>
    </div>
  )
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export function CopyOrders({ ids, touch }: { ids: readonly string[]; touch?: boolean }) {
  const { toast } = useToast()
  return (
    <Button size="sm" touch={touch} heldReason={ids.length ? null : 'No order took units of this lot.'}
      onClick={() => void copyText(ids.join('\n')).then((ok) => toast(ok ? `${ids.length} order IDs copied` : 'The browser did not allow the copy', ok ? 'success' : 'danger'))}>
      <Copy size={13} aria-hidden /> Copy {ids.length} order {ids.length === 1 ? 'ID' : 'IDs'}
    </Button>
  )
}

function Provenance({ t, now }: { t: LotTrace; now: number }) {
  const b = t.backward
  const lot = b?.lot ?? t.forward?.lot
  const receipt = b?.originInboundShipmentId
  return (
    <dl className={s.facts}>
      <dt>Receipt</dt>
      <dd>{receipt
        ? <Link href={windowHref(SHIPMENT_WINDOW, '/fulfillment/inbound', receipt)} className="nds-cell-title-link">Inbound shipment <ExternalLink size={11} aria-hidden /></Link>
        : b?.originReceiveMovement ? `Booked by hand${b.originReceiveMovement.actor ? ` by ${b.originReceiveMovement.actor}` : ''}` : 'Not recorded'}
        {lot ? ` · ${dayWords(lot.receivedAt, now)}` : ''}</dd>
      <dt>Purchase order</dt>
      <dd>{b?.originPoId ? <Link href={purchaseOrderHref(b.originPoId)} className="nds-cell-title-link">Open the PO <ExternalLink size={11} aria-hidden /></Link> : 'Not recorded'}</dd>
      <dt>Supplier lot</dt>
      <dd>{b?.supplierLotRef ?? lot?.supplierLotRef ?? 'Not recorded'}</dd>
      <dt>Units in</dt>
      <dd><b>{lot?.unitsReceived ?? '—'}</b></dd>
    </dl>
  )
}

/** S08 "Recall lookup" / S08P "where it went": the three cards. */
export function TraceCards({ read, recallId, recallReason, recallHref, now }: {
  read: TraceRead; recallId: string | null; recallReason: string | null; recallHref: (id: string) => string; now: number
}) {
  const narrow = useNarrow()
  const t = read.trace
  const split = splitOf(t)
  const lot = t?.forward?.lot ?? t?.backward?.lot
  if (read.failed) return <Banner tone="danger" title="Could not read the trace" action={<Button size="sm" onClick={read.reload}>Try again</Button>}>{read.failed}</Banner>
  if (!t || !lot || !split) return <p className={s.muted} role="status">{read.loading ? 'Reading the trace…' : ''}</p>
  const orders = split.orders.map((o) => o.orderId)
  return (
    <div className={s.traceRow}>
      {!narrow && <section className={s.card} aria-label="Back: where it came from"><span className={s.cardTag}>Back · where it came from</span><Provenance t={t} now={now} /></section>}
      <section className={s.card} aria-label="The lot">
        <span className={s.cardTag}>{lot.lotNumber} · {lot.product.name}</span>
        <p>Where the {lot.unitsReceived} units are <b>{split.onShelf}</b> still here</p>
        <SplitBar split={split} />
        {recallId && <p className={s.dangerLine}><ShieldAlert size={13} aria-hidden /> Recalled{recallReason ? `: “${recallReason}”` : ''}. FEFO no longer picks this lot; open orders are NOT cancelled by themselves.</p>}
      </section>
      <section className={s.card} aria-label="Forward: where it went">
        <span className={s.cardTag}>Forward · where it went</span>
        <dl className={s.facts}>
          {narrow && <><dt>Back</dt><dd>{t.backward?.supplierLotRef ?? lot.supplierLotRef ?? 'No supplier lot'} · received {dayWords(lot.receivedAt, now)}</dd></>}
          <dt>Orders</dt><dd><b>{orders.length}</b> {orders.length === 1 ? 'order' : 'orders'}</dd>
          <dt>Still on our shelf</dt><dd>{unitsWords(split.onShelf)}</dd>
          <dt>Returned</dt><dd>{split.returned ? `${split.returned} · ${split.returnIds.length} ${split.returnIds.length === 1 ? 'return' : 'returns'}` : 'None'}</dd>
          <dt>Serials</dt><dd>{read.serials == null ? '—' : read.serials.length ? `${read.serials.length} ${read.serials.length === 1 ? 'serial' : 'serials'} in this lot` : 'None kept'}</dd>
        </dl>
        <div className={s.cardActions}>
          <CopyOrders ids={orders} touch={narrow} />
          {recallId && <Link href={recallHref(recallId)} className="nds-cell-title-link">Open recall {recallRef(recallId)}</Link>}
        </div>
      </section>
    </div>
  )
}

/** S08b: the open (or closed) recall, `?recall=<id>`. */
export function RecallPanel({ recall, read, held, now, onRelease, onClose }: {
  recall: RecallRow; read: TraceRead; held: string | null; now: number; onRelease: () => void; onClose: () => void
}) {
  const narrow = useNarrow()
  const [tab, setTab] = useState<'orders' | 'provenance'>('orders')
  const t = read.trace
  const split = splitOf(t)
  const lot = t?.forward?.lot ?? t?.backward?.lot
  return (
    <section className={s.panel} aria-label={`Recall ${recall.ref}`}>
      <header className={s.panelHead}>
        <div>
          <h2 className={s.panelTitle}>{recall.ref} · {recall.lotNumber} · {recall.title}</h2>
          <p className={s.sub}>Opened {dayWords(recall.openedAt, now)}{recall.openedBy ? ` by ${recall.openedBy}` : ''} · “{recall.reason}”{!recall.open && ` · closed ${dayWords(recall.closedAt, now)}${recall.closedBy ? ` by ${recall.closedBy}` : ''}`}</p>
        </div>
        {recall.open && (
          <span className={s.headActions}>
            <Button size="sm" touch={narrow} heldReason={held} onClick={onRelease}>Release reservations…</Button>
            <Button size="sm" touch={narrow} variant="primary" heldReason={held} onClick={onClose}><Check size={14} aria-hidden /> Close recall</Button>
          </span>
        )}
      </header>
      {read.failed && <Banner tone="danger" title="Could not read the trace" action={<Button size="sm" onClick={read.reload}>Try again</Button>}>{read.failed}</Banner>}
      {split && lot && <>
        <p>The {lot.unitsReceived} units of {lot.lotNumber} <b>{split.onShelf}</b> on our shelf</p>
        <SplitBar split={split} />
      </>}
      {recall.open && <p className={s.dangerLine}><ShieldAlert size={13} aria-hidden /> FEFO no longer picks {recall.lotNumber}. Orders that reserved it are NOT cancelled by themselves: release the reservations or cancel the order in Outbound.</p>}
      {t && split && (
        <div className={s.panelBody}>
          <Tabs ariaLabel="Recall detail" tabs={[{ id: 'orders', label: 'Affected orders', count: split.orders.length }, { id: 'provenance', label: 'Provenance' }]} active={tab} onChange={(id) => setTab(id as 'orders' | 'provenance')} />
          {tab === 'orders' ? (
            <div className={s.ordersBox}>
              <div className={s.ordersHead}>
                <span>{split.orders.length} {split.orders.length === 1 ? 'order' : 'orders'} took units of this lot · notice duty (GPSR Art. 19): tell these buyers</span>
                <CopyOrders ids={split.orders.map((o) => o.orderId)} touch={narrow} />
              </div>
              {split.orders.length > 0 && (
                <SummaryTable
                  label="Orders that took units of this lot"
                  columns={['Order', 'Units', 'Now']}
                  stackOnPhone
                  rows={split.orders.map((o) => ({
                    id: o.orderId,
                    cells: [
                      <Link key="o" href={orderAddress(o.orderId)} className="nds-cell-title-link">#{o.orderId}</Link>,
                      o.units,
                      o.returned ? `Returned ${o.returned}` : `Took units ${dayWords(o.at, now)}`,
                    ],
                  }))}
                />
              )}
            </div>
          ) : <Provenance t={t} now={now} />}
        </div>
      )}
    </section>
  )
}
