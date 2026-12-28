/**
 * A stop of the whole campaign is over (the budget has room again, the products sell again), but the campaign's hourly plan wants its
 * bids low at this hour. Given back now, they would run at the full bid until the hourly job's next run, and that run would count as
 * one more low time of the day. So who holds the stop keeps it, and gives the bids back at its first run after the low hour.
 *
 * Only while the hourly job really runs the campaign: it is on, looked at its schedule within the last hour, and nobody else holds the
 * levers. A plan that lowers nothing keeps nothing low either.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { readLeverHolds } from './brain/engine-skips.js'

const HOURLY_JOB_LIVES_MS = 60 * 60_000

/** Of these campaigns: those that stay low for now. What cannot be read keeps nothing low. */
export async function planWantsLow(campaignIds: readonly string[]): Promise<Set<string>> {
  if (!campaignIds.length) return new Set()
  try {
    const { rankEngineNow } = await import('./rank-schedule-group.service.js')
    if (!(await rankEngineNow()).on) return new Set()
    const { RANK_BRAIN_LEVERS, dbNow } = await import('../../jobs/ad-rank-defend.job.js')
    const { loadPlanHours } = await import('./bid-brain/plans.js')
    const { isMinBidSpec } = await import('./bid-brain/plan-hour.js')
    const now = await dbNow(), levers = await readLeverHolds(campaignIds, { actor: 'automation:rank-defend' }, 'plan wants low')
    const free = campaignIds.filter((id) => !RANK_BRAIN_LEVERS.some((lever) => levers.skip(id, lever)))
    const low = [...await loadPlanHours(free, now)].filter(([, h]) => h.spec && isMinBidSpec(h.spec))
    const alive = low.length ? await prisma.adSchedule.findMany({ where: { id: { in: low.map(([, h]) => h.scheduleId) }, lastEvaluatedAt: { gte: new Date(now.getTime() - HOURLY_JOB_LIVES_MS) } }, select: { campaignId: true } }) : []
    return new Set(alive.map((s) => s.campaignId))
  } catch (e) {
    logger.warn('[plan-wants-low] could not read which hourly plans are in a low hour — given back now', { error: (e as Error).message })
    return new Set()
  }
}
