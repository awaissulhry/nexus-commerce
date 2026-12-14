/**
 * When the tracking pushback job runs (Outbound v2 visual pass, Tracking channel cards: "next run in 1 min"). One place
 * for the schedule, read by the cron (`tracking-pushback.job.ts`) and by the Tracking read, so the screen's next run is
 * the job's own. The scheduler and the API run with the same environment.
 */
import parser from 'cron-parser'

export const TRACKING_PUSHBACK_DEFAULT_SCHEDULE = '*/2 * * * *'

/** The job's cron schedule, or null when the cron is switched off on this server. */
export function trackingPushbackSchedule(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NEXUS_ENABLE_TRACKING_PUSHBACK_CRON === '0') return null
  return env.NEXUS_TRACKING_PUSHBACK_SCHEDULE ?? TRACKING_PUSHBACK_DEFAULT_SCHEDULE
}

/** The job's next run after `now`; null when the cron is off or its schedule does not parse. */
export function trackingPushbackNextRunAt(now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): Date | null {
  const schedule = trackingPushbackSchedule(env)
  if (!schedule) return null
  try {
    return parser.parseExpression(schedule, { currentDate: now }).next().toDate()
  } catch {
    return null
  }
}
