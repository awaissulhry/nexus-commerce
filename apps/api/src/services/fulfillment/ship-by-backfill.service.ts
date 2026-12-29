/**
 * Outbound T13 — the ship-by day of open orders. Orders of our own shop that have none get theirs by themselves, each hour
 * (jobs/ship-by-fill.job.ts, `onlyMissing`): no channel call, one audit row per order. The door POST
 * /api/fulfillment/outbound/ship-by/backfill is for the other channels, dry run first.
 *
 * Open orders only (not shipped, not cancelled, not in the bin): each gets its ship-by from ship-by.ts as a fresh
 * import would give it, merged so a CHANNEL date is never replaced by a rule or an estimate.
 *   Amazon   the stored order's LatestShipDate (amazonMetadata)              no channel call
 *   Shopify  purchase + 1 working day, Europe/Rome                           no channel call
 *   eBay     one getOrder per order through the gateway (fetchEbayOrderById); unreadable → purchase + handling days
 *   Etsy     one getShopReceipt per order through the gateway (pullEtsyReceipt); unreadable → left as it is
 *
 * dryRun (the default) writes nothing and returns counts per channel and source plus 20 sample changes. A real run
 * writes in batches of 100, each in one transaction with one audit row per changed order naming the signed-in user.
 * Idempotent: a second run finds nothing to change. Each write is conditional on the order still being unshipped.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import {
  amazonShipBy, ebayChannelShipByDate, ebayShipBy, etsyExpectedShipSeconds, etsyShipBy, mergeShipBy, shopifyShipBy,
  SHIP_BY_SOURCES, type ShipBy, type ShipBySource,
} from './ship-by.js'

export const BACKFILL_CHANNELS = ['AMAZON', 'EBAY', 'ETSY', 'SHOPIFY'] as const
type BackfillChannel = (typeof BACKFILL_CHANNELS)[number]
const OPEN_STATUSES = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD', 'AWAITING_PAYMENT'] as const
const BATCH = 100
const DEFAULT_LIMIT = 500
const MAX_LIMIT = 2000
const SAMPLE = 20

export class ShipByBackfillInputError extends Error {
  readonly statusCode = 400
  readonly code = 'invalid_input'
}

export interface ShipByBackfillInput {
  dryRun: boolean
  since: Date | null
  channel: BackfillChannel | null
  limit: number
  /** Only orders without a day: one that has a day keeps it. For the hourly job; the door does not know it. */
  onlyMissing?: boolean
}

/** The body as the route receives it. dryRun defaults to TRUE: only an explicit false writes. */
export function parseShipByBackfillInput(body: unknown): ShipByBackfillInput {
  const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>
  if (b.dryRun !== undefined && typeof b.dryRun !== 'boolean') throw new ShipByBackfillInputError('dryRun must be true or false')
  let since: Date | null = null
  if (b.since !== undefined && b.since !== null) {
    since = typeof b.since === 'string' ? new Date(b.since) : null
    if (!since || !Number.isFinite(since.getTime())) throw new ShipByBackfillInputError('since must be an ISO date')
  }
  let channel: BackfillChannel | null = null
  if (b.channel !== undefined && b.channel !== null) {
    if (!(BACKFILL_CHANNELS as readonly unknown[]).includes(b.channel)) throw new ShipByBackfillInputError(`channel must be one of ${BACKFILL_CHANNELS.join(', ')}`)
    channel = b.channel as BackfillChannel
  }
  let limit = DEFAULT_LIMIT
  if (b.limit !== undefined) {
    if (typeof b.limit !== 'number' || !Number.isSafeInteger(b.limit) || b.limit < 1 || b.limit > MAX_LIMIT) throw new ShipByBackfillInputError(`limit must be a whole number from 1 to ${MAX_LIMIT}`)
    limit = b.limit
  }
  return { dryRun: b.dryRun !== false, since, channel, limit }
}

/** The channel reads, injectable so tests use fixtures (never a live call). */
export interface ShipByBackfillReads {
  ebayOrder(connectionId: string, orderId: string): Promise<unknown>
  etsyReceipt(connectionId: string, receiptId: string): Promise<unknown | null>
}

export const gatewayShipByReads: ShipByBackfillReads = {
  async ebayOrder(connectionId, orderId) {
    const [{ fetchEbayOrderById }, { ebaySellerIdentity }] = await Promise.all([
      import('../ebay-orders.service.js'), import('../cx/ebay-identity.js'),
    ])
    const account = await prisma.channelConnection.findFirst({ where: { id: connectionId, channelType: 'EBAY' }, select: { externalAccountId: true, connectionMetadata: true } })
    if (!account) throw new Error('eBay account not found')
    return fetchEbayOrderById(connectionId, orderId, { environment: ebaySellerIdentity(account).environment })
  },
  async etsyReceipt(connectionId, receiptId) {
    const { pullEtsyReceipt } = await import('../etsy/receipts.service.js')
    return pullEtsyReceipt(connectionId, receiptId)
  },
}

interface OpenOrderRow {
  id: string
  channel: string
  channelOrderId: string
  channelConnectionId: string | null
  purchaseDate: Date | null
  shipByDate: Date | null
  shipBySource: string | null
  amazonMetadata: Prisma.JsonValue
}

interface Derived { next: ShipBy; readFailed: boolean }

