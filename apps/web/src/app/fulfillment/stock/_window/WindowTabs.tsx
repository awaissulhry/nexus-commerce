'use client'

/**
 * ISR v2 ST-4 — the product window's tabs (boards S03, S03b, S03c, S03P). Each tab draws what `productWindowModel.ts`
 * worked out; writes go back to the window (`ProductWindow.tsx`), which owns the dialogs and the 409 banner.
 *
 *   StockTab      Stock by location (own warehouses: bins, on hand ✎, reserved, available, in transit, reorder at; the own
 *                 total; Amazon FBA and mirrors kept apart with a lock) · Available to sell (the "why") · Sales 30 d ·
 *                 Replenishment · pool and lent notes. Phone: one card per location, 44 px Set count / Move.
 *                 X06: the M card "Supply status" (the `supply` slot) between Stock by location and the three cards.
 *   ChannelsTab   Listings (shows / should show / mode / last push / state + error) · How "Should show" is worked out ·
 *                 the link to the ONE edit path (Sync control › product)
 *   ReservedTab   Reserved here (why, for, where, units, ends, Release for manual holds; held-for-another-business note)
 *   MovementsTab  the last 10 of all, More (paged, no 50 cap) and the link to Movements
 *   LotsTab       lots (OK / Expiring soon / Expired / Recalled + recall) and serials
 *   CostTab       WAC, own value, FBA apart, the layers; Recompute cost
 *   SizesTab      a parent: sizes × own warehouses, FBA locked, each size's supply status; no parent number
 */
import { EquationStrip } from '@/design-system/components/EquationStrip'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ExternalLink, Info, Lock, Pencil, Plus, RefreshCw } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { KeyValue, SummaryTable } from '@/design-system/components'
import { Sparkline } from '@/design-system/components/Sparkline'
import { Button, Tag } from '@/design-system/primitives'
import { HeldForNote, LentUsageNote, MovementUsedBy, PoolSourceNote } from '@/app/_shared/stock-pool/PoolSourceTag'
import { centsWords } from '../../_lib/money'
import { clockWords, whenWords } from '../../_lib/whenWords'
import { comingLater } from '../../_lib/heldWords'
import { stockLink } from '../_overview/overviewLinks'
import { stockHref } from '../_lib/stockRoutes'
import {
  channelRows, costView, locationCodes, locationRows, lotRows, movementRows, reservationRows, serialSummary, serialWords,
  sizeColumns, sizeRows, toSellEquation, shortDate, type Equation, type LocationRow, type ProductBundle,
} from './productWindowModel'
import { readBins, readMovements, type BinUnits, type MovementsPage } from './productWindowApi'
import s from './productWindow.module.css'

const n = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('en-GB'))

function Card({ title, actions, children, foot }: { title: ReactNode; actions?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <section className={s.card}>
      <header className={s.cardHead}><h3>{title}</h3>{actions && <div className={s.row}>{actions}</div>}</header>
      {children}
      {foot && <div className={s.cardFoot}>{foot}</div>}
    </section>
  )
}

/** The "why this number" line (P2 §2): the DS EquationStrip on the window's model. */
export function EquationLine({ eq }: { eq: Equation }) {
  return (
    <EquationStrip
      terms={eq.terms.map((t) => ({ label: t.label, value: t.value, ...(t.op ? { op: t.op } : {}) }))}
      result={{ value: eq.result, label: eq.resultLabel }}
      note={eq.note ?? undefined}
      noteTone="warning"
    />
  )
}

export interface StockTabProps {
  bundle: ProductBundle
  phone: boolean
  /** Why a write is held (permission, parent…); null = allowed. */
  adjustHeld: string | null
  moveHeld: string | null
  onAdjust: (row: LocationRow) => void
  onMove: (row: LocationRow) => void
  replenishHref: string
  /** X06: the M card "Supply status" (between Stock by location and the three cards); none for a parent. */
  supply?: ReactNode
}

