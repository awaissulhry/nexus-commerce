'use client'

import { Columns3, List, Truck } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Button, Tag } from '@nexus/ui/primitives'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { DeptChip } from '../../../../../../lib/department/view/DeptChip'
import { useT } from '../../../../../../lib/i18n/provider'
import { StateChip } from '../../../../../../lib/order-cells/view/StateChip'
import { useCellWords } from '../../../../../../lib/order-cells/words'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { tabHref } from '../../../../../_shared/record-frame/address'
import type { Order } from '../../../api'
import { lifeOfOrder } from '../../band/model'
import { useFlowWords } from '../../flow-words'
import { linesProgressOf, type LineWhere } from '../../overview/lines-progress'
import { useLineLabels } from '../../../../../../lib/order-lines/line-label' // owr-a-f15b (W10)
import type { OrderRecordModel } from '../../record-model'
import { CardInfo, LinesTable } from './FlowParts'
import './flow-parts.css'

/**
 * owr-ord-fin1 (prototype rec.js:103 `progress`: the office's Overview while the order is in production) — "Progress by line": its mark,
 * the answer "N lines, N pieces.", All lines (the Lines tab) and its ⓘ "One row for each line: where its pieces are."; ONE row a line —
 * pic · Piece · Where it is · Basket · Worker (rec.js:71 whereTable, the office door). Where it is: the line's department (the basket
 * furthest behind), Ready to ship, "k of n shipped", Shipped, or the order's life while the line has no basket. It reads what the page
 * holds (the order's lines, S5's baskets of the order: overview/lines-progress.ts); the rows open nothing (P draws none). The older
 * face (stage counts, the line's window) stays ProgressCard.tsx, for a design case without the flow's reads.
 */
export function FlowProgressCard({ order, model }: { readonly order: Order; readonly model: OrderRecordModel }) {
  const t = useT('orders')
  const f = useFlowWords()
  const search = useSearchParams()?.toString() ?? ''
  const labels = useLineLabels(order.lines) // owr-a-f15b (F15 W10; P rec.js:72): each row's name, "Race suit 1"
  if (!model.flow) return null
  const progress = linesProgressOf(order.lines, model.flow.baskets, labels)
  const life = lifeOfOrder(order, model.flow.legs).life
  return (
    <OverviewCard
      icon={<Columns3 aria-hidden />}
      tone="orange"
      title={t('overview.progress')}
      count={progress.lines}
      answer={f('owr.progress.answer', { lines: f('owr.progress.lines', { count: progress.lines }), pieces: f('lm.where.pieces', { count: progress.pieces }) })}
      aside={
        <>
          <Button size="sm" variant="secondary" asChild>
            <TabLink href={tabHref(`${model.prefix}/sales/orders/${order.id}`, 'lines', search)}>
              <List size={14} aria-hidden /> {f('lm.where.allLines')}
            </TabLink>
          </Button>
          <CardInfo title={t('overview.progress')}>{f('owr.info.progress')}</CardInfo>
        </>
      }
    >
      <div className="fw-flow-lw is-more">
        <LinesTable more rows={progress.rows.map((row) => ({ ...row, where: <LineWhereChip where={row.where} life={life} /> }))} />
      </div>
    </OverviewCard>
  )
}

/** Where a line's pieces are, as the design's chips say it (rec.js:48-51 pieceWhere; ui.js stageChip, lifeChip). */
function LineWhereChip({ where, life }: { readonly where: LineWhere; readonly life: OrderLife }) {
  const f = useFlowWords()
  const cells = useCellWords()
  switch (where.kind) {
    case 'dept':
      return <DeptChip dept={where.dept} />
    case 'ready':
      return <Tag tone="success">{f('baskets.ready')}</Tag>
    case 'shipped':
      return <StateChip life="SHIPPED" />
    case 'partlyShipped':
      // P: qline('emerald', 'truck', 'k of n shipped') — the design's line chip in its emerald.
      return (
        <Tag tone="neutral" className="fw-flow-lw-chip is-emerald">
          <Truck size={13} aria-hidden /> {cells.life('note.PARTLY_SHIPPED', { shipped: where.shipped, total: where.total })}
        </Tag>
      )
    case 'life':
      return <StateChip life={life} />
  }
}
