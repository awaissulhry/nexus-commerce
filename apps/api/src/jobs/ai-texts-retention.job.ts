/**
 * Products › AI texts, nightly at 03:35 UTC, per business: deletes the drafts that were asked for 30 days ago. What a person took
 * over stays in the product; only the draft goes, and with it its Undo.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { deleteOldDrafts } from '../services/products-tabs/texts-runs.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runAiTextsRetention(): Promise<void> {
  try { await recordCronRun('ai-texts-retention', async () => `deleted=${await deleteOldDrafts()}`) } catch (error) { logger.error('ai-texts-retention: failed', { error: error instanceof Error ? error.message : String(error) }) }
}

export function startAiTextsRetentionCron(): void {
  if (task) return
  task = cron.schedule('35 3 * * *', async () => { await runAiTextsRetention() })
  logger.info('ai-texts-retention cron: scheduled')
}
