/**
 * Publish on a day — the clock. Each minute, in each business, one look for the plans whose hour came
 * (services/publish-plan/run.service.ts): it sends what is as it was planned, once, and asks a person about everything else.
 *
 * - Clustered (hard rule 7): one tick per business per minute, on one replica. That is only thrift: two looks at once are safe, the
 *   row itself says who has the plan.
 * - A server that was off sends nothing late: more than two hours after its hour a plan is asked about.
 *
 * Kill switch: NEXUS_ENABLE_PLANNED_PUBLISH=0. Without the line it is on, because only a person's own plan goes out. Switched off, the
 * clock goes on and sends nothing: a plan whose hour comes is put to a person with that reason, and a publish that was handed over but
 * did not go yet stops. Set it for the API, the worker and the scheduler alike.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { runPlannedPublishTick } from '../services/publish-plan/run.service.js'
import { plannedPublishOn } from '../services/publish-plan/when.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export function startPlannedPublishCron(): void {
  if (scheduledTask) {
    logger.warn('planned-publish cron already started')
    return
  }
  scheduledTask = cron.schedule('* * * * *', async () => {
    await recordCronRun('planned-publish', async () => {
      const r = await runPlannedPublishTick()
      return `due=${r.due} sent=${r.sent} asked=${r.asked} again=${r.again} followed=${r.followed}`
    })
  })
  logger.info('planned-publish cron: scheduled', { sends: plannedPublishOn() })
}

export function stopPlannedPublishCron(): void {
  void scheduledTask?.stop()
  scheduledTask = null
}
