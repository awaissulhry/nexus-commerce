/**
 * AR — Auto-reconcile failed Amazon *writes* (distinct from ads-reconcile's
 * metric/drift reconciliation, which is about READ accuracy).
 *
 * A bid/placement write can ultimately give up: the queued path dead-letters
 * after `maxRetries` (ads-sync.worker.ts) and the inline placement path drops
 * after the client's 429/5xx backoff. When that happens the LOCAL value is what
 * we intend, but Amazon stays stale — and nothing re-pushes it, because the rank
 * engine only writes on a *change* and local already equals the target. The only
 * recoveries were a manual /resync-bids or the next genuine bid change.
 *
 * This sweep closes that gap. Every entity whose LAST live write failed carries
 * `lastSyncStatus='FAILED'` (the A2/AR stamping). That stamp is self-superseding —
 * it always reflects the most recent write — so re-pushing the entity's CURRENT
 * local value (with `forceResync`) can never clobber a newer success. We skip
 * permanent/logic errors (400/404/…); those will never land, so re-pushing them
 * is pointless and would loop forever — we leave them FAILED for the operator.
 *
 * A bid a stop's memory stands behind is not this sweep's: a stop's low bid or its give-back is asked again by the stop's
 * owner or the quarter-hourly finish (low-bid-memory.ts). Its row shows what Amazon holds, so re-sending that value would
 * only write 2¢ over the give-back on its way.
 *
 * Bounded (a per-sweep cap) and gated (every push still hits checkAdsWriteGate —
 * env live + production connection + per-campaign allowlist), so it is sandbox-safe
 * and respects the same guardrails as every other write. Ridden by the rank cron.
 */
import { logger } from '../../utils/logger.js'
import { isContradictoryOrphan } from '../ads-core/amazon-entity-gone.js'
import { heldPlaces } from './stop-places.js'
import type { AdsActor } from './ads-mutation.service.js'

const ACTOR: AdsActor = 'automation:reconcile'

export interface WriteReconcileResult {
  attempted: number
  adGroups: number
  adTargets: number
  campaigns: number
  skippedPermanent: number
  /** WF.1 — self-contradictory orphan marks withdrawn this pass (routing artefacts, not deletions) */
  orphansCleared: number
  dryRun: boolean
  sample: Array<{ entity: 'AD_GROUP' | 'AD_TARGET' | 'CAMPAIGN'; id: string; value: string }>
}

/**
 * Only retry transient failures. A 4xx logic error (bad arg, entity gone) will
 * never succeed on re-push, so it must NOT be swept (else it re-fires forever).
 * So with `amazon_rejected`: Amazon answered, and refused this item itself (archived, a bid out of its range, …). Only an
 * item it says it was too busy for is asked again.
 * Unknown/empty errors get the benefit of the doubt (treated as transient).
 */
export function isRetryableSyncError(err: string | null | undefined): boolean {
  if (!err) return true
  const e = err.toLowerCase()
  if (e.startsWith('amazon_rejected') && !/throttl|too.?many|internal.?(server.?)?error|temporar|unavailable|time.?out|try again/.test(e)) return false
  if (
    /\b(400|401|403|404|409|410|422)\b/.test(e) ||
    /not.?found|does not exist|invalid|unauthor|forbidden|duplicate|malformed|bad request|no_external_id/.test(e)
  ) {
    return false
  }
  return true // 429 / 5xx / throttle / timeout / network → worth retrying
}

