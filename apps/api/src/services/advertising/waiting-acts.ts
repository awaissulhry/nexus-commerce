/**
 * What a person can stop although it has no field of its own in Nexus that could go back: it waits as a whole, in the queue of
 * the ads (one row, the same hold, job, minute sweep and stop as a bid), and is done when its 20 seconds are over.
 *
 *   AD_PLACEMENT_UPDATE    the percents of places. Nexus keeps the old ones until it is sent; then updatePlacementBidding does
 *                          what it does without a window: it asks the gate, reads the percents Amazon has at that moment and
 *                          puts only the asked ones onto them. The bidding type is no part of it: it is a change of its own.
 *   AD_SUGGESTION_APPLY    the yes to a question whose answer makes something new at Amazon (a harvested search, a block): there
 *                          is no queued write to hold, so the yes itself waits.
 *
 *   AD_PRICE_SCALE         no person's: a price moved while a person's bid of the keyword was on its way. A price moves once, so
 *                          nobody asks again; the bid follows it when the person's change has arrived, or was stopped.
 *   AD_BUDGET_BACK         no person's either: a budget schedule was removed while a person's budget was on its way over its
 *                          window's. When they stopped it, the budget from before the window comes back.
 *
 * Stopped in time (stop-writes.ts) nothing was done, so nothing goes back, and a question waits again.
 *
 * A yes that makes something new runs ONCE. When it is not known how it ended (the process stopped in the middle, or its note
 * could not be saved), it is never run again by itself: Nexus looks whether the thing is there; if not, the question waits again
 * and says to look first.
 */
import { randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdWriteEvidence } from './ads-evidence.js'
import { dispatchPayloadFromMutations, isNotSent, personsChangeWaits, PERSONS_TURN, queueWaiting, type FieldChange, type QueuedAct } from './ads-mutation.service.js'
import { BID_MEMORY_SELECT, bidAfterPrice } from './normal-bid.js'
import type { Yes } from './person-window.js'
import type { StopWindow } from './stop-window.js'

/** How a waiting act ended, for its queue row. */
export type ActEnd = { status: 'SUCCESS' } | { status: 'SKIPPED' | 'FAILED' | 'SUPERSEDED'; why: string } | /** Not yet: looked at again a minute later. */ { status: 'WAITS'; why: string }

type Lanes = Array<{ placement: string; percentage: number }>
interface PlacementAct { reason?: string | null; changeSetId?: string | null; targetKey?: string | null; evidence?: AdWriteEvidence | null }

/** Queue the percents a person set: one typed row for each place, so a newer change of the same place replaces it. */
export async function queuePlacements(args: PlacementAct & { campaignId: string; externalCampaignId: string; marketplace: string; asked: Lanes; now: Lanes; actor: string; manual: boolean; stopWindow?: StopWindow }): Promise<QueuedAct | null> {
  const nowPct = (placement: string) => args.now.find((x) => x.placement === placement)?.percentage ?? 0
  const { reason, changeSetId, targetKey, evidence } = args
  return queueWaiting({
    syncType: 'AD_PLACEMENT_UPDATE', entityType: 'CAMPAIGN', entityId: args.campaignId, externalId: args.externalCampaignId, marketplace: args.marketplace,
    fieldChanges: args.asked.map((a): FieldChange => ({ field: a.placement, oldValue: String(nowPct(a.placement)), newValue: String(a.percentage) })),
    actor: args.actor as never, reason: reason ?? null, applyImmediately: false, manual: args.manual, stopWindow: args.stopWindow,
    act: { reason, changeSetId, targetKey, evidence } satisfies PlacementAct,
  })
}

/** The yes that waits: what it takes to say it again when its time is over. */
interface YesAct { override: Record<string, unknown>; decidedBy: string; operatorApproved?: boolean }
export async function queueYes(args: YesAct & { suggestionId: string; actor: string; marketplace: string | null; markWaiting: (tx: { adsRuleSuggestion: typeof prisma.adsRuleSuggestion }, yes: Yes) => Promise<boolean> }): Promise<QueuedAct | null> {
  return queueWaiting({
    syncType: 'AD_SUGGESTION_APPLY', entityType: 'CAMPAIGN', entityId: args.suggestionId, externalId: null, marketplace: args.marketplace,
    fieldChanges: [{ field: 'answer', oldValue: 'waiting', newValue: 'yes' }], actor: args.actor as never, reason: 'a yes to a rule\'s question', applyImmediately: false,
    act: { override: args.override, decidedBy: args.decidedBy, operatorApproved: args.operatorApproved } satisfies YesAct,
  }, (tx, yes) => args.markWaiting(tx as never, yes!))
}

