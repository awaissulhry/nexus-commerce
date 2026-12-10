/**
 * Outbound v2 (ov2/api-routing-log-names) — the warehouse routing log, read out of the route (it was the query in
 * routes/orders-routing.routes.ts). Each decision also names its rule and its warehouse, so the Routing log screen shows
 * words, not ids: ruleName (null when the rule was deleted; ruleId is kept), warehouseCode / warehouseName (null when
 * the warehouse is gone or the decision has none). Three queries per page, whatever the number of rows.
 */
import prisma from '../../db.js'

export const ROUTING_LOG_DEFAULT_LIMIT = 50
export const ROUTING_LOG_MAX_LIMIT = 200

export async function routingLog({ limit, method }: { limit?: string | number | null; method?: string | null } = {}) {
  const take = Math.min(Number.parseInt(String(limit ?? ROUTING_LOG_DEFAULT_LIMIT), 10) || ROUTING_LOG_DEFAULT_LIMIT, ROUTING_LOG_MAX_LIMIT)
  const rows = await prisma.routingDecision.findMany({
    where: method ? { method } : {},
    orderBy: { createdAt: 'desc' },
    take,
    select: {
      id: true,
      orderId: true,
      warehouseId: true,
      method: true,
      ruleId: true,
      scoreSummary: true,
      createdAt: true,
      order: { select: { channel: true, marketplace: true, channelOrderId: true, customerName: true, shippingAddress: true } },
    },
  })
  const ruleIds = [...new Set(rows.map((r) => r.ruleId).filter((id): id is string => !!id))]
  const warehouseIds = [...new Set(rows.map((r) => r.warehouseId).filter((id): id is string => !!id))]
  const [rules, warehouses] = await Promise.all([
    prisma.orderRoutingRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, name: true } }),
    prisma.warehouse.findMany({ where: { id: { in: warehouseIds } }, select: { id: true, code: true, name: true } }),
  ])
  const ruleName = new Map(rules.map((r) => [r.id, r.name]))
  const warehouse = new Map(warehouses.map((w) => [w.id, w]))
  const decisions = rows.map((row) => {
    const wh = row.warehouseId ? warehouse.get(row.warehouseId) : undefined
    return {
      ...row,
      ruleName: row.ruleId ? ruleName.get(row.ruleId) ?? null : null,
      warehouseCode: wh?.code ?? null,
      warehouseName: wh?.name ?? null,
    }
  })
  return { decisions }
}
