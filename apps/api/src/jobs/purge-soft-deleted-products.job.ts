/**
 * The nightly delete-for-good of products that lie in the recycle bin — OFF unless a person switches it on.
 *
 * The rule (2026-12-24): a deleted thing stays until somebody presses "Delete for good". This job used to be on by default
 * and took every product 30 days after its delete, while the pages promised that it could be brought back at any time.
 *
 * Opt in: NEXUS_ENABLE_SOFT_DELETE_PURGE=1. Age: NEXUS_SOFT_DELETE_PURGE_DAYS (default 30). Schedule:
 * NEXUS_SOFT_DELETE_PURGE_SCHEDULE (default '15 3 * * *' UTC). Switched on, it deletes as the page does
 * (`services/products/purge-products.service.ts`): one history row each, and never a product that may still sell or a main
 * product whose sizes stay.
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { NO_DEPENDENTS, purgeProducts, type ProductPurgeResult } from '../services/products/purge-products.service.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
let lastSummary: PurgeSummary | null = null

interface PurgeSummary {
  candidates: number
  purged: number
  kept: number
  dependents: ProductPurgeResult['dependents']
}

const DEFAULT_PURGE_AFTER_DAYS = 30
/** Products per transaction. */
const BATCH = 200

/** Only an explicit `1` switches it on: unset, empty or anything else is off. */
export const softDeletePurgeOn = (): boolean => process.env.NEXUS_ENABLE_SOFT_DELETE_PURGE === '1'

export async function runPurgeSoftDeletedOnce(): Promise<PurgeSummary> {
  const summary: PurgeSummary = { candidates: 0, purged: 0, kept: 0, dependents: { ...NO_DEPENDENTS } }
  if (!softDeletePurgeOn()) return summary
  const days = Math.max(1, parseInt(process.env.NEXUS_SOFT_DELETE_PURGE_DAYS ?? String(DEFAULT_PURGE_AFTER_DAYS), 10) || DEFAULT_PURGE_AFTER_DAYS)
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  const candidates = await prisma.product.findMany({
    where: { deletedAt: { not: null, lt: cutoff } },
    select: { id: true, parentId: true },
  })
  summary.candidates = candidates.length
  // A family stays together in one batch: a main product without its sizes would be kept.
  const families = new Map<string, string[]>()
  for (const c of candidates) families.set(c.parentId ?? c.id, [...(families.get(c.parentId ?? c.id) ?? []), c.id])
  let batch: string[] = []
  const flush = async () => {
    if (batch.length === 0) return
    const ids = batch
    batch = []
    try {
      const done = await purgeProducts(ids, { actor: null, source: 'purge-soft-deleted-products' })
      summary.purged += done.purged
      summary.kept += done.kept.length
      for (const key of Object.keys(summary.dependents) as Array<keyof PurgeSummary['dependents']>) summary.dependents[key] += done.dependents[key]
    } catch (err) {
      logger.error('purge-soft-deleted cron: failure', { error: err instanceof Error ? err.message : String(err), candidates: ids.length, cutoffDays: days })
    }
  }
  for (const family of families.values()) {
    if (batch.length + family.length > BATCH) await flush()
    batch.push(...family)
  }
  await flush()
  if (summary.candidates > 0) logger.info('purge-soft-deleted cron: cycle complete', { ...summary, cutoffDays: days })

  lastRunAt = new Date()
  lastSummary = summary
  return summary
}

export function startPurgeSoftDeletedCron(): void {
  if (scheduledTask) {
    logger.warn('purge-soft-deleted cron already started — skipping')
    return
  }
  const schedule =
    process.env.NEXUS_SOFT_DELETE_PURGE_SCHEDULE ?? '15 3 * * *'
  if (!cron.validate(schedule)) {
    logger.error('purge-soft-deleted cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    if (!softDeletePurgeOn()) return // runPurgeSoftDeletedOnce asks the same
    await recordCronRun('purge-soft-deleted-products', async () => {
      const r = await runPurgeSoftDeletedOnce()
      return `candidates=${r.candidates} purged=${r.purged} kept=${r.kept} images=${r.dependents.productImages} listings=${r.dependents.listings}`
    }).catch((err) => {
      logger.error('purge-soft-deleted cron: top-level failure', {
        error: err instanceof Error ? err.message : String(err),
      })
    })
  })
  logger.info('purge-soft-deleted cron: scheduled', { schedule })
}

export function stopPurgeSoftDeletedCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getPurgeSoftDeletedStatus() {
  return {
    scheduled: scheduledTask !== null,
    lastRunAt,
    lastSummary,
  }
}
