'use client'

/**
 * ISR v2 RE-3 — History (board R06 lower): every stored suggestion for this SKU and what happened to it
 * (GET …/:productId/history?limit=50). The dismiss reason needs `dismissedReason` in the history read (S4): Coming later;
 * until then the line says "Dismissed".
 */
import Link from '@/lib/workspaces/Link'
import { SummaryTable } from '@/design-system/components'
import { Pill } from '@/design-system/primitives'
import { ReadError } from '../../_ui/ReadError'
import { historyRows } from './skuWindowModel'
import type { WindowRead } from './useWindowRead'
import type { HistoryBody } from './windowTypes'
import { poHref } from '../_orders/ordersParams'
import styles from './skuWindow.module.css'

export function HistoryTab({ history }: { history: WindowRead<HistoryBody> }) {
  const rows = historyRows(history.data?.history)
  return (
    <section className={styles.sec} aria-labelledby="sw-hist">
      <h3 className={styles.h3} id="sw-hist">Suggestions for this SKU · last 50</h3>
      {history.error && !history.data ? (
        <ReadError thing="the suggestion history" error={history.error} shown={false} onRetry={history.reload} reading={history.reading} />
      ) : history.reading && !history.data ? <p className={styles.note}>Reading the history…</p>
        : rows.length === 0 ? <p className={styles.note}>No suggestion was stored for this SKU yet.</p> : (
          <SummaryTable label="Suggestions for this SKU" density="roomy" stackOnPhone
            columns={['Run', 'Order urgency', 'Suggested', 'Decision', 'Detail']} align={[undefined, undefined, 'right', undefined, 'left']}
            widths={['16%', '14%', '12%', '14%']}
            rows={rows.map((r) => ({ id: r.id, cells: [
              r.run,
              <Pill key="u" tone={r.urgency.tone} dot>{r.urgency.word}</Pill>,
              r.qty,
              <Pill key="d" tone={r.decision.tone}>{r.decision.word}</Pill>,
              r.poId ? <Link className="nds-cell-title-link" href={poHref(r.poId)}>{r.detail}</Link> : r.detail,
            ] }))} />
        )}
      <p className={styles.small}>
        <b>Coming later</b>: why a suggestion was dismissed. Until then the line says &quot;Dismissed&quot;.
      </p>
    </section>
  )
}
