'use client'

/**
 * The shared price of a product: a press opens its prices on every channel, on the Pricing page, where a new price shows what is
 * left of it before it is sent. A product nobody gave a price says so; €0.00 looked like a price.
 */
import { NumericCell, type ICellRendererParams } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import type { ProductRow } from '../../_types'
import { SoftNumericCell, SoftValue } from './SoftValue'
import styles from './cells.module.css'

export function PriceCell(p: ICellRendererParams & Record<string, unknown>) {
  const row = p.data as (ProductRow & { childCount?: number }) | undefined
  // A group row adds prices up: it has no product to open.
  if (!row?.id || !row.sku) return <SoftNumericCell {...p} />
  return (
    <Link href={`/pricing?${new URLSearchParams({ search: row.sku })}`} className={styles.price} title={`See and change the prices of ${row.sku}`} onClick={(e) => e.stopPropagation()}>
      {row.basePrice ? <SoftValue id={row.id} value={p.value}><NumericCell {...p} /></SoftValue> : <span className={styles.muted}>No price</span>}
    </Link>
  )
}