/** What the price of a keyword's product did, by how much the bid follows it, and whose write it is. */
interface PriceAct { factor: number; oldPriceEur: number; newPriceEur: number; changeSetId?: string }
export async function queuePriceScale(adTargetIds: readonly string[], args: PriceAct & { actor: string; reason: string }): Promise<void> {
  const { actor, reason, ...act } = args
  const rows = await prisma.adTarget.findMany({ where: { id: { in: [...adTargetIds] } }, select: { id: true, externalTargetId: true, adGroup: { select: { campaign: { select: { marketplace: true } } } } } })
  for (const t of rows) {
    await queueWaiting({
      syncType: 'AD_PRICE_SCALE', entityType: 'AD_TARGET', entityId: t.id, externalId: t.externalTargetId, marketplace: t.adGroup?.campaign?.marketplace ?? null,
      // A name of its own: a second move of the price does not replace the first, both count.
      fieldChanges: [{ field: `price:${randomUUID()}`, oldValue: String(act.oldPriceEur), newValue: String(act.newPriceEur) }], actor: actor as never, reason, applyImmediately: false, act: act satisfies PriceAct,
    })
  }
}

/** The budget a window set, and the one from before it. */
interface BudgetBackAct { ownCents: number; baseCents: number; changeSetId?: string }
export async function queueBudgetBack(args: BudgetBackAct & { campaignId: string; actor: string; reason: string }): Promise<void> {
  const { campaignId, actor, reason, ...act } = args
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { externalCampaignId: true, marketplace: true } })
  if (!c) return
  await queueWaiting({
    syncType: 'AD_BUDGET_BACK', entityType: 'CAMPAIGN', entityId: campaignId, externalId: c.externalCampaignId, marketplace: c.marketplace,
    fieldChanges: [{ field: 'budgetBeforeWindow', oldValue: String(act.ownCents), newValue: String(act.baseCents) }], actor: actor as never, reason, applyImmediately: false, act: act satisfies BudgetBackAct,
  })
}

type Row = { id: string; syncType: string; createdAt: Date; payload: unknown }

/** The time is over: do it. Called by the ads worker for a row it has taken, so once. */
export async function doWaitingAct(row: Row): Promise<ActEnd> {
  try {
    if (row.syncType === 'AD_PRICE_SCALE') return await followThePrice(row)
    if (row.syncType === 'AD_BUDGET_BACK') return await budgetBack(row)
    if (row.syncType !== 'AD_PLACEMENT_UPDATE') return await sayYes(row)
    const end = await sendPlacements(row)
    if (end.status === 'SKIPPED' || end.status === 'FAILED') await askAgain(row, end.why)
    return end
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    logger.error('[waiting-act] it could not be done', { queueId: row.id, syncType: row.syncType, error: why })
    if (row.syncType === 'AD_SUGGESTION_APPLY') return { status: 'FAILED', why: await lookWhatWasMade(row, why) }
    await askAgain(row, why)
    return { status: 'FAILED', why }
  }
}

async function sendPlacements(row: Row): Promise<ActEnd> {
  const p = row.payload as { entityId: string; actor: string; manual?: boolean; act: PlacementAct }
  // Without the places a newer change of a person replaced. Nothing automatic wrote them meanwhile (updatePlacementBidding).
  const asked = (await dispatchPayloadFromMutations(row.id))?.fieldChanges ?? []
  if (!asked.length) return { status: 'SUPERSEDED', why: 'a newer change of the same places replaced it before it was sent' }
  const { updatePlacementBidding } = await import('./ads-create.service.js')
  const { reason, changeSetId, targetKey, evidence } = p.act
  const r = await updatePlacementBidding({
    campaignId: p.entityId, adjustments: asked.map((c) => ({ placement: c.field, percentage: Number(c.newValue) })), partial: true, waited: true, actor: p.actor, manual: p.manual === true,
    ...(reason ? { reason } : {}), ...(changeSetId ? { changeSetId } : {}), ...(targetKey ? { targetKey } : {}), ...(evidence ? { evidence } : {}),
  })
  if (r.ok) return { status: 'SUCCESS' }
  return r.mode === 'blocked' ? { status: 'SKIPPED', why: `${r.deniedAt ?? 'refused'}: ${r.reason ?? 'the write gate refused it'}` } : { status: 'FAILED', why: r.error ?? 'Amazon did not take it' }
}

