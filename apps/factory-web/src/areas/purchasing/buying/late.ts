import type { SupplyLateList } from '../../planning/exceptions/supply-late/api'
import type { LateLine } from './view/LateLines'

/** The late deliveries of the plants as "comes too late" lines, the worst first: only what really makes one of our orders wait. */
export function lateLinesOf(lists: readonly SupplyLateList[], companyId: string): LateLine[] {
  return lists
    .flatMap((list) =>
      list.exceptions.flatMap((row): (LateLine & { readonly days: number })[] => {
        const chase = row.fixes?.chase
        if (!chase || row.status === 'RESOLVED') return []
        const waits = [...new Map((row.fixes?.repromise ?? []).map((entry) => [entry.order.id, { id: entry.order.id, number: entry.order.number, orderLineId: entry.orderLine.id }])).values()]
        return [
          {
            id: row.id,
            thing: chase.line.name ?? chase.line.item,
            order: { id: chase.purchaseOrder.id, number: chase.purchaseOrder.number },
            supplier: chase.supplier?.name ?? '',
            companyId,
            siteId: row.siteId,
            comes: row.overdue ? null : row.supplyDate,
            needed: row.needDate,
            waits,
            days: row.daysLate ?? 0,
          },
        ]
      }),
    )
    .sort((a, b) => b.waits.length - a.waits.length || b.days - a.days)
    .map(({ days: _days, ...line }) => line)
}
