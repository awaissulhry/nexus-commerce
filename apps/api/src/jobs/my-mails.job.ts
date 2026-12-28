/**
 * The mails that a person chose for themselves (Settings › Alerts › By mail to me): every 10 minutes, per business, at most one mail an
 * hour for one thing (services/settings/my-mails.service.ts). Needs no switch of its own: nobody gets a mail who did not choose it on the
 * page, and none goes while mails may not leave the server (NEXUS_ENABLE_OUTBOUND_EMAILS).
 */
import cron from '../lib/cron/clustered.js'
import { sendMyMails } from '../services/settings/my-mails.service.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'

let task: ReturnType<typeof cron.schedule> | null = null

export async function runMyMails(): Promise<void> {
  try {
    await recordCronRun('my-mails', async () => { const { sent, failed } = await sendMyMails(); return `sent=${sent} failed=${failed}` })
  } catch (error) { logger.error('my-mails: failed', { error: error instanceof Error ? error.message : String(error) }) }
}

export function startMyMailsCron(): void {
  if (task) return
  task = cron.schedule('3,13,23,33,43,53 * * * *', async () => { await runMyMails() })
  logger.info('my-mails cron: scheduled')
}
