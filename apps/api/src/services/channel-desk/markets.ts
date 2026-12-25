/**
 * Channels › Connection › Markets — switch one Amazon market off or on (`Marketplace.isActive`). It is the switch the readers of
 * orders, returns, settlements and reviews ask, and the lists of markets of a product. A person sees first what stops.
 *
 * The last market cannot go off: the order reader takes an empty list as "nobody set it" and reads its start list, so it would
 * switch markets ON (amazon-orders.service.ts `getActiveMarketplaceIdsFromDb`).
 */
import { placeName } from '@nexus/shared/listing-readiness'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'

export class MarketRefused extends Error {}
const LAST = 'One market has to stay on. To stop Amazon, disconnect the account below.'

/** The markets that have a switch: Amazon in Europe. The order reader knows no other, and the other channels have no market to switch. */
const SWITCHED: Prisma.MarketplaceWhereInput = { channel: 'AMAZON', region: 'EU', marketplaceId: { not: null } }
export async function marketSwitches(channel: string): Promise<Map<string, boolean>> {
  if (channel !== 'AMAZON') return new Map()
  return new Map((await prisma.marketplace.findMany({ where: SWITCHED, select: { code: true, isActive: true }, orderBy: { code: 'asc' } })).map((m) => [m.code, m.isActive]))
}

export interface MarketLook {
  market: string
  name: string
  on: boolean
  /** Listings buyers can buy there now. They stay online and keep getting stock and prices. */
  live: number
  openOrders: number
  openReturns: number
  /** Why it cannot go off; null = it can. */
  held: string | null
  /** Off since this moment; null = it is on, or nobody wrote it down. */
  offSince: string | null
}
export async function lookAtMarket(market: string): Promise<MarketLook | null> {
  const row = await prisma.marketplace.findFirst({ where: { ...SWITCHED, code: market }, select: { id: true, isActive: true } })
  if (!row) return null
  const here = { channel: 'AMAZON' as const, marketplace: market }
  const [live, openOrders, openReturns, on, last] = await Promise.all([
    prisma.channelListing.count({ where: { ...here, listingStatus: 'ACTIVE', product: { deletedAt: null } } }),
    prisma.order.count({ where: { ...here, deletedAt: null, status: { in: ['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED'] } } }),
    prisma.return.count({ where: { ...here, closedAt: null, status: { in: ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING'] } } }),
    prisma.marketplace.count({ where: { ...SWITCHED, isActive: true } }),
    row.isActive ? null : prisma.auditLog.findFirst({ where: { entityType: 'Marketplace', entityId: row.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ])
  return { market, name: placeName('AMAZON', market), on: row.isActive, live, openOrders, openReturns, held: row.isActive && on <= 1 ? LAST : null, offSince: last?.createdAt.toISOString() ?? null }
}

export async function switchMarket(market: string, on: boolean, actor: string | null): Promise<{ market: string; name: string; on: boolean; changed: boolean } | null> {
  const row = await prisma.$transaction(async (tx) => {
    // Two people who switch off the last two at the same moment go one after the other.
    await tx.$queryRaw`SELECT id FROM "Marketplace" WHERE channel = 'AMAZON' ORDER BY id COLLATE "C" FOR UPDATE`
    const found = await tx.marketplace.findFirst({ where: { ...SWITCHED, code: market }, select: { id: true, isActive: true } })
    if (!found || found.isActive === on) return found && { ...found, changed: false }
    if (!on && (await tx.marketplace.count({ where: { ...SWITCHED, isActive: true } })) <= 1) throw new MarketRefused(LAST)
    await tx.marketplace.update({ where: { id: found.id }, data: { isActive: on } })
    return { ...found, changed: true }
  })
  if (!row) return null
  const name = placeName('AMAZON', market)
  if (row.changed) await auditLogService.write({ userId: actor, entityType: 'Marketplace', entityId: row.id, action: 'update', before: { [name]: on ? 'Off' : 'On' }, after: { [name]: on ? 'On' : 'Off' }, metadata: { channel: 'AMAZON', marketplace: market } })
  return { market, name, on, changed: row.changed }
}
