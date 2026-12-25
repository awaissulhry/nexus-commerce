/**
 * What a person can stop although it has no field of its own in Nexus that could go back: it waits as a whole, in the queue of
 * the ads (one row, the same hold, job, minute sweep and stop as a bid), and is done when its 20 seconds are over.
 *
 *   AD_PLACEMENT_UPDATE    the percents of places. Nexus keeps the old ones until it is sent; then updatePlacementBidding does
 *                          what it does without a window: it asks the gate, reads the percents Amazon has at that moment and
 *                          puts only the asked ones onto them.
 *   AD_SUGGESTION_APPLY    the yes to a question whose answer makes something new at Amazon (a harvested search, a block): there
 *                          is no queued write to hold, so the yes itself waits.
 *
 * Stopped in time (cancelPendingMutation) nothing was done, so nothing goes back, and a question waits again.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdWriteEvidence } from './ads-evidence.js'
import { dispatchPayloadFromMutations, queueWaiting, type FieldChange, type QueuedAct } from './ads-mutation.service.js'
import type { Yes } from './person-window.js'
import type { StopWindow } from './stop-window.js'

/** How a waiting act ended, for its queue row. */
export type ActEnd = { status: 'SUCCESS' } | { status: 'SKIPPED' | 'FAILED' | 'SUPERSEDED'; why: string }

type Lanes = Array<{ placement: string; percentage: number }>
interface PlacementAct { biddingStrategy?: string | null; reason?: string | null; changeSetId?: string | null; targetKey?: string | null; evidence?: AdWriteEvidence | null }

/** Queue the percents a person set: one typed row for each place, so a newer change of the same place replaces it. */
export async function queuePlacements(args: PlacementAct & { campaignId: string; externalCampaignId: string; marketplace: string; asked: Lanes; now: Lanes; actor: string; manual: boolean; stopWindow?: StopWindow }): Promise<QueuedAct | null> {
  const nowPct = (placement: string) => args.now.find((x) => x.placement === placement)?.percentage ?? 0
  const { biddingStrategy, reason, changeSetId, targetKey, evidence } = args
  return queueWaiting({
    syncType: 'AD_PLACEMENT_UPDATE', entityType: 'CAMPAIGN', entityId: args.campaignId, externalId: args.externalCampaignId, marketplace: args.marketplace,
    fieldChanges: args.asked.map((a): FieldChange => ({ field: a.placement, oldValue: String(nowPct(a.placement)), newValue: String(a.percentage) })),
    actor: args.actor as never, reason: reason ?? null, applyImmediately: false, manual: args.manual, stopWindow: args.stopWindow,
    act: { biddingStrategy, reason, changeSetId, targetKey, evidence } satisfies PlacementAct,
  })
}

/** The yes that waits: what it takes to say it again when its time is over. */
interface YesAct { override: Record<string, unknown>; decidedBy: string; operatorApproved?: boolean }
export async function queueYes(args: YesAct & { suggestionId: string; actor: string; marketplace: string | null; markWaiting: (tx: { adsRuleSuggestion: typeof prisma.adsRuleSuggestion }, yes: Yes) => Promise<boolean> }): Promise<QueuedAct | null> {
  return queueWaiting({
    syncType: 'AD_SUGGESTION_APPLY', entityType: 'CAMPAIGN', entityId: args.suggestionId, externalId: null, marketplace: args.marketplace,
    fieldChanges: [], actor: args.actor as never, reason: 'a yes to a rule\'s question', applyImmediately: false,
    act: { override: args.override, decidedBy: args.decidedBy, operatorApproved: args.operatorApproved } satisfies YesAct,
  }, (tx, yes) => args.markWaiting(tx as never, yes!))
}

/** The time is over: do it. Called by the ads worker for a row it has taken, so once. */
export async function doWaitingAct(row: { id: string; syncType: string; createdAt: Date; payload: unknown }): Promise<ActEnd> {
  try {
    return row.syncType === 'AD_PLACEMENT_UPDATE' ? await sendPlacements(row) : await sayYes(row)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    logger.error('[waiting-act] it could not be done', { queueId: row.id, syncType: row.syncType, error: why })
    if (row.syncType === 'AD_SUGGESTION_APPLY') await askAgain((row.payload as { yes?: Yes }).yes, why)
    return { status: 'FAILED', why }
  }
}

async function sendPlacements(row: { id: string; createdAt: Date; payload: unknown }): Promise<ActEnd> {
  const p = row.payload as { entityId: string; actor: string; manual?: boolean; act: PlacementAct }
  const asked = (await dispatchPayloadFromMutations(row.id))?.fieldChanges ?? [] // without the places a newer change of a person replaced
  // The hourly plan, a rule and the Brain write places at once: what they wrote since is newer than this.
  const since = asked.length ? await prisma.campaignBidHistory.findMany({ where: { entityType: 'CAMPAIGN', entityId: p.entityId, field: { in: asked.map((c) => c.field) }, changedAt: { gt: row.createdAt } }, select: { field: true, changedBy: true } }) : []
  const newer = new Set(since.map((h) => h.field))
  const lanes = asked.filter((c) => !newer.has(c.field)).map((c) => ({ placement: c.field, percentage: Number(c.newValue) }))
  if (!lanes.length) return { status: 'SUPERSEDED', why: `a newer change of the same places replaced it before it was sent${since[0]?.changedBy ? ` (${since[0].changedBy})` : ''}` }
  const { updatePlacementBidding } = await import('./ads-create.service.js')
  const { biddingStrategy, reason, changeSetId, targetKey, evidence } = p.act
  const r = await updatePlacementBidding({
    campaignId: p.entityId, adjustments: lanes, partial: true, actor: p.actor, manual: p.manual === true,
    ...(biddingStrategy ? { biddingStrategy: biddingStrategy as never } : {}), ...(reason ? { reason } : {}), ...(changeSetId ? { changeSetId } : {}), ...(targetKey ? { targetKey } : {}), ...(evidence ? { evidence } : {}),
  })
  if (r.ok) return { status: 'SUCCESS' }
  return r.mode === 'blocked' ? { status: 'SKIPPED', why: `${r.deniedAt ?? 'refused'}: ${r.reason ?? 'the write gate refused it'}` } : { status: 'FAILED', why: r.error ?? 'Amazon did not take it' }
}

async function sayYes(row: { payload: unknown }): Promise<ActEnd> {
  const { yes, act } = row.payload as { yes: Yes; act: YesAct }
  const { applySuggestion } = await import('./ads-suggestion-decide.service.js')
  const out = await applySuggestion(yes.suggestionId!, act.override, act.decidedBy, { ...(act.operatorApproved === undefined ? {} : { operatorApproved: act.operatorApproved }), waited: yes })
  if (out.ok) return { status: 'SUCCESS' }
  await askAgain(yes, out.error ?? 'refused')
  return { status: 'SKIPPED', why: out.error ?? 'refused' }
}

/** A yes that did nothing: the question waits again, and says why. */
async function askAgain(yes: Yes | undefined, why: string): Promise<void> {
  if (!yes?.suggestionId) return
  await prisma.adsRuleSuggestion.updateMany({
    where: { id: yes.suggestionId, status: 'applied', appliedResult: { path: ['waits', 'id'], equals: yes.id } },
    data: { status: 'pending', decidedAt: null, decidedBy: null, appliedResult: { ok: false, error: why } },
  }).catch((err: unknown) => logger.warn('[waiting-act] the question could not be asked again', { suggestionId: yes.suggestionId, error: err instanceof Error ? err.message : String(err) }))
}
