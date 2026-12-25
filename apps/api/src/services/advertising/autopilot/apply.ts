/**
 * AC P-F — AUTO apply path. When a plan's autonomy is AUTO, translate the Conductor's proposed
 * actions into LIVE mutations, write-gated + audited + reversible. We delegate per-target bids to
 * the existing target-ACoS optimizer (within the plan's bid band) and apply budgets directly via
 * the shipped sync path. Placement live-apply is deferred (recorded SKIPPED). Harvest/Negate go
 * live through the Rule-Setting engine (coordination flips their rule dryRun off when AUTO).
 * Everything is sandbox-safe — the mutation layer short-circuits writes outside live mode.
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { checkAdsWriteGate } from '../ads-write-gate.js'
import { previewBidOptimization, applyBidOptimization, holdToStrategy, type BidProposal } from '../ads-bid-optimizer.service.js'
import { commonTargetOf, targetSourceWords } from '../ads-target-acos-resolver.js'
import { setSearchPlacement } from '../ads-top-of-search.service.js'
import { updateCampaignWithSync } from '../ads-mutation.service.js'
import { placesNotSet } from '../places-not-set.js'
import { effectiveTargetAcosPct, clamp, type Goal, type Guardrails, type CampaignSignals } from './presets.js'
import type { ProposedAction } from './modules.js'
import { brainOwnedCampaignIds } from '../bid-brain/live.js'
import { readLeverHolds, type LeverHolds } from '../brain/engine-skips.js'
import type { BrainLever } from '../brain/levers.js'

/**
 * ONE BRAIN AB-6 — the product-brain lever an autopilot decision writes: a budget the `budgets` lever, a Top-of-Search
 * nudge the `placements` lever. Bids stay BB-6's (the bid brain's campaigns are left whole, below); harvest and negate run
 * through the rule engine, which leaves them itself. Pure.
 */
export function autopilotActionLever(module: string): BrainLever | null {
  return module === 'budget' ? 'budgets' : module === 'placement' ? 'placements' : null
}

export interface AppliedDecision {
  module: string; campaignId: string; action: string
  before?: unknown; after?: unknown; reason: string
  status: 'APPLIED' | 'DENIED' | 'SKIPPED'; executionId?: string | null
  /**
   * SG.9 — the outbound queue handle, and the reason APPLIED here does not mean delivered.
   * `updateCampaignWithSync` returns at ENQUEUE; the write gate runs afterwards in
   * ads-sync.worker and can stamp SKIPPED/WRITE_GATE_DENIED (measured: 298 of 398 budget
   * writes in a week). Whoever records this decision keeps the id so delivery can be read
   * from `OutboundSyncQueue.syncStatus` instead of asserted.
   */
  outboundQueueId?: string | null
}

/**
 * The bids a plan's BID decision moves in one campaign: the per-target optimizer at the plan's effective target ACoS,
 * each bid held to the plan's bid band and the ads strategy's band. Read only. W4-9 — moved unchanged out of
 * applyPlanActions, so an AUTO plan's apply and Claude's dry run of a BID decision (apply-ad-recommendations, which
 * freezes these bids into a change request) compute the same bids.
 *
 * W0 — a target the plan stores is explicit and wins; a plan without one only falls back to its goal's default after
 * the campaign's own target, the ads strategy's (W1-5), the account default and profit data. `used` is the target the
 * bids actually moved toward.
 */
export async function planBidChanges(opts: {
  campaignId: string; goal: Goal; guardrails: Guardrails; marginPct: number | null; planSetsTargetAcos?: boolean
}): Promise<{
  changes: Array<{ targetId: string; currentBidCents: number; proposedBidCents: number; sources: BidProposal['sources'] }>
  used: ReturnType<typeof commonTargetOf>
}> {
  const { campaignId, goal, guardrails: g } = opts
  const targetAcos = effectiveTargetAcosPct(goal, g, { marginPct: opts.marginPct }) / 100
  const preview = await previewBidOptimization({
    campaignId, bayesian: true, profitMode: goal === 'PROFIT',
    ...(opts.planSetsTargetAcos ? { targetAcos, targetAcosFrom: "this plan's target" } : { fallbackTargetAcos: targetAcos }),
  })
  // W1-5 — the plan's bid band and the ads strategy's band of each ad group both bind: the stricter wins.
  const moved = holdToStrategy(preview.proposals.map((p) => {
    const proposedBidCents = clamp(p.proposedBidCents, g.bidMinCents, g.bidMaxCents)
    return { ...p, proposedBidCents, deltaCents: proposedBidCents - p.currentBidCents }
  })).map((p) => ({ proposal: p, proposedBidCents: p.proposedBidCents }))
  return {
    changes: moved.map((c) => ({ targetId: c.proposal.targetId, currentBidCents: c.proposal.currentBidCents, proposedBidCents: c.proposedBidCents, sources: c.proposal.sources })),
    used: commonTargetOf(moved.map((c) => c.proposal)),
  }
}

