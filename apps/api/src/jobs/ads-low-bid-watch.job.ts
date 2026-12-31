/**
 * The low-bid watch (services/advertising/ads-low-bid-watch.service.ts), every 15 minutes. First what is paused at a month
 * limit is looked at (limit-pause.service.ts: did it arrive, is it over, is it back). Then every give-back somebody
 * ordered and Amazon has not taken yet is asked again (always). Then every campaign whose bids a stop lowered is looked at —
 * is every bid low, is its owner still there — and what is wrong is told, or put right when the watch may act.
 *
 * At :07, :22, :37 and :52, between the ticks the hourly plans, the rules and the syncs share, so the owner of a stop has
 * had its turn first. While a run of the hourly plans still holds its lock the watch stands down: the same campaigns are
 * being written. Cluster-safe through lib/cron/clustered.ts; with business profiles on it runs once per business.
 * NEXUS_ADS_LOW_BID_WATCH: tell (default), act, off. NEXUS_ADS_LOW_BID_WATCH_SCHEDULE moves it, as the other ads crons.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'

export const LOW_BID_WATCH_JOB = 'ads-low-bid-watch'
export const LOW_BID_WATCH_SCHEDULE = '7,22,37,52 * * * *'

/** One run in the business the caller is in, in one line. */
export async function runLowBidWatchOnce(): Promise<string> {
  // Loaded at the tick, not when the scheduler boots (runtime/module-load-order.vitest.test.ts).
  const { finishGiveBacks, lowBidWatchLine, runLowBidWatch } = await import('../services/advertising/ads-low-bid-watch.service.js')
  const { currentWorkspaceId, engineLockHeld } = await import('../services/advertising/ads-engine-lock.js')
  const [plans, guard] = [await engineLockHeld(currentWorkspaceId(), 'rank-defend'), await engineLockHeld(currentWorkspaceId(), 'budget-enforce')]
  // Marks of a stop on campaigns that no stop can lower: Nexus only, so whatever the watch itself may do.
  const { clearFalseStops, falseStopsLine } = await import('../services/advertising/stop-truth.js')
  const wrong = await clearFalseStops().then(falseStopsLine, (e: unknown) => { logger.warn('[ads-low-bid-watch] wrong marks of a stop could not be looked at — the next run looks again', { error: e instanceof Error ? e.message : String(e) }); return '' })
  // What is paused at a month limit, between the runs of the budget guard. While one runs, it looks itself.
  const { limitPauseLine, lookAtLimitPauses } = await import('../services/advertising/limit-pause.service.js')
  const paused = 'held' in guard && guard.held ? '' : await lookAtLimitPauses().then(limitPauseLine, (e: unknown) => { logger.warn('[ads-low-bid-watch] what is paused at a month limit could not be looked at — the next run looks again', { error: e instanceof Error ? e.message : String(e) }); return '' })
  if ('held' in plans && plans.held) return ['skipped: a run of the hourly bid plans is in progress', wrong, paused].filter(Boolean).join('; ')
  const finished = await finishGiveBacks()
  // The percents of the places after a stop began or ended (stop-places.ts): what was refused, or was stopped before this version.
  const { finishPlaces, placesLine } = await import('../services/advertising/stop-places.js')
  const places = await finishPlaces().then(placesLine, (e: unknown) => { logger.warn('[ads-low-bid-watch] the percents of the places could not be looked at — the next run looks again', { error: e instanceof Error ? e.message : String(e) }); return '' })
  return [lowBidWatchLine(await runLowBidWatch(), finished), wrong, paused, places].filter(Boolean).join('; ')
}

let task: ReturnType<typeof cron.schedule> | null = null
export function startLowBidWatchCron(): void {
  if (task) return
  const schedule = process.env.NEXUS_ADS_LOW_BID_WATCH_SCHEDULE ?? LOW_BID_WATCH_SCHEDULE
  if (!cron.validate(schedule)) { logger.error('[ads-low-bid-watch] invalid schedule', { schedule }); return }
  task = cron.schedule(schedule, async () => {
    try { await recordCronRun(LOW_BID_WATCH_JOB, runLowBidWatchOnce) }
    catch (error) { logger.error('[ads-low-bid-watch] run failed — the next one looks again', { error: error instanceof Error ? error.message : String(error) }) }
  }, { lockTtlMs: 10 * 60_000 })
  logger.info(`[ads-low-bid-watch] cron scheduled (${schedule})`)
}
