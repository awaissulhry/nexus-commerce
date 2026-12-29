/**
 * Messages, every 2 minutes, per business: writes down what became of the automatic messages, plans the ones of new orders,
 * and makes the DRAFTS that are due (services/messages/automation). Nothing here sends: a person presses Send. Starts only
 * with NEXUS_ENABLE_MESSAGE_AUTOMATION=1, and then does something only in a business whose page is on and not paused.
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
      return `on=${plan.on} looked=${plan.looked} planned=${plan.planned} no=${plan.no + run.no} drafts=${run.drafts} later=${run.later} sent=${settled.sent} refused=${settled.refused} late=${settled.late} answered=${settled.answered}`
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
