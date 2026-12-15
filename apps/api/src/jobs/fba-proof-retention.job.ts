/**
 * FBA v3 FB-14 — the proof store's retention (board design/fba-v3/F57: "The proof is kept 18 months"). Once a day, per
 * business (lib/cron/clustered.ts: one replica per tick, each business in its own context — hard rule 7): every
 * FbaProofFile past keepUntil that no claim holds (heldBy, FB-19) loses its stored file; the row stays as the record
 * (purgedAt). services/fba-automation/proof-files.service.ts `purgeExpiredProof` marks each row before it deletes the
 * file, so a second run (another replica, a retry) finds nothing left to do. Recorded as CronRun 'fba-proof-retention'.
 *
 * Off unless NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON=1 (default OFF). Override the schedule with
 * NEXUS_FBA_PROOF_RETENTION_SCHEDULE. Never an Amazon call or a stock change.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { purgeExpiredProof } from '../services/fba-automation/proof-files.service.js'

export const FBA_PROOF_RETENTION_SCHEDULE_DEFAULT = '40 3 * * *'
export const FBA_PROOF_RETENTION_CRON_FLAG = 'NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON'
/** Rows one tick handles at most; the rest wait for the next day. */
const BATCH = 500

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/** The env switch: only "1" turns the cron on. */
export const fbaProofRetentionCronEnabled = (env: NodeJS.ProcessEnv = process.env) => env[FBA_PROOF_RETENTION_CRON_FLAG] === '1'

/** One tick in the business in context. Does nothing while the switch is off. */
export async function runFbaProofRetentionOnce(now: Date = new Date()): Promise<{ scanned: number; purged: number; failed: number } | null> {
  if (!fbaProofRetentionCronEnabled()) return null
  try {
    let answer: { scanned: number; purged: number; failed: number } | null = null
    await recordCronRun('fba-proof-retention', async () => {
      answer = await purgeExpiredProof({ now, limit: BATCH })
      return `scanned=${answer.scanned} purged=${answer.purged} failed=${answer.failed}`
    })
    return answer
  } catch (err) {
    logger.error('fba-proof-retention cron: failure', { error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

export function startFbaProofRetentionCron(): boolean {
  if (!fbaProofRetentionCronEnabled()) {
    logger.info(`fba-proof-retention cron: off (${FBA_PROOF_RETENTION_CRON_FLAG} is not 1)`)
    return false
  }
  if (scheduledTask) {
    logger.warn('fba-proof-retention cron already started — skipping')
    return true
  }
  const schedule = process.env.NEXUS_FBA_PROOF_RETENTION_SCHEDULE ?? FBA_PROOF_RETENTION_SCHEDULE_DEFAULT
  if (!cron.validate(schedule)) {
    logger.error('fba-proof-retention cron: invalid schedule', { schedule })
    return false
  }
  scheduledTask = cron.schedule(schedule, async () => { await runFbaProofRetentionOnce() })
  logger.info('fba-proof-retention cron: scheduled', { schedule })
  return true
}
