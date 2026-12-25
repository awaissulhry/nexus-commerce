'use client'

/** Suppliers › a supplier › Score: how good they are, counted from finished orders. Too few orders: "Not known". */
import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Card, EmptyState, MetricStrip, SummaryTable, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { ORDERS_API, SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { amount, HIDDEN_WHY, inEuroWords, longDay, NOT_KNOWN, plural, shortDay, sideBySide } from '../_buying/buyingWords'
import type { Board, SupplierRow } from '../_buying/types'
import { useWindowRead } from '../_window/useWindowRead'
import type { SupplierWindowRead } from './supplierTypes'
import s from '../_buying/buying.module.css'

interface Scorecard { defectRate: { totalUnitsReceived: number; percent: number | null }; fillRate: { shipmentCount: number; percent: number | null }; leadTime: { observedAvgDays: number | null; observedMaxDays: number | null; sampleCount: number } }
const ENOUGH = 3
const percent = (v: number | null | undefined, digits = 1) => (v == null ? NOT_KNOWN : `${v.toFixed(digits).replace(/\.0$/, '')} %`)

export function SupplierScore({ id, w, row, narrow, onPo, onChanged }: { id: string; w: SupplierWindowRead; row: SupplierRow | null; narrow: boolean; onPo: (id: string) => void; onChanged: () => void }) {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const card = useWindowRead<Scorecard>(`${SUPPLIERS_API}/${encodeURIComponent(id)}/scorecard`)
  const orders = useWindowRead<Board>(`${ORDERS_API}/board?view=received&supplier=${encodeURIComponent(id)}&sort=new&pageSize=50`)
  const [busy, setBusy] = useState(false)
  if (card.error && !card.data) return <EmptyState title="Could not read the score" description={card.error} action={<Button onClick={card.reload}>Try again</Button>} />
  const c = card.data
  const x = w.supplier
  const finished = row?.finished ?? 0
  const enough = finished >= ENOUGH
  const days = x.productionTimeDays ?? x.leadTimeDays
  const recompute = async () => { setBusy(true); try { await request('POST', '/api/fulfillment/replenishment/lead-time-stats/recompute'); toast('The days are counted again from the received orders', 'success'); onChanged() } catch (e) { toast(wordsOf(e), 'danger') } finally { setBusy(false) } }
  const list = orders.data?.rows ?? []
  return (
    <>
      <MetricStrip size="sm" metrics={[
        { label: 'On time', value: row?.onTimePercent == null ? NOT_KNOWN : `${row.onTimePercent} %`, hint: enough ? `${plural(finished, 'finished order')}` : 'Too few finished orders' },
        { label: 'Late on average', value: row?.lateByDays == null ? NOT_KNOWN : plural(row.lateByDays, 'day'), hint: 'All finished orders' },
        { label: 'Pieces that came', value: !c ? '…' : (c.fillRate.shipmentCount ?? 0) >= ENOUGH ? percent(c.fillRate.percent) : NOT_KNOWN, hint: 'Short deliveries count here' },
        { label: 'Came with a fault', value: !c ? '…' : enough ? percent(c.defectRate.percent) : NOT_KNOWN, hint: 'From the quality check' },
        { label: 'Answer to an order', value: w.answerDays == null ? NOT_KNOWN : plural(w.answerDays, 'day'), hint: 'From mail to answer' },
        { label: 'Spend in 12 months', value: row ? withLock(sideBySide(row.spend.byCurrency, 'whole'), HIDDEN_WHY) : NOT_KNOWN, hint: row && x.currency !== 'EUR' ? inEuroWords(row.spend.euroCents, x.currency) : 'sent orders' },
      ]} />
      <Card header="Order by order">
        {!orders.data ? <span className={s.muted}>{orders.error ?? 'Reading…'}</span> : list.length ? (
          <SummaryTable label="Order by order" density="roomy" stackOnPhone columns={['Order', 'Sent', 'It came', 'Against the date', 'Pieces', 'Missing', 'Value']} align={[undefined, undefined, undefined, undefined, 'right', 'right', 'right']} rows={list.map((o) => {
            const missing = Math.max(0, o.pieces - o.received)
            const late = o.due.cameLateDays
            return { id: o.id, cells: [<Button key="i" variant="link" inline className={s.tap} onClick={() => onPo(o.id)}><b>{o.number}</b></Button>, shortDay(o.sentAt), longDay(o.due.cameAt), <span key="l" className={late == null ? s.muted : late > 0 ? s.bad : s.good}>{late == null ? NOT_KNOWN : late > 0 ? `${plural(late, 'day')} late` : 'on time'}</span>, o.pieces, missing ? <span key="m" className={s.bad}>{missing}</span> : 0, amount(o.totalCents, o.currency)] }
          })} />
        ) : <span className={s.muted}>No finished order yet.</span>}
      </Card>
      <div className={s.tools}>
        <span className={s.sub}>Nexus counts {plural(days, 'day')} to make{x.shippingTimeDays ? ` and ${plural(x.shippingTimeDays, 'day')} on the way` : ''}{c?.leadTime.sampleCount ? `. Seen on ${plural(c.leadTime.sampleCount, 'order')}: ${Math.round(c.leadTime.observedAvgDays ?? 0)} days on average, ${Math.round(c.leadTime.observedMaxDays ?? 0)} at most` : ''}{x.leadStats.spreadDays != null ? `, ± ${Math.round(x.leadStats.spreadDays)}` : ''}{x.leadStats.at ? ` (counted ${shortDay(x.leadStats.at)})` : ''}.</span>
        <span className={s.grow} />
        <Button size="sm" touch={narrow} heldReason={status === 'authed' && has('replenishment.run') ? (busy ? 'Counting…' : null) : 'You need the right to run Replenishment'} onClick={() => void recompute()}><RefreshCw size={13} aria-hidden /> Count the days again</Button>
      </div>
    </>
  )
}
