/**
 * Once a day: the A+ documents and Brand Stories of every Amazon market, as Amazon has them (services/aplus/aplus-read.service.ts,
 * the same read as "Read again" in Content › A+ content). Reads only, idempotent.
 *
 * Schedule: 04:00 UTC. Gated behind NEXUS_ENABLE_AMAZON_APLUS_CRON=1.
 */

import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { readAplusNow } from '../services/aplus/aplus-read.service.js'
import { recordCronRun } from '../utils/cron-observability.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

async function runAplusSync(): Promise<void> {
  const startedAt = Date.now()
  await recordCronRun('amazon-aplus-sync', async () => {
    const read = await readAplusNow()
    logger.info('amazon-aplus cron: tick complete', { durationMs: Date.now() - startedAt, documents: read.documents, failed: read.failed, markets: read.errors.length })
    return `documents=${read.documents} failed=${read.failed} errors=${read.errors.length}`
  }).catch((err) => {
    logger.error('amazon-aplus cron: failure', {
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    })
  })
}

export function startAmazonAplusCron(): void {
  if (scheduledTask) {
    logger.warn('amazon-aplus cron already started — skipping')
    return
  }
  if (process.env.NEXUS_ENABLE_AMAZON_APLUS_CRON !== '1') {
    logger.info('amazon-aplus cron: disabled (set NEXUS_ENABLE_AMAZON_APLUS_CRON=1 to enable)')
    return
  }
  // Daily at 04:00 UTC — 30 min after settlement, spreads API load.
  const schedule = process.env.NEXUS_AMAZON_APLUS_CRON_SCHEDULE ?? '0 4 * * *'
  if (!cron.validate(schedule)) {
    logger.error('amazon-aplus cron: invalid schedule expression', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runAplusSync()
  })
  logger.info('amazon-aplus cron: scheduled', { schedule })
}

export function stopAmazonAplusCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export { runAplusSync }
