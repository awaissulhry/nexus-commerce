/**
 * Channels › Connection › Markets — switch one Amazon market off or on (`Marketplace.isActive`). It is the switch the readers of
 * orders, returns, settlements and reviews ask, and the lists of markets of a product. A person sees first what stops.
 *
 * The last market cannot go off: the order reader takes an empty list as "nobody set it" and reads its start list, so it would
 * switch markets ON (amazon-orders.service.ts `getActiveMarketplaceIdsFromDb`).
 *
 * On again: the orders of the time between are read once, up to 30 days back (`readTheTimeBetween`, called by the order cron). The
 * history of the market says what is owed, so a restart or a silent Amazon loses nothing: it is tried again at the next reading.
 */
import { placeName } from '@nexus/shared/listing-readiness'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'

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
  /** When it goes on, its orders since this moment are read too; null = it is on. */
  readsSince: string | null
}

const BACK_MS = 30 * 86_400_000
const READ = 'orders-read'
interface HistoryRow { action: string; createdAt: Date; metadata: unknown }
/** What the history of a market says: off since when, and are the orders of that time still to be read? */
export function gapOf(history: readonly HistoryRow[]): { offSince: Date | null; owed: boolean } {
  const steps = history.map((row) => {
    const { on, readTo } = (row.metadata ?? {}) as { on?: boolean; readTo?: string }
    // A reading counts from its start: a market that went off while it ran has a new time between.
    return row.action === READ && readTo ? { at: new Date(readTo), read: true, on: false } : { at: row.createdAt, read: false, on }
  }).sort((a, b) => a.at.getTime() - b.at.getTime())
  let offSince: Date | null = null, owed = false
  for (const { at, read, on } of steps) {
    if (read) { offSince = null; owed = false } else if (on) owed = true
    else if (on === false) offSince ??= at
  }
  return { offSince, owed }
}
const historyOf = (ids: string[]) => prisma.auditLog.findMany({ where: { entityType: 'Marketplace', entityId: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { entityId: true, action: true, createdAt: true, metadata: true } })
/** The time between, at most 30 days: the reader of a new account goes as far back. */
const from = (offSince: Date | null, now: Date) => new Date(Math.max(offSince?.getTime() ?? 0, now.getTime() - BACK_MS))

export async function lookAtMarket(market: string, now = new Date()): Promise<MarketLook | null> {
  const row = await prisma.marketplace.findFirst({ where: { ...SWITCHED, code: market }, select: { id: true, isActive: true } })
  if (!row) return null
  const here = { channel: 'AMAZON' as const, marketplace: market }
  const [live, openOrders, openReturns, on, history] = await Promise.all([
    prisma.channelListing.count({ where: { ...here, listingStatus: 'ACTIVE', product: { deletedAt: null } } }),
    prisma.order.count({ where: { ...here, deletedAt: null, status: { in: ['PENDING', 'PROCESSING', 'ON_HOLD', 'PARTIALLY_SHIPPED'] } } }),
    prisma.return.count({ where: { ...here, closedAt: null, status: { in: ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTING'] } } }),
    prisma.marketplace.count({ where: { ...SWITCHED, isActive: true } }),
    row.isActive ? null : historyOf([row.id]),
  ])
  const offSince = history && gapOf(history).offSince
  return { market, name: placeName('AMAZON', market), on: row.isActive, live, openOrders, openReturns, held: row.isActive && on <= 1 ? LAST : null, offSince: offSince?.toISOString() ?? null, readsSince: history && from(offSince, now).toISOString() }
}

export async function switchMarket(market: string, on: boolean, actor: string | null): Promise<{ market: string; name: string; on: boolean; changed: boolean } | null> {
  const name = placeName('AMAZON', market)
  const row = await prisma.$transaction(async (tx) => {
    // Two people who switch off the last two at the same moment go one after the other.
    await tx.$queryRaw`SELECT id FROM "Marketplace" WHERE channel = 'AMAZON' ORDER BY id COLLATE "C" FOR UPDATE`
    const found = await tx.marketplace.findFirst({ where: { ...SWITCHED, code: market }, select: { id: true, isActive: true } })
    if (!found || found.isActive === on) return found && { ...found, changed: false }
    if (!on && (await tx.marketplace.count({ where: { ...SWITCHED, isActive: true } })) <= 1) throw new MarketRefused(LAST)
    await tx.marketplace.update({ where: { id: found.id }, data: { isActive: on } })
    // In the same step: without this line nobody would know which orders are missing.
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Marketplace', entityId: found.id, action: 'update', before: { [name]: on ? 'Off' : 'On' }, after: { [name]: on ? 'On' : 'Off' }, metadata: { channel: 'AMAZON', marketplace: market, on } } })
    return { ...found, changed: true }
  })
  return row && { market, name, on, changed: row.changed }
}

const running = new Set<string>()
/**
 * The orders of the markets that went on again, bought or changed while they were off. They go through the same door as every
 * order: one that is known is not taken twice. Amazon gave no answer: it stays owed.
 */
export async function readTheTimeBetween(now = new Date()): Promise<Array<{ market: string; since: string; orders: number }>> {
  const markets = await prisma.marketplace.findMany({ where: { ...SWITCHED, isActive: true }, select: { id: true, code: true, marketplaceId: true } })
  const history = markets.length ? await historyOf(markets.map((m) => m.id)) : []
  const done: Array<{ market: string; since: string; orders: number }> = []
  for (const { id, code, marketplaceId } of markets) {
    const { offSince, owed } = gapOf(history.filter((row) => row.entityId === id))
    if (!owed || running.has(id)) continue
    running.add(id)
    try {
      const { amazonOrdersService } = await import('../amazon-orders.service.js')
      const since = from(offSince, now)
      const read = await amazonOrdersService.syncNewOrders(since, { marketplaceIds: [marketplaceId!], limit: Number.MAX_SAFE_INTEGER })
      const silent = read.errors.find((e) => e.orderId === 'FETCH')
      if (silent) throw new Error(silent.error)
      await prisma.auditLog.create({ data: { userId: null, entityType: 'Marketplace', entityId: id, action: READ, after: { 'Orders read again': read.ordersFetched }, metadata: { channel: 'AMAZON', marketplace: code, since: since.toISOString(), readTo: now.toISOString() } } })
      done.push({ market: code, since: since.toISOString(), orders: read.ordersFetched })
    } catch (error) {
      logger.warn('markets: the orders of the time between could not be read, tried again at the next reading', { market: code, error: error instanceof Error ? error.message : String(error) })
    } finally { running.delete(id) }
  }
  return done
}
