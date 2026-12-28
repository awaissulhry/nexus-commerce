/**
 * Per channel, for the table on Stock › Sync control: may Nexus write there now, when did a stock number last arrive, and how many
 * did not arrive in the last 24 hours. Reads only; no call to a channel.
 *
 *   mode         the publish switch that the gateway asks before each write (`publishModeOf`): live · dry-run · sandbox · gated (off)
 *   lastSentAt   the newest stock number that arrived. A dry run is no arrival (`completedSyncQueueData` leaves its time empty).
 *                Rows that arrived are kept for some weeks (ads-retention.job.ts): null = none in that time
 *   failed24h    stock numbers that failed in the last 24 hours and still wait
 */
import prisma from '../../db.js'
import { publishModeOf, type PublishMode } from '../gateway/channels.js'
import type { GatewayChannel } from '../gateway/vocabulary.js'

const GATEWAY = { AMAZON: 'AMAZON_SP', EBAY: 'EBAY', SHOPIFY: 'SHOPIFY', ETSY: 'ETSY' } as const satisfies Record<string, GatewayChannel>
type StockChannel = keyof typeof GATEWAY
const CHANNELS = Object.keys(GATEWAY) as StockChannel[]
const DAY_MS = 24 * 3600_000

export interface StockPushStatus { channel: StockChannel; mode: PublishMode; lastSentAt: Date | null; failed24h: number }

export async function stockPushStatus(now: Date = new Date()): Promise<StockPushStatus[]> {
  const stockNumbers = { syncType: 'QUANTITY_UPDATE', targetChannel: { in: CHANNELS } }
  const [sent, failed] = await Promise.all([
    prisma.outboundSyncQueue.groupBy({ by: ['targetChannel'], where: { ...stockNumbers, syncStatus: 'SUCCESS', syncedAt: { not: null } }, _max: { syncedAt: true } }),
    prisma.outboundSyncQueue.groupBy({ by: ['targetChannel'], where: { ...stockNumbers, syncStatus: 'FAILED', updatedAt: { gte: new Date(now.getTime() - DAY_MS) } }, _count: { _all: true } }),
  ])
  return CHANNELS.map((channel) => ({
    channel,
    mode: publishModeOf(GATEWAY[channel]),
    lastSentAt: sent.find((r) => r.targetChannel === channel)?._max.syncedAt ?? null,
    failed24h: failed.find((r) => r.targetChannel === channel)?._count._all ?? 0,
  }))
}