export async function reconcileFailedAmazonWrites(
  opts: { dryRun?: boolean; limit?: number } = {},
): Promise<WriteReconcileResult> {
  const dryRun = opts.dryRun ?? false
  const limit = opts.limit ?? 50
  // Heavy deps loaded lazily so the module top-level stays dependency-free (the
  // pure isRetryableSyncError stays unit-testable without a DB connection).
  const prisma = (await import('../../db.js')).default
  const { updateAdGroupWithSync, updateAdTargetWithSync } = await import('./ads-mutation.service.js')
  // Only revisit recent failures — an ancient FAILED stamp is cruft, not live drift.
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
  const sample: WriteReconcileResult['sample'] = []
  let attempted = 0,
    adGroups = 0,
    adTargets = 0,
    campaigns = 0,
    skippedPermanent = 0,
    orphansCleared = 0

  const pushSample = (entity: WriteReconcileResult['sample'][number]['entity'], id: string, value: string) => {
    if (sample.length < 15) sample.push({ entity, id, value })
  }

  // 1) Ad-group default bids — queued, reliably FAILED-stamped, forceResync-capable.
  const groups = await prisma.adGroup.findMany({
    where: {
      lastSyncStatus: 'FAILED',
      externalAdGroupId: { not: null },
      lastSyncedAt: { gte: since },
      suppressedFromBidCents: null,
    },
    select: { id: true, defaultBidCents: true, lastSyncError: true },
    take: limit,
    orderBy: { lastSyncedAt: 'asc' },
  })
  for (const g of groups) {
    if (!isRetryableSyncError(g.lastSyncError)) {
      skippedPermanent++
      continue
    }
    attempted++
    pushSample('AD_GROUP', g.id, `${g.defaultBidCents}c`)
    if (dryRun) continue
    try {
      const r = await updateAdGroupWithSync({
        adGroupId: g.id,
        patch: { defaultBidCents: g.defaultBidCents! },
        actor: ACTOR,
        reason: 'auto-reconcile: re-push last failed bid so Amazon matches local',
        applyImmediately: true,
        // force — re-push the EXACT current local value: bypass the 5¢ floor + change-clamp
        // so a suppressed ~2¢ bid (no-pause policy) isn't reconciled UP to the floor.
        force: true,
        forceResync: true,
      })
      if (r.ok) adGroups++
    } catch (e) {
      logger.warn('[ads-write-reconcile] ad-group re-push failed', { adGroupId: g.id, error: (e as Error).message })
    }
  }

  // 2) Keyword / product target bids — same queued+stamped path.
  const targets = await prisma.adTarget.findMany({
    where: {
      lastSyncStatus: 'FAILED',
      externalTargetId: { not: null },
      isNegative: false,
      bidCents: { gte: 0 },
      lastSyncedAt: { gte: since },
      suppressedFromBidCents: null,
    },
    select: { id: true, bidCents: true, lastSyncError: true },
    take: limit,
    orderBy: { lastSyncedAt: 'asc' },
  })
  for (const t of targets) {
    if (!isRetryableSyncError(t.lastSyncError)) {
      skippedPermanent++
      continue
    }
    attempted++
    pushSample('AD_TARGET', t.id, `${t.bidCents}c`)
    if (dryRun) continue
    try {
      const r = await updateAdTargetWithSync({
        adTargetId: t.id,
        patch: { bidCents: t.bidCents! },
        actor: ACTOR,
        reason: 'auto-reconcile: re-push last failed bid so Amazon matches local',
        applyImmediately: true,
        // force — see ad-group note: re-push the exact suppressed/current bid, no floor/clamp.
        force: true,
        forceResync: true,
      })
      if (r.ok) adTargets++
    } catch (e) {
      logger.warn('[ads-write-reconcile] target re-push failed', { targetId: t.id, error: (e as Error).message })
    }
  }

  // 3) Campaign placement bias — the inline path, now FAILED-stamped by
  //    updatePlacementBidding. Re-push the CURRENT placement adjustments (always
  //    pushes; no skip). A campaign with no placement bias is left alone (its
  //    FAILED came from a non-placement write, healed by its own path).
  const camps = await prisma.campaign.findMany({
    where: {
      lastSyncStatus: 'FAILED',
      externalCampaignId: { not: null },
      lastSyncedAt: { gte: since },
    },
    select: { id: true, dynamicBidding: true, lastSyncError: true, suppressedFromPlacements: true },
    take: limit,
    orderBy: { lastSyncedAt: 'asc' },
  })
  if (camps.length) {
    const { updatePlacementBidding } = await import('./ads-create.service.js')
    for (const c of camps) {
      // A stop's 0 %, or its way back, that Amazon did not take: it is asked for by its own watch, with the number that is right then (stop-places.ts).
      if (heldPlaces(c.suppressedFromPlacements)) continue
      if (!isRetryableSyncError(c.lastSyncError)) {
        skippedPermanent++
        continue
      }
      const adjustments =
        (c.dynamicBidding as { placementBidding?: Array<{ placement: string; percentage: number }> } | null)
          ?.placementBidding ?? []
      if (!adjustments.length) continue
      attempted++
      pushSample('CAMPAIGN', c.id, adjustments.map((a) => `${a.placement}:${a.percentage}`).join(','))
      if (dryRun) continue
      try {
        // HX.1 — attributed, so a re-push is distinguishable in the change log from the original
        // write that failed. Without this the sweep's writes looked like they came from nowhere.
        // G.4 — `resend`: these are the undelivered values, so the merge onto Amazon's array must send them, not carry Amazon's.
        const r = await updatePlacementBidding({ campaignId: c.id, adjustments, actor: 'automation:ads-write-reconcile', reason: 're-push after a failed live write', resend: true })
        if (r.ok) campaigns++
      } catch (e) {
        logger.warn('[ads-write-reconcile] placement re-push failed', { campaignId: c.id, error: (e as Error).message })
      }
    }
  }

  if (attempted || skippedPermanent) {
    logger.info('[ads-write-reconcile] swept failed Amazon writes', {
      attempted,
      adGroups,
      adTargets,
      campaigns,
      skippedPermanent,
      dryRun,
    })
  }
  /**
   * WF.1 — withdraw orphan marks that contradict the entity they sit on.
   *
   * The chokepoint in ads-mutation clears these too, but only when something tries to write, and a
   * target whose schedule is PAUSED is never written to — Auto_Close_Moss has carried four such
   * marks since June for exactly that reason. Sweeping here means a mis-mark cannot outlive its
   * cause just because nothing happened to touch it.
   *
   * This asserts nothing about Amazon's inventory: it removes a conclusion the evidence never
   * supported. The next write goes to the correct endpoint and Amazon settles the question.
   */
  try {
    const suspects = await prisma.adTarget.findMany({
      where: { orphanedAt: { not: null } },
      select: { id: true, kind: true, orphanReason: true },
      take: 500,
    })
    const bogus = suspects.filter((t) => isContradictoryOrphan(t.orphanReason, t.kind))
    if (bogus.length && !dryRun) {
      const r = await prisma.adTarget.updateMany({ where: { id: { in: bogus.map((t) => t.id) } }, data: { orphanedAt: null, orphanReason: null } })
      orphansCleared = r.count
      logger.info('[write-reconcile] withdrew self-contradictory orphan marks', { count: r.count, ids: bogus.slice(0, 10).map((t) => t.id) })
    } else if (bogus.length) {
      orphansCleared = bogus.length
    }
  } catch (e) { logger.warn('[write-reconcile] orphan sweep failed', { error: (e as Error).message }) }

  return { attempted, adGroups, adTargets, campaigns, skippedPermanent, orphansCleared, dryRun, sample }
}
