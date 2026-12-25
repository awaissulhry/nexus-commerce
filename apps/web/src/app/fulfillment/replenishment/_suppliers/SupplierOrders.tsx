'use client'

/** Suppliers › a supplier › Orders: every order to them, the newest first. */
import { Banner, EmptyState, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { ORDERS_API } from '../_buying/api'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { amount, HIDDEN_WHY, inEuroWords, longDay, plural, shortDay } from '../_buying/buyingWords'
import { StatePill, Thumbs } from '../_buying/cells'
import type { Board } from '../_buying/types'
import { PO_PAGE } from '../_orders/ordersParams'
import { useWindowRead } from '../_window/useWindowRead'
import s from '../_buying/buying.module.css'

export function SupplierOrders({ id, name, narrow, onPo }: { id: string; name: string; narrow: boolean; onPo: (id: string) => void }) {
  const read = useWindowRead<Board>(`${ORDERS_API}/board?view=all&supplier=${encodeURIComponent(id)}&sort=new&pageSize=100`)
  if (!read.data) return read.error ? <EmptyState title="Could not read the orders" description={read.error} action={<Button onClick={read.reload}>Try again</Button>} /> : <div className={s.reading} role="status">Reading the orders…</div>
  const list = read.data.rows
  if (!list.length) return <Banner tone="info" title="No orders yet">Press &quot;Order from them&quot; to make the first one.</Banner>
  return (
    <>
      <SummaryTable label={`Orders to ${name}`} density="roomy" stackOnPhone columns={['Order', 'State', 'Products', 'Pieces', 'Total', 'Sent', 'Due', '']} align={[undefined, undefined, undefined, 'right', 'right', undefined, undefined, 'right']} widths={['12%', '17%', '12%', '8%', '17%', '10%', '15%', '9%']}
        rows={list.map((o) => ({ id: o.id, cells: [
          <b key="i">{o.number}</b>, <StatePill key="s" o={o} />, <Thumbs key="t" products={o.products} count={o.productCount} />, o.pieces, <span key="m">{withLock(amount(o.totalCents, o.currency), HIDDEN_WHY)} {o.currency !== 'EUR' && <span className={s.sub}>{inEuroWords(o.euroCents, o.currency)}</span>}</span>,
          o.sentAt ? shortDay(o.sentAt) : 'Not sent', o.due.lateDays ? <span key="d" className={s.bad}>{longDay(o.due.date)} · {plural(o.due.lateDays, 'day')} late</span> : longDay(o.due.date), <Button key="b" size="sm" touch={narrow} aria-label={`Open ${o.number}`} onClick={() => onPo(o.id)}>Open</Button>,
        ] }))} />
      {read.data.total > list.length && <span className={s.sub}>The newest {list.length} of {read.data.total}. <Link href={`${PO_PAGE}?view=all&supplier=${id}`}>See all in Purchase orders</Link></span>}
    </>
  )
}
