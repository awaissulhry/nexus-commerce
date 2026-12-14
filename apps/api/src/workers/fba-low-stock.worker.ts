/**
 * FBA v3 FB-5 — the on-low-stock FBA run: one job per SKU per Rome day (queued by services/supply/supply-listener.service.ts).
 * Thin: the gates are checked again (they may have changed since the event), then `runLowStock` proposes for that SKU
 * alone (PROPOSE only; never books, confirms or calls Amazon). The job carries its business (`WorkspaceWorker`).
 */
import { type Job } from 'bullmq'
import { WorkspaceWorker as Worker } from '../lib/workspace-jobs.js'
import { redis } from '../lib/queue.js'
import { logger } from '../utils/logger.js'
import { FBA_LOW_STOCK_QUEUE, lowStockRunEnabled, type FbaLowStockJobData } from '../services/supply/supply-listener.service.js'

let worker: Worker<FbaLowStockJobData> | null = null

export async function processFbaLowStockJob(data: FbaLowStockJobData): Promise<string> {
  if (process.env.NEXUS_DISABLE_SUPPLY_STATUS === '1' || !lowStockRunEnabled()) return 'switched off'
  const { runLowStock } = await import('../services/fba-automation/run.service.js')
  const outcomes = await runLowStock({ productId: data.productId, sku: data.sku, day: data.day, level: data.level, cause: data.cause, eventId: data.eventId ?? null })
  return outcomes.map((o) => `${o.ruleId}=${o.status}`).join(' ') || 'no rule at Propose'
}

export function initializeFbaLowStockWorker(): Worker<FbaLowStockJobData> {
  if (worker) return worker
  worker = new Worker<FbaLowStockJobData>(FBA_LOW_STOCK_QUEUE, async (job: Job<FbaLowStockJobData>) => processFbaLowStockJob(job.data), {
    connection: redis.connection,
    concurrency: 1,
  })
  worker.on('failed', (job, error) => logger.warn('[fba-low-stock] run failed; the nightly run is the backstop',
    { bullJobId: job?.id, productId: job?.data?.productId, error: error instanceof Error ? error.message : String(error) }))
  return worker
}
