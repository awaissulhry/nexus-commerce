/**
 * Outbound v2 (ov2/api-routing-log-names) — the warehouse routing log, read out of the route (it was the query in
 * routes/orders-routing.routes.ts). Each decision also names its rule and its warehouse, so the Routing log screen shows
 * words, not ids: ruleName (null when the rule was deleted; ruleId is kept), warehouseCode / warehouseName (null when
 * the warehouse is gone or the decision has none). Three queries per page, whatever the number of rows, and one more for
 * `total` when the page is full (there are older decisions).
 *
 * Filters, each optional, all of them over every decision and not only the newest: `method`, `channel` of the order,
 * `warehouseId` it was sent to, `from` / `to` (YYYY-MM-DD, days of the business, both in).
 *
 * Privacy (ov2/routing-log): an order carries only what the log shows — its channel, market, number, the buyer's name and
 * the ship-to country (`shipsTo`, the edited address first). Never the street, postal code, phone or e-mail.
 * `warehouses` names every warehouse a decision mentions, the chosen one and each scored one (`scoreSummary` keys), so
 * the scores read as codes for a person who cannot open the warehouse list.
 */
import { OrderChannel, type Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { addDays, businessPlace, isDay, startOf } from '../numbers/period.js'
import { shipToCountryOf } from './ship-to.js'

export const ROUTING_LOG_DEFAULT_LIMIT = 50
export const ROUTING_LOG_MAX_LIMIT = 200

export interface RoutingLogQuery {
  limit?: string | number | null
  method?: string | null
  channel?: string | null
  warehouseId?: string | null
  from?: string | null
  to?: string | null
}

/** A day that is no day, or a channel that does not exist: the route answers 400, never the whole log as if it matched. */
export class RoutingLogQueryError extends Error {
  readonly statusCode = 400
}

async function whereOf({ method, channel, warehouseId, from, to }: RoutingLogQuery): Promise<Prisma.RoutingDecisionWhereInput> {
  const where: Prisma.RoutingDecisionWhereInput = {}
  if (method) where.method = method
  if (warehouseId) where.warehouseId = warehouseId
  if (channel) {
    if (!Object.prototype.hasOwnProperty.call(OrderChannel, channel)) throw new RoutingLogQueryError('This channel does not exist.')
    where.order = { channel: channel as OrderChannel }
  }
  if (from || to) {
    if ((from && !isDay(from)) || (to && !isDay(to))) throw new RoutingLogQueryError('Give a day as YYYY-MM-DD.')
    const { timeZone } = await businessPlace()
    where.createdAt = { ...(from ? { gte: startOf(from, timeZone) } : {}), ...(to ? { lt: startOf(addDays(to, 1), timeZone) } : {}) }
  }
  return where
}

export async function routingLog(query: RoutingLogQuery = {}) {
  const take = Math.min(Number.parseInt(String(query.limit ?? ROUTING_LOG_DEFAULT_LIMIT), 10) || ROUTING_LOG_DEFAULT_LIMIT, ROUTING_LOG_MAX_LIMIT)
  const where = await whereOf(query)
  const rows = await prisma.routingDecision.findMany({
    where,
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
      order: { select: { channel: true, marketplace: true, channelOrderId: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } },
    },
  })
  const ruleIds = [...new Set(rows.map((r) => r.ruleId).filter((id): id is string => !!id))]
  const scoredIds = (summary: unknown): string[] => (summary && typeof summary === 'object' && !Array.isArray(summary) ? Object.keys(summary) : [])
  const warehouseIds = [...new Set(rows.flatMap((r) => [r.warehouseId, ...scoredIds(r.scoreSummary)]).filter((id): id is string => !!id))]
  const [rules, warehouses, total] = await Promise.all([
    prisma.orderRoutingRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, name: true } }),
    prisma.warehouse.findMany({ where: { id: { in: warehouseIds } }, select: { id: true, code: true, name: true } }),
    rows.length < take ? rows.length : prisma.routingDecision.count({ where }),
  ])
  const ruleName = new Map(rules.map((r) => [r.id, r.name]))
  const warehouse = new Map(warehouses.map((w) => [w.id, w]))
  const decisions = rows.map(({ order, ...row }) => {
    const wh = row.warehouseId ? warehouse.get(row.warehouseId) : undefined
    return {
      ...row,
      order: order
        ? { channel: order.channel, marketplace: order.marketplace, channelOrderId: order.channelOrderId, customerName: order.customerName, shipsTo: shipToCountryOf(order) }
        : null,
      ruleName: row.ruleId ? ruleName.get(row.ruleId) ?? null : null,
      warehouseCode: wh?.code ?? null,
      warehouseName: wh?.name ?? null,
    }
  })
  const named = [...warehouse.values()].map((w) => ({ id: w.id, code: w.code, name: w.name }))
  return { decisions, warehouses: named, total }
}
