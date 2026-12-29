/**
 * What Amazon itself writes about our pieces, once a night: only a read (services/fba-ledger/ingest.service.ts). It never writes a
 * stock number and never writes to Amazon. Per business (lib/cron/clustered.ts: one replica per tick, each business in its own
 * context). Recorded as CronRun 'amazon-ledger-read'.
 *
 * Off unless one of its two switches is 1 (names.ts): NEXUS_ENABLE_AMAZON_LEDGER_READ ("FBA vs Nexus") or
 * NEXUS_ENABLE_AMAZON_PANEU_READ ("Per centre", "Unfulfillable" and, with one list per market more, "Aged").
 * Another time: NEXUS_AMAZON_LEDGER_READ_SCHEDULE.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun, type CronHandlerResult } from '../utils/cron-observability.js'
import { ledgerReadSummary, readAmazonLedger } from '../services/fba-ledger/ingest.service.js'
import { AMAZON_LEDGER_FLAG, AMAZON_LEDGER_JOB, AMAZON_PANEU_FLAG, ledgerReadOn, panEuReadOn } from '../services/fba-ledger/names.js'

export const AMAZON_LEDGER_READ_SCHEDULE_DEFAULT = '40 5 * * *'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export const amazonLedgerReadEnabled = (env: NodeJS.ProcessEnv = process.env) => ledgerReadOn(env) || panEuReadOn(env)

/** The read itself, in the business in context; off = nothing is asked. */
export async function amazonLedgerRead(now: Date = new Date()): Promise<Exclude<CronHandlerResult, void | undefined>> {
  if (!amazonLedgerReadEnabled()) return { summary: `off (${AMAZON_LEDGER_FLAG} and ${AMAZON_PANEU_FLAG} are not 1)`, cronStatus: 'NOT_CONFIGURED' }
  const result = await readAmazonLedger(now, { aged: panEuReadOn() })
  if (!result.accounts) return { summary: 'no Amazon account of its own', cronStatus: 'NOT_CONFIGURED' }
  if (result.problems.length && !result.ledgerRows && !result.agedRows) throw new Error(result.problems[0])
  return { summary: ledgerReadSummary(result), cronStatus: result.problems.length ? 'PARTIAL' : 'SUCCESS' }
}

/** One tick. Does nothing, and leaves no row, while both switches are off. */
export async function runAmazonLedgerReadOnce(now: Date = new Date()): Promise<void> {
  if (!amazonLedgerReadEnabled()) return
  await recordCronRun(AMAZON_LEDGER_JOB, () => amazonLedgerRead(now)).catch((err) => {
    logger.error('amazon-ledger-read cron: failure', { error: err instanceof Error ? err.message : String(err) })
  })
}

export function startAmazonLedgerReadCron(): boolean {
  if (!amazonLedgerReadEnabled()) {
    logger.info(`amazon-ledger-read cron: off (${AMAZON_LEDGER_FLAG} and ${AMAZON_PANEU_FLAG} are not 1)`)
    return false
  }
  if (scheduledTask) return true
  const schedule = process.env.NEXUS_AMAZON_LEDGER_READ_SCHEDULE ?? AMAZON_LEDGER_READ_SCHEDULE_DEFAULT
  if (!cron.validate(schedule)) {
    logger.error('amazon-ledger-read cron: invalid schedule', { schedule })
    return false
  }
  scheduledTask = cron.schedule(schedule, async () => { await runAmazonLedgerReadOnce() })
  logger.info('amazon-ledger-read cron: scheduled', { schedule })
  return true
}