/** The person's bid has arrived, or was stopped: the bid as it is now follows the price that moved. Once, also when the process ends in between. */
async function followThePrice(row: Row): Promise<ActEnd> {
  const p = row.payload as { entityId: string; actor: string; reason: string | null; act: PriceAct }
  const bid = { entityType: 'AD_TARGET', entityId: p.entityId } as const
  if ((await personsChangeWaits(prisma, 'AD_TARGET', p.entityId, ['bid'])).size) return { status: 'WAITS', why: 'a person\'s bid is still on its way' }
  // Left in the middle by a version that saved the bid first and the word that it is done after it.
  if (await prisma.advertisingActionLog.count({ where: { ...bid, evidence: { path: ['source', 'id'], equals: row.id } } })) return { status: 'SUCCESS' }
  // A bid a person set after the price had moved is their answer to it.
  if (await prisma.adMutation.count({ where: { ...bid, field: 'bid', actor: { startsWith: 'user:' }, createdAt: { gt: row.createdAt }, state: { in: ['IN_FLIGHT', 'APPLIED'] } } })) return { status: 'SUPERSEDED', why: 'a person set this bid after the price had moved' }
  const t = await prisma.adTarget.findUnique({ where: { id: p.entityId }, select: { id: true, bidCents: true, status: true, ...BID_MEMORY_SELECT } })
  if (!t || String(t.status) !== 'ENABLED') return { status: 'SKIPPED', why: 'the keyword does not run any more' }
  const { orNotSent, updateAdTargetWithSync } = await import('./ads-mutation.service.js')
  const { bidCents, remember } = bidAfterPrice(t, p.act.factor)
  const out = await orNotSent(updateAdTargetWithSync({
    adTargetId: t.id, patch: { bidCents }, ...(remember ? { remember } : {}), asNormalBid: true, actor: p.actor as never, reason: p.reason, ...(p.act.changeSetId ? { changeSetId: p.act.changeSetId } : {}),
    evidence: { metric: 'price', note: `the price moved from ${p.act.oldPriceEur} to ${p.act.newPriceEur}`, source: { kind: 'price-change', id: row.id } },
    // Done, in the same transaction as the bid: when the process ends right after it, nobody does it a second time.
    alongside: async (tx) => {
      await tx.outboundSyncQueue.updateMany({ where: { id: row.id }, data: { syncStatus: 'SUCCESS', syncedAt: new Date(), errorMessage: null } })
      await tx.adMutation.updateMany({ where: { outboundQueueId: row.id }, data: { state: 'APPLIED', settledAt: new Date() } })
    },
  }))
  if (out.ok) return { status: 'SUCCESS' }
  return out.error === PERSONS_TURN || isNotSent(out) ? { status: 'WAITS', why: out.error! } : { status: 'SKIPPED', why: out.error ?? 'refused' }
}

/** Only a campaign that is at the window's budget again. */
async function budgetBack(row: Row): Promise<ActEnd> {
  const p = row.payload as { entityId: string; actor: string; reason: string | null; act: BudgetBackAct }
  if ((await personsChangeWaits(prisma, 'CAMPAIGN', p.entityId, ['dailyBudget'])).size) return { status: 'WAITS', why: 'a person\'s budget is still on its way' }
  const { updateCampaignWithSync } = await import('./ads-mutation.service.js')
  const out = await updateCampaignWithSync({
    campaignId: p.entityId, patch: { dailyBudget: p.act.baseCents / 100 }, expected: { dailyBudget: p.act.ownCents / 100 }, actor: p.actor as never, reason: p.reason, applyImmediately: true,
    ...(p.act.changeSetId ? { changeSetId: p.act.changeSetId } : {}),
  })
  if (out.ok) return { status: 'SUCCESS' }
  if (out.changedSince) return { status: 'SUPERSEDED', why: 'the budget is not the window\'s any more' }
  return out.error === PERSONS_TURN ? { status: 'WAITS', why: out.error } : { status: 'SKIPPED', why: out.error ?? 'refused' }
}

