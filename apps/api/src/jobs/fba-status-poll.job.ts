/**
 * H.8d (Inbound) — FBA shipment status polling cron.
 *
 * Walks local FBAShipment rows that are NOT in a terminal state
 * (CLOSED / CANCELLED / DELETED / ERROR), batch-calls SP-API getShipments by ShipmentIdList, and
 * mirrors Amazon's authoritative status into the local row. Amazon's raw word lands in `amazonStatus`
 * (+ `amazonStatusAt`) on every read, even when the mapped status is unchanged.
 *
 * Why polling vs webhooks: SP-API doesn't push shipment status
 * changes. The Notifications API only delivers events for FEEDS,
 * REPORTS, and select order events — not inbound shipment lifecycle.
 * So polling is the only option. 15-min cadence balances freshness
 * vs API quota (getShipments has a 2 req/s burst, 2 req/s steady).
 *
 * Idempotent: each run is a one-shot fetch+update. No accumulating
 * state. Safe to re-run on any schedule. Manual trigger is exposed
 * via POST /fulfillment/fba/poll-status for verify scripts and ops.
 *
 * Gated behind NEXUS_ENABLE_FBA_STATUS_POLL_CRON. Default-ON because
 * a SHIPPED→IN_TRANSIT→RECEIVING→CLOSED progression that's stuck on
 * the wrong status in the local DB silently misleads operators.
 * Set to '0' to opt out (e.g. dev/test envs without SP-API creds).
 *
 * Step 4 Send to FBA (2026-10-07): a shipment of a Send-to-FBA plan (`planRowId`) rolls its plan up in the same
 * transaction — every shipment at Amazon (RECEIVING or terminal) → AT_AMAZON, every one terminal → CLOSED if any is
 * CLOSED, else CANCELLED (visual pass B3a: Amazon cancelled the whole plan; only from the states Amazon moves,
 * SHIPPED / AT_AMAZON) — and publishes `fba.plan_changed`, so the Matrix drawer follows Amazon.
 *
 * Visual pass B3b: a plan shipment Nexus did not mark shipped that Amazon shows SHIPPED or later gets
 * `amazonShippedSeenAt` (once) — a flag the plan read turns into "Amazon shows it shipped — mark shipped", and one bell
 * notice per send to its person (easy send pick 1). It never marks the shipment shipped and never moves stock (Owner
 * decision, plan §6.1). After the status pass the receiving
 * sync reads what Amazon received (`syncFbaReceiving`, at most 40 shipments a tick).
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import {
  isFbaInboundConfigured,
  getInboundShipmentsBatch,
  mapAmazonShipmentStatusToLocal,
  isFbaShipmentTerminal,
  FBA_SHIPMENT_TERMINAL,
  type AmazonShipmentStatus,
  type LocalFbaShipmentStatus,
} from '../services/fba-inbound.service.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { tellUnknownWord } from '../services/channel-word.js'
import { publishEvent } from '../lib/events/publish.js'
import { FBA_EVENT_MAX_PRODUCTS } from '@nexus/shared/fba-send'
import { isAmazonShippedOrLater } from '@nexus/shared/fba-receiving'
import { syncFbaReceiving, type FbaReceivingSyncResult } from './fba-receiving-sync.js'
import { FBA_SHIPPED_REMINDER, readSendAddress, writeSendNotice } from '../services/fba-inbound/plan-notify.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
let lastUpdatedCount = 0

/** Run once. Exported so an admin endpoint or a test can trigger it. */
export async function runFbaStatusPoll(): Promise<{
  scanned: number
  updated: number
  unchanged: number
  skipped: number
  errors: number
  /** What the receiving sync did after the status pass (B3b). */
  receiving?: FbaReceivingSyncResult
}> {
  if (!(await isFbaInboundConfigured())) {
    // The receiving sync checks for itself (the fake Amazon on the private stack answers without credentials).
    return { scanned: 0, updated: 0, unchanged: 0, skipped: 0, errors: 0, receiving: await receivingAfterPoll() }
  }

  // Local rows we still care about. CLOSED / CANCELLED / DELETED / ERROR are terminal; everything
  // else can move forward in Amazon's state machine and is worth
  // re-reading.
  const candidates = await prisma.fBAShipment.findMany({
    where: { status: { notIn: [...FBA_SHIPMENT_TERMINAL] } },
    select: { id: true, shipmentId: true, status: true, planRowId: true, shippedAt: true, amazonShippedSeenAt: true },
  })

  if (candidates.length === 0) {
    lastRunAt = new Date()
    lastUpdatedCount = 0
    return { scanned: 0, updated: 0, unchanged: 0, skipped: 0, errors: 0, receiving: await receivingAfterPoll() }
  }

  // Amazon caps ShipmentIdList at 50 IDs per request. Chunk.
  const CHUNK = 50
  let updated = 0
  let unchanged = 0
  let skipped = 0
  let errors = 0

  for (let i = 0; i < candidates.length; i += CHUNK) {
    const batch = candidates.slice(i, i + CHUNK)
    const ids = batch.map((c) => c.shipmentId)
    let amazonRows: { ShipmentId: string; ShipmentStatus: AmazonShipmentStatus }[] = []
    try {
      const result = await getInboundShipmentsBatch({ shipmentIdList: ids })
      amazonRows = result.shipments
    } catch (err) {
      errors++
      logger.warn('fba-status-poll: getShipments batch failed', {
        batchSize: batch.length,
        error: err instanceof Error ? err.message : String(err),
      })
      continue
    }

    const byAmazonId = new Map(amazonRows.map((r) => [r.ShipmentId, r]))

    for (const local of batch) {
      const amazon = byAmazonId.get(local.shipmentId)
      if (!amazon) {
        // Amazon doesn't recognize this shipmentId — could be a stale
        // local row or a shipment that was DELETED on their side.
        // Don't auto-close (operator may want to know). Just skip.
        skipped++
        continue
      }
      const mapped = mapAmazonShipmentStatusToLocal(amazon.ShipmentStatus)
      const seen = { amazonStatus: String(amazon.ShipmentStatus ?? ''), amazonStatusAt: new Date() }
      if (!mapped && seen.amazonStatus) await tellUnknownWord({ channel: 'Amazon', about: 'the state of an FBA shipment', word: seen.amazonStatus, example: local.shipmentId })
      if (local.planRowId && !local.shippedAt && !local.amazonShippedSeenAt && isAmazonShippedOrLater(seen.amazonStatus)) {
        await flagAmazonShipped({ ...local, planRowId: local.planRowId }, seen.amazonStatus, seen.amazonStatusAt)
      }
      if (!mapped || mapped === local.status) {
        try {
          await prisma.fBAShipment.update({ where: { id: local.id }, data: seen })
        } catch (err) {
          errors++
          logger.warn('fba-status-poll: amazonStatus write failed', {
            shipmentId: local.shipmentId,
            error: err instanceof Error ? err.message : String(err),
          })
        }
        unchanged++
        continue
      }
      try {
        if (local.planRowId) await updateAndRollUp(local.id, local.planRowId, mapped, seen)
        else await prisma.fBAShipment.update({ where: { id: local.id }, data: { status: mapped, ...seen } })
        updated++
        logger.info('fba-status-poll: status changed', {
          shipmentId: local.shipmentId,
          from: local.status,
          to: mapped,
          amazonStatus: amazon.ShipmentStatus,
        })
      } catch (err) {
        errors++
        logger.warn('fba-status-poll: update failed', {
          shipmentId: local.shipmentId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  lastRunAt = new Date()
  lastUpdatedCount = updated
  if (updated > 0 || errors > 0) {
    logger.info('fba-status-poll: completed', {
      scanned: candidates.length, updated, unchanged, skipped, errors,
    })
  }
  return { scanned: candidates.length, updated, unchanged, skipped, errors, receiving: await receivingAfterPoll() }
}

/**
 * "Amazon shows it shipped, Nexus did not mark it": record when the poll first saw it. Compare-and-set (only while not
 * marked shipped and not flagged yet), so a person's "Shipped" in between wins. A flag only: no stock, no shippedAt.
 * The first flagged shipment of a send reminds its person in the same transaction, so a send is reminded once.
 */
async function flagAmazonShipped(shipment: { id: string; shipmentId: string; planRowId: string }, amazonStatus: string, at: Date): Promise<void> {
  try {
    const to = await readSendAddress(shipment.planRowId)
    const flagged = await prisma.$transaction(async (tx) => {
      const { count } = await tx.fBAShipment.updateMany({ where: { id: shipment.id, shippedAt: null, amazonShippedSeenAt: null }, data: { amazonShippedSeenAt: at } })
      if (!count) return false
      const others = await tx.fBAShipment.count({ where: { planRowId: shipment.planRowId, id: { not: shipment.id }, shippedAt: null, amazonShippedSeenAt: { not: null } } })
      if (to && !others) await writeSendNotice(tx, to, FBA_SHIPPED_REMINDER)
      return true
    })
    if (flagged) logger.info('fba-status-poll: Amazon shows a shipment shipped that Nexus did not mark', { shipmentId: shipment.shipmentId, amazonStatus })
  } catch (err) {
    logger.warn('fba-status-poll: amazonShippedSeenAt write failed', { shipmentId: shipment.shipmentId, error: err instanceof Error ? err.message : String(err) })
  }
}

/** The receiving sync after the status pass; its failure never fails the poll. */
async function receivingAfterPoll(): Promise<FbaReceivingSyncResult | undefined> {
  try {
    return await syncFbaReceiving()
  } catch (err) {
    logger.warn('fba-status-poll: receiving sync failed', { error: err instanceof Error ? err.message : String(err) })
    return undefined
  }
}

/** Words stored on a plan that Amazon cancelled (every shipment cancelled / deleted / in error, none closed). */
export const FBA_PLAN_CANCELLED_BY_AMAZON = 'Amazon cancelled every shipment of this plan'

/**
 * A Send-to-FBA plan's status from its shipments' statuses. Only the states Amazon moves change: SHIPPED → AT_AMAZON
 * when every shipment is at Amazon (RECEIVING or terminal); → CLOSED when every one is terminal and at least one is
 * CLOSED; → CANCELLED when every one is terminal and none is CLOSED (Amazon cancelled / deleted / errored them all —
 * no longer shown as closed). A plan a person still acts on (READY_TO_SHIP: a shipment Amazon shows shipped that
 * Nexus did not mark) keeps its status. Pure.
 */
export function planStatusFromShipments(planStatus: string, shipmentStatuses: readonly string[]): string {
  if (planStatus !== 'SHIPPED' && planStatus !== 'AT_AMAZON') return planStatus
  if (!shipmentStatuses.length) return planStatus
  if (shipmentStatuses.every(isFbaShipmentTerminal)) return shipmentStatuses.includes('CLOSED') ? 'CLOSED' : 'CANCELLED'
  if (shipmentStatuses.every(s => s === 'RECEIVING' || isFbaShipmentTerminal(s))) return 'AT_AMAZON'
  return planStatus
}

/** One transaction: the shipment's new status, its plan rolled up, and `fba.plan_changed` for the drawer. */
async function updateAndRollUp(
  shipmentRowId: string,
  planRowId: string,
  status: LocalFbaShipmentStatus,
  seen: { amazonStatus: string; amazonStatusAt: Date },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.fBAShipment.update({ where: { id: shipmentRowId }, data: { status, ...seen } })
    const plan = await tx.fbaInboundPlanV2.findFirst({ where: { id: planRowId }, select: { id: true, status: true, currentStep: true, source: true } })
    if (!plan?.source) return
    const statuses = (await tx.fBAShipment.findMany({ where: { planRowId }, select: { status: true } })).map((s) => s.status)
    const next = planStatusFromShipments(plan.status, statuses)
    if (next !== plan.status) {
      const now = new Date()
      const cancelled = next === 'CANCELLED' ? { cancelledAt: now, lastError: FBA_PLAN_CANCELLED_BY_AMAZON, lastErrorAt: now } : {}
      const moved = await tx.fbaInboundPlanV2.updateMany({ where: { id: plan.id, status: plan.status }, data: { status: next, nextCheckAt: null, ...cancelled } })
      if (moved.count) logger.info('fba-status-poll: plan rolled up', { planRowId, from: plan.status, to: next })
    }
    const productIds = (await tx.fbaInboundPlanLine.findMany({ where: { planRowId }, select: { productId: true }, orderBy: { createdAt: 'asc' } }))
      .map((l) => l.productId).slice(0, FBA_EVENT_MAX_PRODUCTS)
    await publishEvent(tx as never, 'fba.plan_changed', { planId: plan.id, status: next, step: plan.currentStep || null, productIds })
  })
}

export function startFbaStatusPollCron(): void {
  if (scheduledTask) {
    logger.warn('fba-status-poll cron already started — skipping')
    return
  }
  const schedule = process.env.NEXUS_FBA_STATUS_POLL_SCHEDULE ?? '*/15 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('fba-status-poll cron: invalid schedule expression', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    if (!(await isFbaInboundConfigured())) {
      // Skip silently — manual run via runFbaStatusPoll() also no-ops.
      // Don't record a CronRun row for a configuration-skipped tick.
      return
    }
    await recordCronRun('fba-status-poll', async () => {
      const r = await runFbaStatusPoll()
      const rc = r.receiving
      return `scanned=${r.scanned} updated=${r.updated} unchanged=${r.unchanged} skipped=${r.skipped} errors=${r.errors}`
        + (rc ? ` received: read=${rc.scanned} changed=${rc.changed} unknownSkus=${rc.unknownSkus} errors=${rc.errors}` : '')
    }).catch((err) => {
      logger.error('fba-status-poll cron: failure', {
        error: err instanceof Error ? err.message : String(err),
      })
    })
  })
  logger.info('fba-status-poll cron: scheduled', { schedule })
}

export function stopFbaStatusPollCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getFbaStatusPollStatus(): {
  scheduled: boolean
  lastRunAt: Date | null
  lastUpdatedCount: number
} {
  return {
    scheduled: scheduledTask !== null,
    lastRunAt,
    lastUpdatedCount,
  }
}
