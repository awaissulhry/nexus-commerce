/**
 * Messages, every 2 minutes, per business: writes down what became of the automatic messages, plans the ones of new orders,
 * and makes the ones that are due (services/messages/automation): drafts that a person sends, or, where an owner said yes to
 * "Sends by itself", messages that leave 10 seconds later. It does something only in a business whose page Messages › Automatic is
 * on (born Off) and not paused. NEXUS_ENABLE_MESSAGE_AUTOMATION=0 stops it.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { planAutomatic } from '../services/messages/automation/planner.js'
import { runDue } from '../services/messages/automation/runner.js'
import { settleRuns } from '../services/messages/automation/run-store.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesAutomation(): Promise<void> {
  try {
    await recordCronRun('messages-automation', async () => {
      // First what happened, also while it is off or paused: a wait must never outlive its question.
      const settled = await settleRuns()
      const plan = await planAutomatic()
      const run = await runDue()
      return `on=${plan.on} looked=${plan.looked} planned=${plan.planned} no=${plan.no + run.no} drafts=${run.drafts} by_itself=${run.alone} later=${run.later} sent=${settled.sent} refused=${settled.refused} late=${settled.late} answered=${settled.answered}`
    })
  } catch (error) {
    // The kind only: a database error can carry the words of a message.
    logger.error('messages-automation: failed', { kind: error instanceof Error ? error.name : typeof error, code: (error as { code?: string }).code ?? null })
  }
}

export function startMessagesAutomationCron(): void {
  if (task) return
  task = cron.schedule('*/2 * * * *', async () => { await runMessagesAutomation() })
  logger.info('messages-automation cron: scheduled')
}