function useBins(bundle: ProductBundle, own: LocationRow[]): Record<string, BinUnits[] | null> {
  const [bins, setBins] = useState<Record<string, BinUnits[] | null>>({})
  const key = `${bundle.product.id}:${own.map((r) => `${r.locationId}=${r.onHand}`).join(',')}`
  useEffect(() => {
    const ctrl = new AbortController()
    void Promise.all(own.map(async (r) => [r.locationId, await readBins(bundle.product.id, r.locationId, ctrl.signal).catch(() => null)] as const))
      .then((pairs) => { if (!ctrl.signal.aborted) setBins(Object.fromEntries(pairs)) })
      .catch(() => {})
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return bins
}

function binWords(list: BinUnits[] | null | undefined): string {
  if (list === undefined) return '…'
  if (list === null) return 'not read'
  if (!list.length) return '—'
  return list.map((b) => `${b.code} × ${b.units}`).join(' · ')
}

export function StockTab({ bundle, phone, adjustHeld, moveHeld, onAdjust, onMove, replenishHref, supply }: StockTabProps) {
  const view = locationRows(bundle)
  const bins = useBins(bundle, view.own)
  const eq = toSellEquation(bundle)
  const v = bundle.salesVelocity
  const fbaRow = view.apart.find((r) => r.kind === 'fba')
  const fbaHref = stockHref('amazonFba')
  const locHref = stockHref('locations')
  const countHeld = comingLater('a count of one product. Until then, start a count in Stock › Counts')
  const po = (bundle.atp?.openPurchaseOrders ?? []).find((p) => p.countsAsSupply && p.remainingUnits > 0)
  const ship = (bundle.atp?.openShipments ?? []).find((x) => x.countsAsSupply && x.remainingUnits > 0)
  const incoming = po
    ? `${n(po.remainingUnits)} · ${po.poNumber}${po.expectedAt ? ` · ${shortDate(po.expectedAt)}` : ''}`
    : ship ? `${n(ship.remainingUnits)} · ${ship.reference ?? 'inbound'}${ship.expectedAt ? ` · ${shortDate(ship.expectedAt)}` : ''}` : 'none'

  const notes = (
    <>
      {bundle.poolSource && <PoolSourceNote source={bundle.poolSource} />}
      <LentUsageNote usage={bundle.lentUsage ?? []} />
    </>
  )

  const locationCards = phone ? (
    <div className={s.stack}>
      {view.own.map((r) => (
        <div key={r.levelId} className={s.locCard}>
          <strong>{r.code}</strong>
          <div className={s.locNums}>
            <div><span>On hand</span><b>{n(r.onHand)}</b></div>
            <div><span>Reserved</span><b>{n(r.reserved)}</b></div>
            <div><span>Available</span><b>{n(r.available)}</b></div>
          </div>
          <p className={s.note}>Bins {binWords(bins[r.locationId])}{r.inTransit ? ` · ${n(r.inTransit)} on the way` : ''}</p>
          <div className={s.locActions}>
            <Button touch heldReason={adjustHeld} onClick={() => onAdjust(r)}><Pencil size={14} aria-hidden /> Set count</Button>
            <Button touch heldReason={moveHeld} onClick={() => onMove(r)}><ArrowLeftRight size={14} aria-hidden /> Move</Button>
          </div>
        </div>
      ))}
      {view.apart.map((r) => (
        <div key={r.levelId} className={s.locCard}>
          <strong className={s.lock}><Lock size={13} aria-label="Read only" /> {r.kind === 'fba' ? `Amazon FBA · ${r.code}` : r.code}</strong>
          <div className={s.locNums}>
            <div><span>On hand</span><b>{n(r.onHand)}</b></div>
            <div><span>Reserved</span><b>{r.kind === 'fba' ? n(r.reserved) : '—'}</b></div>
            <div><span>Available</span><b>{r.kind === 'fba' ? n(r.available) : '—'}</b></div>
          </div>
          <p className={s.note}>{r.sub}{r.lastUpdatedAt ? ` · read ${clockWords(r.lastUpdatedAt)}` : ''}{r.inTransit ? ` · ${n(r.inTransit)} on the way` : ''}</p>
        </div>
      ))}
      {!view.own.length && !view.apart.length && <p className={s.note}>No stock level yet for this product.</p>}
    </div>
  ) : null

  return (
    <div className={s.stack}>
      {notes}
      {phone ? locationCards : (
        <Card title="Stock by location" actions={<Button size="sm" heldReason={countHeld}>Count this product</Button>}
          foot="Kept apart rows (lock) are never added to own stock. In transit counts at the receiving warehouse.">
          <div className={s.tableWrap}>
            <SummaryTable label={`Stock of ${bundle.product.sku} by location`} density="roomy"
              columns={['Where', 'Bins', 'On hand', 'Reserved', 'Available', 'In transit', 'Reorder at', 'Last change', 'Actions']}
              align={[undefined, undefined, 'right', 'right', 'right', 'right', 'right', 'left', 'right']}
              widths={['20%', '10%', undefined, undefined, undefined, undefined, undefined, '11%', '16%']}
              rows={[
                ...view.own.map((r) => ({ id: r.levelId, cells: [
                  <span key="w" className={s.where}><strong>{r.code}</strong><span className={s.sub}>{r.sub}</span></span>,
                  <span key="b" className={s.mono}>{binWords(bins[r.locationId])}</span>,
                  adjustHeld ? n(r.onHand) : (
                    <Button key="o" size="sm" variant="quiet" aria-label={`Set the count at ${r.code}: ${r.onHand}`} onClick={() => onAdjust(r)}>
                      <Pencil size={12} aria-hidden /> {n(r.onHand)}
                    </Button>
                  ),
                  n(r.reserved),
                  <b key="a">{n(r.available)}</b>,
                  r.inTransit ? <Link key="t" className={s.link} href={stockHref('transfers')}>{n(r.inTransit)}</Link> : '0',
                  n(r.reorderAt),
                  r.lastUpdatedAt ? whenWords(r.lastUpdatedAt) : '—',
                  <span key="x" className={`${s.row} ${s.nowrap}`}>
                    <Button size="sm" variant="quiet" heldReason={adjustHeld} onClick={() => onAdjust(r)}>Adjust</Button>
                    <Button size="sm" variant="quiet" heldReason={moveHeld} onClick={() => onMove(r)}>Move</Button>
                  </span>,
                ] })),
                ...(view.total ? [{ id: 'own-total', cells: [
                  <b key="w">Own stock</b>, '', <b key="o">{n(view.total.onHand)}</b>, <b key="r">{n(view.total.reserved)}</b>,
                  <b key="a">{n(view.total.available)}</b>, <b key="t">{n(view.total.inTransit)}</b>, '', '', '',
                ] }] : []),
                ...view.apart.map((r) => ({ id: r.levelId, cells: [
                  <span key="w" className={s.where}>
                    <strong className={s.lock}><Lock size={12} aria-label="Read only" /> {r.kind === 'fba' ? `Amazon FBA · ${r.code}` : r.code}</strong>
                    <span className={s.sub}>{r.sub}{r.lastUpdatedAt ? ` · read ${clockWords(r.lastUpdatedAt)}` : ''}</span>
                  </span>,
                  '—',
                  <span key="o" className={s.lock}>{r.kind === 'fba' && <Lock size={11} aria-hidden />}{n(r.onHand)}</span>,
                  r.kind === 'fba' ? n(r.reserved) : '—',
                  r.kind === 'fba' ? n(r.available) : '—',
                  r.kind === 'fba' && r.inTransit ? `${n(r.inTransit)} on the way` : '—',
                  '—',
                  r.kind === 'fba' ? 'Amazon counts' : 'mirror only',
                  <Link key="x" className={s.link} href={r.kind === 'fba' ? fbaHref : locHref}>{r.kind === 'fba' ? 'Amazon FBA' : 'Locations'}</Link>,
                ] })),
              ]} />
            {!view.own.length && !view.apart.length && <p className={`${s.sub} ${s.cardBody}`}>No stock level yet for this product.</p>}
          </div>
        </Card>
      )}

      {supply}

      {phone ? <EquationLine eq={eq} /> : (
        <div className={s.cols3}>
          <Card title="Available to sell">
            <div className={s.cardBody}>
              <EquationLine eq={eq} />
              <KeyValue columns={2} dense items={[
                { label: 'Incoming', value: incoming },
                { label: 'Shared pool', value: bundle.poolSource ? `${n(bundle.poolSource.available)} · ${bundle.poolSource.lenderName}` : 'none' },
              ]} />
              <p className={s.note}>The buffer comes from Sync control (per product or channel). Amazon FBA{fbaRow ? ` (${n(fbaRow.available)} available)` : ''} is never in this sum.</p>
            </div>
          </Card>
          <Card title="Sales · 30 days">
            <div className={s.cardBody}>
              <div className={s.salesTop}>
                <div><div className={s.big}>{n(v.last30Units)}</div><p className={s.note}>sold · {v.avgDailyUnits.toLocaleString('en-GB', { maximumFractionDigits: 2 })} a day · all channels</p></div>
                <Sparkline fluid shape="line" height={40} label="Units sold a day, 30 days" domain={[0, null]} emptyLabel="No sales"
                  values={v.dailyHistory.slice(-30).map((d) => d.units)} />
              </div>
              <KeyValue columns={2} dense items={[
                { label: 'Days of stock', value: v.daysOfStock == null ? 'no sales' : `${n(v.daysOfStock)} (own)` },
                { label: 'With FBA', value: v.avgDailyUnits > 0 && fbaRow ? n(Math.floor(((view.total?.available ?? 0) + fbaRow.available) / v.avgDailyUnits)) : '—' },
              ]} />
            </div>
          </Card>
          <Card title="Replenishment" actions={<Link className={s.link} href={replenishHref}>Open</Link>}>
            <div className={s.cardBody}>
              <KeyValue columns={2} dense items={[
                { label: 'Lead time', value: bundle.atp ? `${n(bundle.atp.leadTimeDays)} days` : '—', hint: bundle.atp?.leadTimeSource === 'FALLBACK' ? 'default, no supplier time set' : undefined },
                { label: 'On order', value: (bundle.atp?.openPurchaseOrders ?? []).filter((p) => p.countsAsSupply).reduce((t, p) => t + p.remainingUnits, 0) || 'none' },
                { label: 'Reorder at', value: view.own.find((r) => r.reorderAt != null)?.reorderAt != null ? `${n(view.own.find((r) => r.reorderAt != null)!.reorderAt)} per warehouse` : '—', hint: 'moves to Replenishment › Rules later' },
                { label: 'ABC', value: bundle.product.abcClass ? `${bundle.product.abcClass} · read only` : '—' },
              ]} />
              {(bundle.atp?.openShipments ?? []).slice(0, 5).map((x) => (
                <p key={x.shipmentId} className={s.note}>Inbound {x.reference ?? x.shipmentId.slice(0, 8)} · {n(x.remainingUnits)} · {x.expectedAt ? shortDate(x.expectedAt) : 'no date'}{x.countsAsSupply ? '' : ' · not counted'}</p>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}

// ── Channels (S03b) ──

export function ChannelsTab({ bundle, syncHref, matrixHref, pushHeld, onPush }: { bundle: ProductBundle; syncHref: string; matrixHref: string; pushHeld: string | null; onPush: (listingIds: string[]) => void }) {
  const rows = channelRows(bundle)
  const eq = toSellEquation(bundle)
  const own = rows.filter((r) => !r.fba).map((r) => r.id)
  const nothing = !rows.length ? 'No listing for this product yet.' : !own.length ? 'Amazon counts FBA stock itself: Nexus never sends it.' : null
  return (
    <div className={s.stack}>
      <Card title="Listings" actions={<>
        <Button size="sm" heldReason={pushHeld ?? nothing} onClick={() => onPush(own)}><RefreshCw size={14} aria-hidden /> Push now…</Button>
        <Button size="sm" asChild><Link href={syncHref}>Change mode</Link></Button>
      </>}>
        <div className={s.tableWrap}>
          <SummaryTable stackOnPhone label={`Listings of ${bundle.product.sku}`}
            columns={['Channel · market', 'Listing', 'Shows', 'Should show', 'Mode', 'Last push', 'State']}
            align={[undefined, undefined, 'right', 'right', 'left', 'left', 'left']}
            rows={rows.map((r) => ({ id: r.id, cells: [
              <span key="c"><strong>{r.channelLabel}</strong>{r.market ? <span className={s.sub}> {r.market}</span> : null}</span>,
              <span key="l" className={s.mono}>{r.listing ?? '—'}</span>,
              r.fba ? <span key="s" className={s.lock}><Lock size={11} aria-label="Read only" />{n(r.shows)}</span> : n(r.shows),
              r.fba ? '—' : n(r.shouldShow),
              <Tag key="m" tone={r.modeTone}>{r.mode}</Tag>,
              r.lastPush ? whenWords(r.lastPush) : '—',
              <span key="st"><Tag tone={r.stateTone}>{r.stateWord}</Tag>{r.error && <span className={`${s.sub} ${s.block}`}>{r.error}</span>}</span>,
            ] }))} />
          {!rows.length && <p className={`${s.sub} ${s.cardBody}`}>No listing for this product yet.</p>}
        </div>
      </Card>
      <div className={s.cols2}>
        <Card title="Sells from (per market)" actions={<Link className={s.link} href={syncHref}>Edit in Sync control</Link>}>
          <div className={s.cardBody}>
            <p className={s.note}>Which warehouses feed which market is set in ONE place: Sync control › product. Amazon EU sells one quantity for all EU markets.</p>
          </div>
        </Card>
        <div className={s.stack}>
          <Card title={'How "Should show" is worked out'}>
            <div className={s.cardBody}>
              <EquationLine eq={eq} />
              <p className={s.note}>Amazon EU sells from one quantity for all EU markets (one list, not per market). A fixed number ignores stock. Amazon FBA is Amazon's own number: read only.</p>
            </div>
          </Card>
          <p className={s.note}>All listings of this family on every market: <Link className={`${s.link} ${s.oneLine}`} href={matrixHref}>the product’s Matrix <ExternalLink size={12} aria-hidden /></Link></p>
        </div>
      </div>
    </div>
  )
}

// ── Reserved (S03c) ──

export function ReservedTab({ bundle, now, reserveHeld, onNew, onRelease, phone }: {
  bundle: ProductBundle; now: number; reserveHeld: string | null; onNew: () => void; onRelease: (id: string, units: number) => void; phone: boolean
}) {
  const rows = reservationRows(bundle, now)
  const open = stockHref('reserved')
  const others = bundle.reservations.filter((r) => r.usedBy)
  return (
    <Card title={`Reserved here · ${rows.length}`} actions={<>
      <Button size="sm" touch={phone} heldReason={reserveHeld} onClick={onNew}><Plus size={14} aria-hidden /> New reservation</Button>
      <Link className={s.link} href={open}>Open in Reserved</Link>
    </>} foot={others.length ? <span className={s.row}><Info size={14} aria-hidden /> {others.reduce((t, r) => t + r.quantity, 0)} of these units are held for another business: released only there.</span> : undefined}>
      <div className={s.tableWrap}>
        <SummaryTable stackOnPhone label={`Reservations of ${bundle.product.sku}`} density="roomy"
          columns={['Why', 'For', 'Where', 'Units', 'Ends', 'Actions']}
          align={[undefined, undefined, undefined, 'right', 'left', 'right']}
          rows={rows.map((r) => {
            const usedBy = bundle.reservations.find((x) => x.id === r.id)?.usedBy
            return { id: r.id, cells: [
              r.why,
              <span key="f">{r.forWords}{usedBy && <HeldForNote usedBy={usedBy} />}</span>,
              r.where,
              n(r.units),
              r.ends,
              r.canRelease
                ? <Button key="x" size="sm" variant="quiet" touch={phone} heldReason={reserveHeld} onClick={() => onRelease(r.id, r.units)}>Release</Button>
                : <span key="x" className={s.sub}>{r.note ?? ''}</span>,
            ] }
          })} />
        {!rows.length && <p className={`${s.sub} ${s.cardBody}`}>Nothing is reserved for this product.</p>}
      </div>
    </Card>
  )
}

// ── Movements ──

export function MovementsTab({ bundle, timeZone }: { bundle: ProductBundle; timeZone?: string }) {
  const [page, setPage] = useState<{ rows: MovementsPage['movements']; total: number | null; next: string | null; failed: boolean; reading: boolean }>(
    { rows: [], total: null, next: null, failed: false, reading: true },
  )
  const productId = bundle.product.id
  const first = bundle.movements[0]?.id ?? ''
  useEffect(() => {
    const ctrl = new AbortController()
    setPage((p) => ({ ...p, reading: true }))
    void readMovements(productId, 10, null, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return
      setPage(r.ok && r.body
        ? { rows: r.body.movements, total: r.body.total ?? null, next: r.body.nextCursor, failed: false, reading: false }
        : { rows: bundle.movements.slice(0, 10), total: null, next: null, failed: true, reading: false })
    }).catch(() => {})
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, first])
  const more = async () => {
    if (!page.next) return
    setPage((p) => ({ ...p, reading: true }))
    const r = await readMovements(productId, 50, page.next)
    setPage((p) => (r.ok && r.body ? { ...p, rows: [...p.rows, ...r.body.movements], next: r.body.nextCursor, reading: false } : { ...p, reading: false, failed: true }))
  }
  const rows = movementRows(page.rows, locationCodes(bundle), timeZone)
  const all = stockLink('movements', { sku: bundle.product.sku })
  const title = page.total != null ? `Movements · last ${rows.length} of ${n(page.total)}` : `Movements · last ${rows.length}`
  return (
    <Card title={title} actions={all
      ? <Link className={s.link} href={all}>{page.total != null ? `Open all ${n(page.total)} in Movements` : 'Open in Movements'}</Link>
      : <Button size="sm" variant="quiet" heldReason={comingLater('the Movements page')}>Open in Movements</Button>}
      foot={page.failed ? 'Could not read the full list: these are the last movements the product read returned.' : undefined}>
      <div className={s.tableWrap}>
        <SummaryTable stackOnPhone label={`Movements of ${bundle.product.sku}`}
          columns={['When', 'Where', 'Change', 'After', 'Reason', 'By', 'Reference']}
          align={[undefined, undefined, 'right', 'right', 'left', 'left', 'left']}
          rows={rows.map((m) => ({ id: m.id, cells: [
            m.when,
            m.where,
            <span key="c" className={m.change < 0 ? s.minus : m.change > 0 ? s.plus : undefined}>{m.changeWords}</span>,
            n(m.after),
            <span key="r">{m.reason}<MovementUsedBy usedBy={m.usedBy} /></span>,
            m.by,
            <span key="ref" className={s.mono}>{m.reference}</span>,
          ] }))} />
        {!rows.length && <p className={`${s.sub} ${s.cardBody}`}>{page.reading ? 'Reading…' : 'No movement yet.'}</p>}
      </div>
      {page.next && <div className={s.cardBody}><Button size="sm" onClick={() => void more()} heldReason={page.reading ? 'Reading…' : null}>Show 50 more</Button></div>}
    </Card>
  )
}

// ── Lots & serials ──

export function LotsTab({ bundle, now, recallHref }: { bundle: ProductBundle; now: number; recallHref: (id: string) => string }) {
  const rows = lotRows(bundle, now)
  const tone = { ok: 'success', expiring: 'warning', expired: 'danger', recalled: 'danger' } as const
  return (
    <Card title={`Lots & serials · ${rows.length + bundle.serials.length}`} actions={<Link className={s.link} href={stockHref('lots')}>Open in Lots & recalls</Link>}
      foot={serialSummary(bundle)}>
      <div className={s.tableWrap}>
        <SummaryTable stackOnPhone label={`Lots of ${bundle.product.sku}`}
          columns={['Lot', 'Units', 'Received', 'Expires', 'State']}
          align={[undefined, 'right', 'left', 'left', 'left']}
          rows={rows.map((l) => ({ id: l.id, cells: [
            <span key="l" className={s.mono}>{l.lot}</span>,
            n(l.units),
            l.received,
            l.expires,
            <span key="s" className={s.row}><Tag tone={tone[l.state]}>{l.stateWord}</Tag>{l.recallId && <Link className={s.link} href={recallHref(l.recallId)}>Open the recall</Link>}</span>,
          ] }))} />
        {!rows.length && <p className={`${s.sub} ${s.cardBody}`}>No lot for this product.</p>}
      </div>
      {bundle.serials.length > 0 && (
        <div className={s.tableWrap}>
          <SummaryTable stackOnPhone label={`Serials of ${bundle.product.sku}`}
            columns={['Serial', 'State', 'Lot', 'Received', 'Order']}
            align={[undefined, undefined, undefined, undefined, 'left']}
            rows={bundle.serials.map((x) => ({ id: x.id, cells: [
              <span key="s" className={s.mono}>{x.serialNumber}</span>, serialWords(x.status), <span key="l" className={s.mono}>{x.lot?.lotNumber ?? '—'}</span>,
              shortDate(x.receivedAt), <span key="o" className={s.mono}>{x.currentOrderId ?? '—'}</span>,
            ] }))} />
        </div>
      )}
    </Card>
  )
}

// ── Cost ──

export function CostTab({ bundle, onRecompute, recomputeHeld, valuationHref }: { bundle: ProductBundle; onRecompute: () => void; recomputeHeld: string | null; valuationHref: string }) {
  const c = costView(bundle)
  return (
    <Card title="Cost" actions={<>
      <Button size="sm" heldReason={recomputeHeld} onClick={onRecompute}><RefreshCw size={14} aria-hidden /> Recompute cost</Button>
      <Link className={s.link} href={valuationHref}>Open in Valuation</Link>
    </>}>
      <div className={s.cardBody}>
        <KeyValue columns={3} items={[
          { label: 'Cost now (WAC)', value: c.wacCents == null ? '—' : centsWords(c.wacCents, 'EUR') },
          { label: 'Own stock value', value: c.ownValueCents == null ? '—' : `${centsWords(c.ownValueCents, 'EUR')} · ${n(c.ownUnits)} units` },
          { label: 'FBA (apart)', value: c.fbaValueCents == null || !c.fbaUnits ? '—' : `${centsWords(c.fbaValueCents, 'EUR')} · ${n(c.fbaUnits)} units` },
        ]} />
      </div>
      <div className={s.tableWrap}>
        <SummaryTable label={`Cost layers of ${bundle.product.sku}`}
          columns={['Layer', 'Units left', 'Unit cost', 'From']}
          align={[undefined, 'right', 'right', 'left']}
          rows={c.layers.map((l) => ({ id: l.id, cells: [l.received, n(l.unitsLeft), centsWords(l.unitCostCents, 'EUR'), <span key="f" className={s.mono}>{l.from}</span>] }))} />
        {!c.layers.length && <p className={`${s.sub} ${s.cardBody}`}>No cost layer yet: the cost comes from the product's cost price.</p>}
      </div>
    </Card>
  )
}

// ── Sizes (a parent) ──

/** `status`: the size's supply status pill, the same as its row on Overview and its own window's card. */
export function SizesTab({ bundle, sizeHref, status }: { bundle: ProductBundle; sizeHref: (sku: string) => string; status: (id: string) => ReactNode }) {
  const cols = sizeColumns(bundle)
  const rows = sizeRows(bundle)
  return (
    <Card title="Sizes × locations" foot="Counts are per size: open a size to adjust, move or reserve. The parent has no editable number.">
      <div className={`${s.tableWrap} ${s.sizes}`}>
        <SummaryTable stackOnPhone label={`Sizes of ${bundle.product.sku} by location`}
          columns={['Size', ...cols, 'Own available', 'Amazon FBA (read only)', 'Supply status']}
          align={[undefined, ...cols.map(() => 'right' as const), 'right', 'right', 'left']}
          rows={rows.map((r) => ({ id: r.id, cells: [
            <span key="s"><Link className={s.link} href={sizeHref(r.sku)} scroll={false}>{r.label}</Link> <span className={s.mono}>{r.sku}</span></span>,
            ...cols.map((c) => (r.byLocation[c] ? `${n(r.byLocation[c].onHand)} · ${n(r.byLocation[c].reserved)} res.` : '—')),
            <b key="a">{n(r.ownAvailable)}</b>,
            <span key="f" className={s.lock}><Lock size={11} aria-label="Read only" />{n(r.fba)}</span>,
            <span key="t">{status(r.id)}</span>,
          ] }))} />
        {!rows.length && <p className={`${s.sub} ${s.cardBody}`}>No size under this product.</p>}
      </div>
    </Card>
  )
}