async function sayYes(row: Row): Promise<ActEnd> {
  const { yes, act } = row.payload as { yes: Yes; act: YesAct }
  const { applySuggestion } = await import('./ads-suggestion-decide.service.js')
  const out = await applySuggestion(yes.suggestionId!, act.override, act.decidedBy, { ...(act.operatorApproved === undefined ? {} : { operatorApproved: act.operatorApproved }), waited: yes })
  if (out.ok) return { status: 'SUCCESS' }
  await askAgain(row, out.error ?? 'refused')
  return { status: 'SKIPPED', why: out.error ?? 'refused' }
}

/** Was the thing of this yes made? The rule's own dry run looks: everything it would make is there already. */
async function isThereAlready(yes: Yes, act: YesAct): Promise<unknown | null> {
  const { overriddenAction } = await import('./ads-suggestion-decide.service.js')
  const sug = await prisma.adsRuleSuggestion.findUnique({ where: { id: yes.suggestionId! }, select: { ruleId: true, executionId: true, proposedAction: true } })
  if (!sug) return null
  const exec = sug.executionId ? await prisma.automationRuleExecution.findUnique({ where: { id: sug.executionId }, select: { triggerData: true } }) : null
  await import('./automation-action-handlers.js')
  const { ACTION_HANDLERS } = await import('../automation-rule.service.js')
  const { action } = overriddenAction(sug.proposedAction, act.override)
  const now = await ACTION_HANDLERS[String(action.type)]?.(action as never, exec?.triggerData ?? {}, { dryRun: true, ruleId: sug.ruleId, operatorApproved: true })
  const output = (now?.ok ? now.output ?? {} : {}) as { skipped?: unknown; outcomes?: Array<{ skipped?: unknown; wouldCreate?: unknown }> }
  const parts = Array.isArray(output.outcomes) ? output.outcomes : [output]
  return parts.length && parts.every((x) => !('wouldCreate' in x) && typeof x.skipped === 'string' && /already|dedupe/i.test(x.skipped)) ? output : null
}

/** It is not known how this yes ended. Never run again by itself: what is there counts as done, else a person looks. Returns the words for the row. */
export async function lookWhatWasMade(row: Row, why: string): Promise<string> {
  const { yes, act } = row.payload as { yes?: Yes; act: YesAct }
  if (!yes?.suggestionId) return why
  const there = await isThereAlready(yes, act).catch(() => null)
  if (there) {
    await prisma.adsRuleSuggestion.updateMany({ where: itsYes(row, yes), data: { appliedResult: { ok: true, output: there, note: 'It ended without a word, and what it makes is there.' } as object } })
    return `${why}. What it makes is there, so it counts as done.`
  }
  const words = `Nexus stopped in the middle of this (${why}). It may have been made already: look first, and say yes again only when it is not there.`
  await askAgain(row, words)
  return words
}

/** The question while this yes is its answer: a yes that waits as a whole, or one whose change is this row. */
const itsYes = (row: Pick<Row, 'id'>, yes: Yes) => ({
  id: yes.suggestionId!, status: 'applied',
  OR: [{ appliedResult: { path: ['waits', 'id'], equals: yes.id } }, { appliedResult: { path: ['queued'], array_contains: [{ outboundQueueId: row.id }] } }],
})

/** A yes that did nothing: the question waits again, and says why. */
export async function askAgain(row: Pick<Row, 'id' | 'payload'>, why: string): Promise<void> {
  const yes = (row.payload as { yes?: Yes } | null)?.yes
  if (!yes?.suggestionId) return
  await prisma.adsRuleSuggestion.updateMany({ where: itsYes(row, yes), data: { status: 'pending', decidedAt: null, decidedBy: null, appliedResult: { ok: false, error: why } } })
    .catch((err: unknown) => logger.warn('[waiting-act] the question could not be asked again', { suggestionId: yes.suggestionId, error: err instanceof Error ? err.message : String(err) }))
}
