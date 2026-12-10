/**
 * L.8 — Lot expiry alert cron.
 *
 * Schedule: '30 6 * * *' UTC (daily 06:30, just after the stockout
 * detector at 06:30 — same operator-morning slot). Scans for lots
 * with expiresAt within NEXUS_LOT_EXPIRY_HORIZON_DAYS (default 30),
 * unitsRemaining > 0, and no OPEN recall.
 *
 * Today the alert is observability-only: counts go into the cron
 * observability log so the operator's morning dashboard shows
 * "12 lots expiring this month". When a notification surface lands
 * (Slack / email / insights panel), the cron will fan out per-lot
 * notifications. Until then, on-demand queries via GET
 * /api/stock/lots?expiringWithinDays=N cover the operator workflow.
 *
 * Default-on; opt out via NEXUS_ENABLE_LOT_EXPIRY_ALERT_CRON=0.
 *
 * Notices (default OFF; on with NEXUS_LOT_EXPIRY_NOTIFY=1, read each run): the business's owners get one
 * notice per lot and stage in the bell — `lot-expiring` (warn) inside the horizon, `lot-expired` (danger)
 * once past its date with units left — never repeated (`once`). More than LOT_NOTICE_LIMIT lots in one run
 * → one summary notice for the day instead. Off → exactly the log-only behaviour above.
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'
import { notifyOwners } from '../services/stock-pool/pool-notify.js'

/** More lots than this in one run → one summary notice instead of one per lot. */
export const LOT_NOTICE_LIMIT = 20
const LOTS_HREF = '/fulfillment/stock/lots'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayText = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
const unitsText = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'} left`

type LotSummary = { withinDays: number; lotCount: number; productCount: number; soonestDays: number | null }

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
/** Per business (workspace id): the cron runs once per business, so one shared value would keep only the last. */
const lastSummary = new Map<string, LotSummary>()

export async function runLotExpiryAlertOnce(targetWithinDays?: number): Promise<void> {
  if (process.env.NEXUS_ENABLE_LOT_EXPIRY_ALERT_CRON === '0') {
    logger.info('lot-expiry-alert cron: disabled via NEXUS_ENABLE_LOT_EXPIRY_ALERT_CRON=0')
    return
  }
  const horizonRaw = targetWithinDays
    ?? Number(process.env.NEXUS_LOT_EXPIRY_HORIZON_DAYS ?? '30')
  const horizon = Number.isFinite(horizonRaw) && horizonRaw > 0
    ? Math.min(365, Math.floor(horizonRaw))
    : 30
  const cutoff = new Date(Date.now() + horizon * 86400_000)

  try {
    await recordCronRun('lot-expiry-alert', async () => {
      const lots = await prisma.lot.findMany({
        where: {
          unitsRemaining: { gt: 0 },
          expiresAt: { not: null, lte: cutoff },
          recalls: { none: { status: 'OPEN' } },
        },
        orderBy: { expiresAt: 'asc' },
        select: {
          id: true, lotNumber: true, expiresAt: true, unitsRemaining: true,
          productId: true,
          product: { select: { sku: true, name: true } },
          variation: { select: { sku: true } },
        },
      })

      const productCount = new Set(lots.map((l) => l.productId)).size
      const soonestDays = lots[0]?.expiresAt
        ? Math.max(0, Math.ceil((lots[0].expiresAt.getTime() - Date.now()) / 86400_000))
        : null

      lastRunAt = new Date()
      const workspaceId = workspaceIdForQuery()
      lastSummary.set(workspaceId, { withinDays: horizon, lotCount: lots.length, productCount, soonestDays })

      if (lots.length > 0) {
        logger.info('lot-expiry-alert cron: lots within horizon', {
          horizonDays: horizon,
          lotCount: lots.length,
          productCount,
          soonestDays,
          // Top 5 sample so the log isn't spammy when many lots match.
          sample: lots.slice(0, 5).map((l) => ({
            sku: l.product?.sku,
            lot: l.lotNumber,
            expiresAt: l.expiresAt?.toISOString(),
            unitsRemaining: l.unitsRemaining,
          })),
        })
      } else {
        logger.info('lot-expiry-alert cron: no lots expiring within horizon', { horizonDays: horizon })
      }
      const summary = `horizon=${horizon}d lots=${lots.length} products=${productCount}`
      if (process.env.NEXUS_LOT_EXPIRY_NOTIFY !== '1' || lots.length === 0) return summary
      const created = await notifyLots(lots, horizon, workspaceId)
      return `${summary} notices=${created}`
    })
  } catch (err) {
    logger.error('lot-expiry-alert cron: failure', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

type FoundLot = {
  id: string; lotNumber: string; expiresAt: Date | null; unitsRemaining: number
  product: { sku: string } | null; variation: { sku: string } | null
}

/** Tells the business's owners; returns how many notices were written. Never throws (notifyOwners). */
async function notifyLots(lots: FoundLot[], horizon: number, workspaceId: string): Promise<number> {
  const now = Date.now()
  const isExpired = (l: FoundLot) => l.expiresAt !== null && l.expiresAt.getTime() < now
  if (lots.length > LOT_NOTICE_LIMIT) {
    const expired = lots.filter(isExpired).length
    const day = new Date(now).toISOString().slice(0, 10)
    const { created } = await notifyOwners({
      type: 'lot-expiry-summary',
      severity: expired > 0 ? 'danger' : 'warn',
      title: `${lots.length} lots expire within ${horizon} days`,
      body: expired > 0 ? `${expired} already expired` : null,
      entityType: 'LotExpirySweep',
      entityId: `lot-expiry-summary:${day}`,
      href: LOTS_HREF,
      meta: { lotCount: lots.length, expiredCount: expired, horizonDays: horizon },
      once: true,
    }, workspaceId)
    return created
  }
  let total = 0
  for (const lot of lots) {
    if (!lot.expiresAt) continue
    const expired = isExpired(lot)
    const sku = lot.variation?.sku ?? lot.product?.sku ?? 'unknown SKU'
    const { created } = await notifyOwners({
      type: expired ? 'lot-expired' : 'lot-expiring',
      severity: expired ? 'danger' : 'warn',
      title: `Lot ${lot.lotNumber} of ${sku} ${expired ? 'expired' : 'expires'} on ${dayText(lot.expiresAt)} · ${unitsText(lot.unitsRemaining)}`,
      entityType: 'Lot',
      entityId: lot.id,
      href: LOTS_HREF,
      meta: { lotNumber: lot.lotNumber, sku, expiresAt: lot.expiresAt.toISOString(), unitsRemaining: lot.unitsRemaining },
      once: true,
    }, workspaceId)
    total += created
  }
  return total
}

export function startLotExpiryAlertCron(): void {
  if (scheduledTask) {
    logger.warn('lot-expiry-alert cron already started — skipping')
    return
  }
  const schedule = process.env.NEXUS_LOT_EXPIRY_ALERT_CRON_SCHEDULE ?? '30 6 * * *'
  if (!cron.validate(schedule)) {
    logger.error('lot-expiry-alert cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => { await runLotExpiryAlertOnce() })
  logger.info('lot-expiry-alert cron: scheduled', { schedule })
}

export function stopLotExpiryAlertCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getLotExpiryAlertStatus() {
  return { scheduled: scheduledTask !== null, lastRunAt, lastSummary: Object.fromEntries(lastSummary) }
}
