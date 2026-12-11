'use client'

/**
 * Outbound v2 (U18) — the cross-channel buyer profile (kept from the old page, now the DS Drawer): lifetime value, orders,
 * AOV, returns, refund rate, last order, channel mix and the 50 most recent other orders, matched by e-mail
 * (GET /api/orders/buyer-profile). The e-mail shows as the e-mail, never as the buyer's name.
 */
import { useEffect, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { Banner, Drawer, KeyValue } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { moneyWords } from '../../../fulfillment/outbound/_queue/queueModel'
import { orderTotalString } from '../../_lib/money'
import { buyerName } from './orderDetailOutbound'
import styles from './orderDetail.module.css'

interface Profile {
  customerName?: string | null
  ltv: number; orderCount: number; aov: number; returnsCount: number; refundRate: number; refundedOrders: number
  lastOrderAt?: string | null
  channels?: Record<string, number>
  orders: Array<{ id: string; channel: string; channelOrderId: string; purchaseDate?: string | null; createdAt: string; status: string; totalPrice: number; currencyCode: string | null }>
}

export function BuyerProfileDrawer({ email, excludeOrderId, onClose }: { email: string; excludeOrderId: string; onClose: () => void }) {
  const [data, setData] = useState<Profile | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch(`${getBackendUrl()}/api/orders/buyer-profile?email=${encodeURIComponent(email)}&excludeOrderId=${encodeURIComponent(excludeOrderId)}`, { cache: 'no-store' })
      .then(async (res) => { if (!res.ok) throw new Error(`The server said ${res.status}`); return res.json() })
      .then((d) => { if (!cancelled) setData(d) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? 'The profile could not be read') })
    return () => { cancelled = true }
  }, [email, excludeOrderId])

  const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
  return (
    <Drawer open onClose={onClose} title={(data && buyerName({ customerName: data.customerName ?? '' })) || 'Buyer profile'} subtitle={email} closeLabel="Close buyer profile" width={440}>
      {error && <Banner tone="danger" title="The buyer profile could not be read">{error}</Banner>}
      {!data && !error && <div role="status" aria-label="Reading the buyer profile"><Skeleton width={240} height={14} /></div>}
      {data && (
        <div className={styles.page}>
          <KeyValue labelCase="sentence" columns={2} phoneColumns={2} items={[
            { label: 'Lifetime value', value: moneyWords(data.ltv, 'EUR') },
            { label: 'Orders', value: data.orderCount.toLocaleString('en-GB') },
            { label: 'AOV', value: moneyWords(data.aov, 'EUR') },
            { label: 'Returns', value: String(data.returnsCount) },
            { label: 'Refund rate', value: `${(data.refundRate * 100).toFixed(1)}%`, hint: `${data.refundedOrders} refunded` },
            { label: 'Last order', value: day(data.lastOrderAt) },
          ]} />
          {Object.keys(data.channels ?? {}).length > 0 && (
            <div className={styles.row}>{Object.entries(data.channels!).map(([ch, n]) => <Tag key={ch} tone="neutral">{ch} {n}</Tag>)}</div>
          )}
          <div>
            <p className={styles.muted}>Recent orders ({data.orders.length})</p>
            {data.orders.length === 0 ? <p className={styles.note}>No other orders from this buyer.</p> : data.orders.map((o) => (
              <div key={o.id} className={styles.line}>
                <div className={styles.grow}>
                  <Link className="nds-cell-title-link" href={`/orders/${encodeURIComponent(o.id)}`} onClick={onClose}>{o.channelOrderId}</Link>
                  <div className={styles.muted}>{o.channel} · {day(o.purchaseDate ?? o.createdAt)} · {o.status}</div>
                </div>
                <span className={styles.right}>{orderTotalString({ totalPrice: o.totalPrice, currencyCode: o.currencyCode, status: o.status })}</span>
              </div>
            ))}
          </div>
          <Button size="sm" variant="link" inline asChild>
            <Link href={`/orders?customerEmail=${encodeURIComponent(email)}`} onClick={onClose}>View all orders from this buyer</Link>
          </Button>
        </div>
      )}
    </Drawer>
  )
}