async function derive(o: OpenOrderRow, reads: ShipByBackfillReads): Promise<Derived> {
  switch (o.channel as BackfillChannel) {
    case 'AMAZON': {
      const latest = (o.amazonMetadata as { LatestShipDate?: unknown } | null)?.LatestShipDate
      return { next: amazonShipBy(typeof latest === 'string' ? latest : null), readFailed: false }
    }
    case 'SHOPIFY':
      return { next: shopifyShipBy(o.purchaseDate), readFailed: false }
    case 'EBAY': {
      let channelShipByDate: Date | null = null
      let readFailed = false
      if (o.channelConnectionId) {
        try { channelShipByDate = ebayChannelShipByDate(await reads.ebayOrder(o.channelConnectionId, o.channelOrderId)) }
        catch { readFailed = true }
      } else readFailed = true
      return { next: ebayShipBy({ channelShipByDate, purchaseDate: o.purchaseDate }), readFailed }
    }
    case 'ETSY': {
      if (!o.channelConnectionId) return { next: { shipByDate: null, shipBySource: 'UNKNOWN' }, readFailed: true }
      try {
        const receipt = await reads.etsyReceipt(o.channelConnectionId, o.channelOrderId)
        const tx = (receipt as { transactions?: unknown } | null)?.transactions
        return { next: etsyShipBy(Array.isArray(tx) ? tx.map(etsyExpectedShipSeconds) : []), readFailed: receipt === null }
      } catch {
        return { next: { shipByDate: null, shipBySource: 'UNKNOWN' }, readFailed: true }
      }
    }
  }
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)
const same = (a: ShipBy, o: OpenOrderRow) => (a.shipByDate?.getTime() ?? null) === (o.shipByDate?.getTime() ?? null) && a.shipBySource === o.shipBySource

type Counts = Record<string, { scanned: number; changes: number; readFailed: number; sources: Record<ShipBySource, number> }>
const emptySources = () => Object.fromEntries(SHIP_BY_SOURCES.map((s) => [s, 0])) as Record<ShipBySource, number>

/** `actor`: the person; null = Nexus by itself. */
export async function runShipByBackfill(input: ShipByBackfillInput, actor: string | null, reads: ShipByBackfillReads = gatewayShipByReads) {
  const where: Prisma.OrderWhereInput = {
    channel: input.channel ? input.channel : { in: [...BACKFILL_CHANNELS] },
    status: { in: [...OPEN_STATUSES] },
    shippedAt: null,
    cancelledAt: null,
    deletedAt: null,
    ...(input.since ? { purchaseDate: { gte: input.since } } : {}),
    // An order without a day of its own has nothing to work it out from: it is marked once and not looked at each hour.
    ...(input.onlyMissing ? { shipByDate: null, OR: [{ shipBySource: null }, { shipBySource: { not: 'UNKNOWN' } }] } : {}),
  }
  const byChannel: Counts = {}
  const sample: Array<{ orderId: string; channel: string; channelOrderId: string; from: { shipByDate: string | null; source: string | null }; to: { shipByDate: string | null; source: ShipBySource } }> = []
  let scanned = 0
  let changes = 0
  let changed = 0
  let cursor: string | undefined
  let hasMore = false

  while (scanned < input.limit) {
    const take = Math.min(BATCH, input.limit - scanned)
    const rows = await prisma.order.findMany({
      where, orderBy: { id: 'asc' }, take: take + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, channel: true, channelOrderId: true, channelConnectionId: true, purchaseDate: true, shipByDate: true, shipBySource: true, amazonMetadata: true },
    }) as OpenOrderRow[]
    hasMore = rows.length > take
    const batch = rows.slice(0, take)
    if (batch.length === 0) break
    cursor = batch[batch.length - 1].id
    scanned += batch.length

    const writes: Array<{ row: OpenOrderRow; to: ShipBy }> = []
    for (const row of batch) {
      const { next, readFailed } = await derive(row, reads)
      const to = mergeShipBy(row, next)
      const c = byChannel[row.channel] ??= { scanned: 0, changes: 0, readFailed: 0, sources: emptySources() }
      c.scanned++
      c.sources[to.shipBySource]++
      if (readFailed) c.readFailed++
      if (same(to, row)) continue
      c.changes++
      changes++
      writes.push({ row, to })
      if (sample.length < SAMPLE) {
        sample.push({ orderId: row.id, channel: row.channel, channelOrderId: row.channelOrderId,
          from: { shipByDate: iso(row.shipByDate), source: row.shipBySource }, to: { shipByDate: iso(to.shipByDate), source: to.shipBySource } })
      }
    }

    if (!input.dryRun && writes.length) {
      changed += await prisma.$transaction(async (tx) => {
        let done = 0
        const audits: Prisma.AuditLogCreateManyInput[] = []
        for (const { row, to } of writes) {
          const res = await tx.order.updateMany({ where: { id: row.id, shippedAt: null, cancelledAt: null, ...(input.onlyMissing ? { shipByDate: null } : {}) }, data: { shipByDate: to.shipByDate, shipBySource: to.shipBySource } })
          if (res.count !== 1) continue
          done++
          audits.push({
            userId: actor, entityType: 'Order', entityId: row.id, action: 'ship-by-backfill',
            before: { shipByDate: iso(row.shipByDate), shipBySource: row.shipBySource },
            after: { shipByDate: iso(to.shipByDate), shipBySource: to.shipBySource },
            metadata: { channel: row.channel, channelOrderId: row.channelOrderId, source: 'outbound-ship-by-backfill' },
          })
        }
        if (audits.length) await tx.auditLog.createMany({ data: audits })
        return done
      })
    }
    if (!hasMore) break
  }

  return { dryRun: input.dryRun, scanned, hasMore, changes, changed, byChannel, sample }
}