export async function applyPlanActions(opts: {
  planId: string; goal: Goal; marketplace: string; guardrails: Guardrails
  actions: ProposedAction[]; signals: CampaignSignals[]
  /**
   * W0 — the plan stores a target ACoS of its own (`guardrails.targetAcosPct`), rather than taking DEFAULT_GUARDRAILS'.
   * Its target is then explicit and wins over the campaign's; otherwise it is only the fallback after the campaign's,
   * the account default and profit data.
   */
  planSetsTargetAcos?: boolean
  /** AB-6 — who holds the levers of these campaigns, read once for the whole run (absent: read here, once per call). */
  leverHolds?: LeverHolds
}): Promise<{ applied: number; denied: number; decisions: AppliedDecision[] }> {
  const { planId, goal, marketplace, guardrails: g, actions, signals } = opts
  const sigById = new Map(signals.map((s) => [s.campaignId, s]))
  const byCampaign = new Map<string, ProposedAction[]>()
  for (const a of actions) { if (!byCampaign.has(a.campaignId)) byCampaign.set(a.campaignId, []); byCampaign.get(a.campaignId)!.push(a) }
  const decisions: AppliedDecision[] = []
  let applied = 0, denied = 0
  const actor = `automation:autopilot-${planId}`

  // BID BRAIN BB-6 — a campaign the brain owns has one writer, the brain: the plan's bids and placements leave it.
  const brainOwned = await brainOwnedCampaignIds([...byCampaign.keys()])
  // ONE BRAIN AB-6 — a budget or a placement a product's brain owns (or the Owner holds at his own value) is left, the
  // rest of the campaign's decisions run (brain/engine-skips.ts): recorded SKIPPED with why, never asked.
  const leverHolds = opts.leverHolds ?? await readLeverHolds([...byCampaign.keys()], { actor }, `autopilot ${planId}`)
  for (const [campaignId, planned] of byCampaign) {
    if (brainOwned.has(campaignId)) {
      denied += planned.length
      for (const a of planned) decisions.push({ module: a.module, campaignId, action: a.action, reason: `${a.reason} — left alone: the bid brain runs this campaign (one writer per campaign)`, status: 'DENIED' })
      continue
    }
    const acts = planned.filter((a) => {
      const lever = autopilotActionLever(a.module)
      const held = lever ? leverHolds.skip(campaignId, lever) : null
      if (held) decisions.push({ module: a.module, campaignId, action: a.action, reason: `${a.reason} — left alone: ${held.reason} (one owner per lever)`, status: 'SKIPPED' })
      return !held
    })
    if (!acts.length) continue
    const payloadValueCents = Math.max(0, ...acts.map((a) => Number(a.afterCents ?? 0)))
    const gate = await checkAdsWriteGate({ marketplace, campaignId, payloadValueCents })
    if (!gate.allowed) {
      const why = 'reason' in gate ? gate.reason : 'write gate denied'
      denied += acts.length
      for (const a of acts) decisions.push({ module: a.module, campaignId, action: a.action, reason: `${a.reason} — blocked: ${why}`, status: 'DENIED' })
      continue
    }

    // BID — delegate to the per-target optimizer at the plan's effective target ACoS, clamped to the bid band
    // (planBidChanges). The decision records the target the bids actually moved toward.
    if (acts.some((a) => a.module === 'bid')) {
      try {
        const planned = await planBidChanges({ campaignId, goal, guardrails: g, marginPct: sigById.get(campaignId)?.marginPct ?? null, planSetsTargetAcos: opts.planSetsTargetAcos })
        const changes = planned.changes.map((c) => ({ targetId: c.targetId, proposedBidCents: c.proposedBidCents, sources: c.sources }))
        if (changes.length) {
          const used = planned.used
          // SG.10 — one change set for the whole batch, so the operator's Undo reverses every
          // bid this decision moved rather than whichever target happened to be logged first.
          // The id is the plan + campaign + this moment: readable in the log, unique per apply.
          const changeSetId = `autopilot-bid-${planId}-${campaignId}-${Date.now()}`
          const res = await applyBidOptimization({ changes, actor, dryRun: false, changeSetId })
          applied += 1
          decisions.push({
            module: 'bid', campaignId, action: 'BID_APPLY',
            after: { targets: changes.length, targetAcosPct: used?.targetAcosPct ?? null, targetSource: used?.source ?? 'mixed' },
            reason: used
              ? `Optimised ${changes.length} keyword bids → ${used.targetAcosPct}% target ACoS (${used.source === 'explicit' ? "this plan's target" : used.source === 'flat' ? "this plan's goal default" : targetSourceWords(used.source)})`
              : `Optimised ${changes.length} keyword bids → each ad group's profit-derived target ACoS (this plan's goal default where there is no profit data)`,
            status: 'APPLIED',
            // any log id in the set is a handle to the whole set
            executionId: res.actionLogIds?.[0] ?? null,
          })
        }
      } catch (e) { logger.warn('[autopilot] bid apply failed', { planId, campaignId, error: (e as Error).message }) }
    }

    // BUDGET — apply the Conductor's proposed daily budget (€) directly via the shipped sync path.
    const bud = acts.find((a) => a.module === 'budget' && a.afterCents != null)
    if (bud) {
      try {
        // SG.8 — READ the outcome. The sync path RETURNS failure ({ok:false, error:'not_found'…})
        // rather than throwing, and this branch used to count APPLIED unconditionally — a budget
        // write that never landed was recorded as an applied decision (the `as never` trap).
        // The outcome's actionLogId is the Change-Log receipt, threaded as executionId.
        const out = await updateCampaignWithSync({ campaignId, patch: { dailyBudget: (bud.afterCents as number) / 100 }, actor, reason: bud.reason, applyImmediately: true } as never)
        if (out.ok && !out.outboundQueueId) {
          // `ok:true` with no queue id is the `no_changes` path — the patch diffed to nothing.
          // Recording that as APPLIED would claim a write that was never even queued.
          decisions.push({ module: 'budget', campaignId, action: bud.action, before: { cents: bud.beforeCents }, after: { cents: bud.afterCents }, reason: `${bud.reason} — already at this value; nothing to write`, status: 'SKIPPED' })
        } else if (out.ok) {
          applied += 1
          decisions.push({ module: 'budget', campaignId, action: bud.action, before: { cents: bud.beforeCents }, after: { cents: bud.afterCents }, reason: bud.reason, status: 'APPLIED', executionId: out.actionLogId ?? null, outboundQueueId: out.outboundQueueId })
        } else {
          denied += 1
          decisions.push({ module: 'budget', campaignId, action: bud.action, before: { cents: bud.beforeCents }, after: { cents: bud.afterCents }, reason: `${bud.reason} — the write did not land: ${out.error ?? 'unknown'}`, status: 'DENIED' })
        }
      } catch (e) { logger.warn('[autopilot] budget apply failed', { planId, campaignId, error: (e as Error).message }) }
    }

    // PLACEMENT (P-F.2) — nudge the Top-of-Search bid modifier via the shipped placement path.
    for (const a of acts.filter((x) => x.module === 'placement')) {
      try {
        const after = (a.after ?? {}) as { raiseTosPct?: number; lowerTosPct?: number }
        const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { dynamicBidding: true } })
        const db = (c?.dynamicBidding ?? {}) as { placementBidding?: Array<{ placement: string; percentage: number }> }
        const cur = db.placementBidding?.find((x) => x.placement === 'PLACEMENT_TOP')?.percentage ?? 0
        const next = clamp(Math.round(cur + (after.raiseTosPct ?? -(after.lowerTosPct ?? 0))), 0, 200)
        if (next !== cur) {
          const r = await setSearchPlacement(campaignId, 'PLACEMENT_TOP', next, { actor: 'automation:autopilot', reason: `Top-of-Search bid ${cur}% \u2192 ${next}%` })
          const notSet = placesNotSet(r)
          if (notSet) {
            denied += 1
            decisions.push({ module: 'placement', campaignId, action: 'PLACEMENT', before: { tosPct: cur }, after: { tosPct: next }, reason: `Top-of-Search bid ${cur}% → ${next}% — ${notSet}`, status: 'DENIED' })
            continue
          }
          applied += 1
          decisions.push({ module: 'placement', campaignId, action: 'PLACEMENT', before: { tosPct: cur }, after: { tosPct: next }, reason: `Top-of-Search bid ${cur}% → ${next}%`, status: 'APPLIED' })
        } else {
          decisions.push({ module: 'placement', campaignId, action: 'PLACEMENT', before: { tosPct: cur }, after: { tosPct: next }, reason: `${a.reason} (already at bound)`, status: 'SKIPPED' })
        }
      } catch (e) { logger.warn('[autopilot] placement apply failed', { planId, campaignId, error: (e as Error).message }) }
    }
  }

  logger.info('[autopilot] AUTO applied', { planId, applied, denied })
  return { applied, denied, decisions }
}
