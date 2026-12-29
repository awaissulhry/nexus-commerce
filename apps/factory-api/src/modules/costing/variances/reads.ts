import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDayRange, businessDayStart, toUtcIso } from '@nexus/factory-domain/core/time'
import { CLOSE_WAITS } from '@nexus/factory-domain/costing/close/rules'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import type { VariancesQuery } from '@nexus/factory-domain/costing/variances/contracts'
import type { VarianceCategory } from '@nexus/factory-domain/costing/variances/split'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { WORK_ORDER_VARIANCE_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where' // N33
import { contextOf } from '../../product/materials/store'
import { textOrNull, unique } from '../actual/store'
import { itemsOf, VARIANCE_COLUMNS } from '../close/views'
import { actualSettingsOf } from '../ppv/settings'
import { workOrderWhere } from '../../production/work-orders/scope' // B-PR-10
import { groupToday, onItsClock } from '../../../core/today'

/** N33: the variance lines a person may read, through their work orders (the choices of the bar). */
export const varianceWall = (actor: Actor): Prisma.WorkOrderVarianceWhereInput => ({
  AND: [
    scopeWhere(actor, COSTING_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.WorkOrderVarianceWhereInput,
    { close: { workOrder: { is: workOrderWhere(actor, COSTING_VIEW) } } }, // B-PR-10: the customers' work orders it reaches
  ],
})

/**
 * GET /costing/variances (B-W2b-411; FIN-030): the variance lines of the work orders' closes the caller may see
 * (costing.view over each line's company and site), newest close first, in pages; filters by company, site, work order,
 * category, the days of the closes, and whether the close still stands. The totals run over every line the filters find.
 * Per work order and category, never per person.
 */
export async function listVariances(caller: CommandCaller, query: VariancesQuery) {
  const actor = actorOf(contextOf(caller))
  const today = await caller.withClient((db) => groupToday(db, serverClock.now()))
  const where: Prisma.WorkOrderVarianceWhereInput = {
    AND: [
      varianceWall(actor),
      query.companyId ? { companyId: query.companyId } : {},
      query.siteId ? { siteId: query.siteId } : {},
      query.workOrderId ? { workOrderId: query.workOrderId } : {},
      query.category && query.category.length > 0 ? { category: { in: [...query.category] } } : {},
      query.live ? { close: { undoneAt: null } } : {},
      query.from ? onItsClock<Prisma.WorkOrderVarianceWhereInput>(today, (_day, zone) => ({ close: { closedAt: { gte: businessDayStart(query.from!, zone) } } })) : {},
      query.to ? onItsClock<Prisma.WorkOrderVarianceWhereInput>(today, (_day, zone) => ({ close: { closedAt: { lt: businessDayRange(query.to!, zone).end } } })) : {},
      // N33: the filter bar.
      filterWhere<typeof WORK_ORDER_VARIANCE_FILTERS, Prisma.WorkOrderVarianceWhereInput>(WORK_ORDER_VARIANCE_FILTERS, asksOf(actor, WORK_ORDER_VARIANCE_FILTERS, query.f), {
        category: ({ values }) => ({ category: { in: values as VarianceCategory[] } }),
        workOrder: ({ values }) => ({ workOrderId: { in: [...values] } }),
        site: ({ values }) => ({ siteId: { in: [...values] } }),
        material: ({ values }) => ({ itemId: { in: [...values] } }),
        closed: (ask) => onItsClock(today, (day, zone) => dayWhere<Prisma.WorkOrderVarianceWhereInput>(ask, { today: day, zone, column: (closedAt) => (closedAt ? { close: { is: { closedAt } } } : { id: { in: [] } }) })),
      }),
    ],
  }
  return caller.withClient(async (db) => {
    const rows = await db.workOrderVariance.findMany({ where: { AND: [where, query.cursor ? { id: { lt: query.cursor } } : {}] }, select: VARIANCE_COLUMNS, orderBy: { id: 'desc' }, take: query.limit + 1 })
    const page = rows.slice(0, query.limit)
    const closes = new Map((await db.workOrderClose.findMany({ where: { id: { in: unique(page.map((row) => row.closeId)) } }, select: { id: true, closedAt: true, undoneAt: true } })).map((row) => [row.id, row]))
    const orders = new Map((await db.workOrder.findMany({ where: { id: { in: unique(page.map((row) => row.workOrderId)) } }, select: { id: true, number: true } })).map((row) => [row.id, row]))
    const items = await itemsOf(db, page.map((row) => row.itemId))
    const totals = await db.workOrderVariance.groupBy({ by: ['currency', 'category'], where, _sum: { amount: true }, _count: { _all: true }, orderBy: [{ currency: 'asc' }, { category: 'asc' }] })
    const waits = query.companyId ? ((await actualSettingsOf(db, query.companyId)).postingsOn ? null : CLOSE_WAITS) : null
    return {
      rows: page.map((row) => {
        const close = closes.get(row.closeId)!
        const item = row.itemId ? items.get(row.itemId) : undefined
        return {
          id: row.id,
          closeId: row.closeId,
          workOrder: orders.get(row.workOrderId) ?? { id: row.workOrderId, number: '' },
          companyId: row.companyId,
          siteId: row.siteId,
          category: row.category as VarianceCategory,
          item: item ? { id: item.id, code: item.code, name: item.name, baseUom: item.baseUom as never } : null,
          standardQuantity: textOrNull(row.standardQuantity),
          actualQuantity: textOrNull(row.actualQuantity),
          standardUnitCost: asMoney('cost', textOrNull(row.standardUnitCost)),
          actualUnitCost: asMoney('cost', textOrNull(row.actualUnitCost)),
          amount: asMoney('cost', row.amount),
          currency: row.currency,
          closedAt: toUtcIso(close.closedAt),
          live: close.undoneAt === null,
          note: row.note,
        }
      }),
      totals: totals.map((row) => ({ currency: row.currency, category: row.category as VarianceCategory, lines: row._count._all, amount: asMoney('cost', row._sum.amount ?? 0) })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      waits,
    }
  })
}
