/**
 * Every night at 04:20 (server): 30 more of Amazon's older days are read again, until 180 are done, once per account
 * (services/amazon-money-again.service.ts). After the daily read of 02:00, so that the two do not ask Amazon at the same time.
 *
 * On where the daily read is on (NEXUS_ENABLE_AMAZON_FINANCIAL_CRON=1); NEXUS_ENABLE_AMAZON_MONEY_AGAIN=0 stops this one alone.
 * A night after the last one costs one look into the database.
 */
import cron from '../lib/cron/clustered.js'
import { readOldAmazonMoney } from '../services/amazon-money-again.service.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'

export const AMAZON_MONEY_AGAIN_JOB = 'amazon-money-again'
let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export const amazonMoneyAgainOn = () => process.env.NEXUS_ENABLE_AMAZON_FINANCIAL_CRON === '1' && process.env.NEXUS_ENABLE_AMAZON_MONEY_AGAIN !== '0'

export async function runAmazonMoneyAgain(): Promise<void> {
  if (!amazonMoneyAgainOn()) return
  try {
    await recordCronRun(AMAZON_MONEY_AGAIN_JOB, async () => {
      const n = await readOldAmazonMoney()
      return `state=${n.state} days=${n.days} added=${n.added} completed=${n.completed}`
    })
  } catch (err) {
    logger.error('amazon-money-again cron: failure', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function startAmazonMoneyAgainCron(): void {
  if (scheduledTask) return
  scheduledTask = cron.schedule('20 4 * * *', runAmazonMoneyAgain)
  logger.info('amazon-money-again cron: scheduled')
}
export function stopAmazonMoneyAgainCron(): void {
  scheduledTask?.stop()
  scheduledTask = null
}
