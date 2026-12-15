'use client'

/**
 * ISR v2 RE-3 — Channels (board R05 lower): cover per channel × market (the forecast detail's channelCover), Amazon's
 * restock number next to ours (GET fba-restock/by-sku per Amazon market: read only, never in our maths), and the Send to
 * FBA link card — what to send to Amazon is decided in Outbound › FBA (RULINGS O2). No control here changes an Amazon
 * FBA quantity.
 */
import { ExternalLink } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { KeyValue, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { coverRows, restockWords, type WindowRow } from './skuWindowModel'
import { useWindowRead } from './useWindowRead'
import type { DetailBody, RestockRow } from './windowTypes'
import styles from './skuWindow.module.css'

/** One Amazon market's restock row (null: Amazon has none for this SKU there). */
function useRestock(sku: string, market: string | null): RestockRow | null {
  const r = useWindowRead<RestockRow>(market ? `/api/fulfillment/replenishment/fba-restock/by-sku/${encodeURIComponent(sku)}?marketplaceCode=${market}` : null)
  return r.data
}

export function ChannelsTab({ row, detail, narrow }: { row: WindowRow; detail: DetailBody | null; narrow: boolean }) {
  const cover = detail?.channelCover ?? row.channelCover ?? []
  const amazonMarkets = [...new Set(cover.filter((c) => c.channel === 'AMAZON').map((c) => c.marketplace))].slice(0, 4)
  // A fixed number of hooks: up to four Amazon markets.
  const r0 = useRestock(row.sku, amazonMarkets[0] ?? null)
  const r1 = useRestock(row.sku, amazonMarkets[1] ?? null)
  const r2 = useRestock(row.sku, amazonMarkets[2] ?? null)
  const r3 = useRestock(row.sku, amazonMarkets[3] ?? null)
  const restock = [r0, r1, r2, r3].filter((r): r is RestockRow => !!r)
  const says: Record<string, number | null> = {}
  for (const r of restock) says[r.marketplaceCode] = r.recommendedReplenishmentQty
  const rows = coverRows(cover, says)
  const report = restockWords(restock)
  const low = rows.filter((r) => r.sub === 'FBA' && r.tone !== 'ok').map((r) => r.title.replace(/^Amazon /, ''))
  const fbaHref = `/fulfillment/outbound/fba?view=skus&sku=${encodeURIComponent(row.sku)}`

  return (
    <div className={styles.stack}>
      <section className={styles.sec} aria-labelledby="sw-cover">
        <h3 className={styles.h3} id="sw-cover">Cover per channel and market</h3>
        {rows.length === 0 ? <p className={styles.note}>No sales on any channel in the window.</p> : (
          <SummaryTable label="Cover per channel and market" density="roomy" stackOnPhone
            columns={['Channel · market', 'Stock', 'Speed', 'Cover', 'Note']} align={[undefined, 'right', 'right', 'left', 'left']}
            widths={['22%', '10%', '14%', '24%']}
            rows={rows.map((r) => ({ id: r.id, cells: [
              <><span className={styles.strong}>{r.title}</span><span className="nds-summary-sub">{r.sub}</span></>,
              r.stock,
              r.speed,
              <span key="c" className={styles.cover}>
                <span className={styles.cbar} data-tone={r.tone} aria-hidden="true">
                  <span style={{ width: `${Math.min(100, ((r.coverDays ?? 60) / 60) * 100)}%` }} />
                </span>
                <span className={styles.small}>{r.cover}</span>
              </span>,
              r.note,
            ] }))} />
        )}
      </section>

      {amazonMarkets.length > 0 && (
        <div className={styles.split}>
          <section className={styles.sec} aria-labelledby="sw-restock">
            <h3 className={styles.h3} id="sw-restock">Amazon&apos;s restock signal</h3>
            <KeyValue columns={2} labelCase="upper" items={[
              { label: 'Amazon restock report', value: report ?? 'No fresh report for this SKU' },
              { label: 'Used in our maths', value: 'No: shown for comparison only' },
            ]} />
          </section>
          <div className={styles.card}>
            <span className={styles.strong}>Send to FBA</span>
            <p className={styles.note}>
              {low.length ? `Amazon ${low.join(' and ')} ${low.length > 1 ? 'are' : 'is'} below ${low.length > 1 ? 'their' : 'its'} cover. ` : ''}
              What to send to Amazon, and when, is decided in Outbound › FBA (one formula, R-14). This PO refills your own warehouse first.
            </p>
            <Button block touch={narrow} asChild><Link href={fbaHref}><ExternalLink size={14} aria-hidden /> Open this SKU in Outbound › FBA</Link></Button>
          </div>
        </div>
      )}
    </div>
  )
}
