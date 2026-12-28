/**
 * AC-3 — AI Control / Autopilot Conductor cron. Every 15 min, for each enabled AutopilotPlan,
 * gather per-campaign signals, run the pure Conductor, and record its proposed actions as
 * AutopilotDecision rows (the live SSE feed + audit). A SUGGEST plan only records proposals; an AUTO
 * plan applies them live, behind the write gate (see 1d below). Harvest/Negate are NOT produced
 * here — they are delegated to the Rule-Setting session (provisioned + read by AC-5).
 * See docs/ai-control-autopilot-spec.md.
 *
 * 1d — an AUTO plan honours the account dial and this engine's caps (ads-engine-guard.ts): it applies
 * only while the dial is AUTO, campaign by campaign inside the caps (a campaign is never split); under
 * SUGGEST or a halt / OFF it records proposals instead, as a SUGGEST plan does, and writes nothing.
 */
import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { runConductorCycle, type PlanModules } from '../services/advertising/autopilot/conductor.js'
import { DEFAULT_GUARDRAILS, type CampaignSignals, type Goal, type Guardrails } from '../services/advertising/autopilot/presets.js'
import { syncLinkedRules, mirrorRuleDecisions } from '../services/advertising/autopilot/coordination.js'
import { applyPlanActions, autopilotActionLever, type AppliedDecision } from '../services/advertising/autopilot/apply.js'
import { addLeverHeld, leverHeldNote, readLeverHolds, type LeverHeld } from '../services/advertising/brain/engine-skips.js'
import type { ProposedAction } from '../services/advertising/autopilot/modules.js'
import { allowChange, engineGuardNote, nothingHeld, openEngineGuard, type EngineGuardReport } from '../services/advertising/ads-engine-guard.js'
import { suppressDismissed, DISMISS_SUPPRESSION_MS } from '../services/advertising/autopilot/decisions.js'
import { mutedKeys } from '../services/advertising/ads-suggestions.service.js'
import { microsToCents } from '../services/ads-core/metrics-math.js'
import { isCampaignOutOfBudget } from '../services/advertising/delivery-reasons.js'
import { settledWhere } from '../services/advertising/ads-settled-window.js'
import { bidLimitsByCampaign, type StrategyBidLimits } from '../services/advertising/ads-strategy/bids.js'

/**
 * W1-5 — the ads strategy's bid limits for each of a plan's campaigns, in the plan's market (the safer value across all
 * of a campaign's products): the conductor narrows the plan's bid band and bid ramp with them. Empty when the market's
 * strategy sets no bid field (one indexed read).
 */
export function strategyLimitsForPlan(plan: { marketplace: string; campaignIds: unknown }): Promise<Map<string, StrategyBidLimits>> {
  return bidLimitsByCampaign(plan.marketplace, Array.isArray(plan.campaignIds) ? (plan.campaignIds as string[]) : [])
}

/** Assemble per-campaign signals from Campaign aggregates + AdTarget perf roll-up. */
export async function gatherSignals(campaignIds: string[]): Promise<CampaignSignals[]> {
  if (!campaignIds.length) return []
  // ADX — spend/sales/clicks/orders came from AdTarget's stored aggregates, which are 0
  // across all 5,204 targets and will stay 0: the only writer, ads-metrics-ingest, was
  // deliberately retired in H.2e (2026-05-18). So every signal this function produced
  // was zero, across 1,341 autopilot runs, and the conductor has been planning against
  // an account that looked completely idle.
  //
  // Performance now comes from AmazonAdsDailyPerformance at CAMPAIGN grain — already
  // populated, already the level these signals are consumed at, and no dependency on
  // the target-grain ingest. AdTarget is still read, but only for bidCents, which is
  // genuine entity state from structure sync rather than a performance roll-up.
  const settled = settledWhere(14) // 6c — 14 days ending at the ad product's attribution lag
  const [campaigns, targets, perf] = await Promise.all([
    prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, dailyBudget: true, trueProfitMarginPct: true, deliveryReasons: true, impressions: true } }),
    prisma.adTarget.findMany({ where: { isNegative: false, adGroup: { campaignId: { in: campaignIds } } }, select: { bidCents: true, adGroup: { select: { campaignId: true } } } }),
    prisma.amazonAdsDailyPerformance.groupBy({
      by: ['localEntityId'],
      where: { entityType: 'CAMPAIGN', localEntityId: { in: campaignIds }, ...settled },
      _sum: { costMicros: true, sales7dCents: true, clicks: true, orders7d: true },
    }),
  ])
  const agg = new Map<string, { spend: number; sales: number; clicks: number; orders: number; bidSum: number; bidN: number }>()
  const blank = () => ({ spend: 0, sales: 0, clicks: 0, orders: 0, bidSum: 0, bidN: 0 })
  for (const p of perf) {
    if (!p.localEntityId) continue
    const a = agg.get(p.localEntityId) ?? blank()
    a.spend = microsToCents(p._sum.costMicros)
    a.sales = p._sum.sales7dCents ?? 0
    a.clicks = p._sum.clicks ?? 0
    a.orders = p._sum.orders7d ?? 0
    agg.set(p.localEntityId, a)
  }
  // Average current bid stays a target-level read — it is entity state, not performance.
  for (const t of targets) {
    const cid = t.adGroup?.campaignId
    if (!cid) continue
    const a = agg.get(cid) ?? blank()
    if ((t.bidCents ?? 0) > 0) { a.bidSum += t.bidCents; a.bidN += 1 }
    agg.set(cid, a)
  }
  return campaigns.map((c) => {
    const a = agg.get(c.id) ?? blank()
    // trueProfitMarginPct may be stored as a fraction (0.35) or a percent (35) — normalize to percent.
    const rawMargin = c.trueProfitMarginPct != null ? Number(c.trueProfitMarginPct) : null
    const marginPct = rawMargin == null ? null : rawMargin <= 1.5 ? rawMargin * 100 : rawMargin
    return {
      campaignId: c.id,
      spendCents: a.spend, salesCents: a.sales, clicks: a.clicks, orders: a.orders,
      impressions: c.impressions ?? 0,
      dailyBudgetCents: Math.round(Number(c.dailyBudget) * 100),
      currentBidCents: a.bidN > 0 ? Math.round(a.bidSum / a.bidN) : 0,
      daysOfSupply: null,            // enrichment follow-up (FbaStorageAge → DoS)
      marginPct,
      tosImpressionSharePct: null,   // enrichment follow-up (placement report)
      deliveryOutOfBudget: isCampaignOutOfBudget(c.deliveryReasons), // 2b — Amazon's real code, not the bare OUT_OF_BUDGET
      acos1hPct: null,               // enrichment follow-up (AMS hourly)
    }
  })
}

/** 1d — the changes an AUTO apply made, as the action log counts them: one per bid moved, one per budget or placement. */
function appliedChanges(decisions: AppliedDecision[]): number {
  return decisions
    .filter((d) => d.status === 'APPLIED')
    .reduce((n, d) => n + (d.module === 'bid' ? Number((d.after as { targets?: number } | undefined)?.targets ?? 0) : 1), 0)
}

// 1d — `guard`: the dial posture and the caps this run ran under, and what they held back (AUTO plans only).
// ONE BRAIN AB-6 — `leverHeld`: the decisions left (not applied, not proposed) because a product's brain owns the lever or
// the Owner holds it, per lever; `leverHoldsUnread`: who holds them could not be read (the write gate decided).
export interface AutopilotTick { plans: number; decisions: number; guard?: EngineGuardReport; leverHeld?: LeverHeld; leverHoldsUnread?: boolean }

/** The plans this cron runs: enabled and not OFF. Auto-bid leaves their campaigns' bids to them (ads-auto-bid.service.ts). */
export const RUNNING_AUTOPILOT_PLANS = { enabled: true, autonomy: { not: 'OFF' } }

export async function runAutopilotOnce(): Promise<AutopilotTick> {
  const plans = await prisma.autopilotPlan.findMany({ where: RUNNING_AUTOPILOT_PLANS })
  let decisions = 0
  const leverHeld: LeverHeld = {}
  let leverHoldsUnread = false
  // 1d — the account dial and this engine's caps, read once per run when an AUTO plan could write.
  const guard = plans.some((p) => p.autonomy === 'AUTO') ? await openEngineGuard('autopilot') : null
  for (const plan of plans) {
    const ids = Array.isArray(plan.campaignIds) ? (plan.campaignIds as string[]) : []
    const signals = await gatherSignals(ids)
    const result = runConductorCycle({
      goal: plan.goal as Goal,
      guardrails: (plan.guardrails ?? {}) as Partial<Guardrails>,
      modules: (plan.modules ?? {}) as PlanModules,
      signals,
      strategyByCampaign: await strategyLimitsForPlan(plan),
    })
    // Clear this plan's stale autopilot proposals; AUTO then applies, SUGGEST re-records proposals.
    await prisma.autopilotDecision.deleteMany({ where: { planId: plan.id, status: 'PROPOSED', source: 'autopilot' } })
    // ONE BRAIN AB-6 — who holds the levers of this plan's campaigns, read once per plan for both branches: a budget or a
    // placement a product's brain owns (or the Owner holds) is neither applied nor proposed.
    const leverHolds = await readLeverHolds(result.actions.map((a) => a.campaignId), { actor: `automation:autopilot-${plan.id}` }, `autopilot ${plan.id}`)
    if (leverHolds.unread) leverHoldsUnread = true
    // 1d — an AUTO plan applies only while the dial is AUTO; under SUGGEST or stopped it takes the SUGGEST branch below.
    if (plan.autonomy === 'AUTO' && guard?.posture === 'auto') {
      // AUTO: apply live (write-gated + audited). APPLIED/DENIED/SKIPPED rows are kept as history.
      const merged: Guardrails = { ...DEFAULT_GUARDRAILS, ...((plan.guardrails ?? {}) as Partial<Guardrails>) }
      // 1d — one campaign at a time, each asking the guard first, so the caps never split a campaign. A campaign the
      // cap holds back is not recorded: it is decided again next run.
      const byCampaign = new Map<string, ProposedAction[]>()
      for (const a of result.actions) byCampaign.set(a.campaignId, [...(byCampaign.get(a.campaignId) ?? []), a])
      const applied: AppliedDecision[] = []
      for (const acts of byCampaign.values()) {
        const permit = guard.permit()
        const held = nothingHeld()
        if (!allowChange(true, permit, held, 'forward')) { guard.settle(permit, 0, held); continue }
        // W0 — a target the plan stores itself is explicit (wins over the campaign's); the merged default is not.
        const planSetsTargetAcos = typeof ((plan.guardrails ?? {}) as Partial<Guardrails>).targetAcosPct === 'number'
        const res = await applyPlanActions({ planId: plan.id, goal: plan.goal as Goal, marketplace: plan.marketplace, guardrails: merged, actions: acts, signals, planSetsTargetAcos, leverHolds })
        guard.settle(permit, appliedChanges(res.decisions), held)
        applied.push(...res.decisions)
      }
      if (applied.length) {
        await prisma.autopilotDecision.createMany({ data: applied.map((d) => ({
          planId: plan.id, cycle: 'fast', module: d.module, campaignId: d.campaignId, action: d.action,
          before: (d.before ?? undefined) as object | undefined, after: (d.after ?? undefined) as object | undefined,
          reason: d.reason, status: d.status, source: 'autopilot', executionId: d.executionId ?? null,
        })) })
        decisions += applied.length
      }
    } else if (result.actions.length) {
      // SG.8 — a dismissal from the Suggestions tab must STICK. This branch deletes and
      // re-proposes every tick, so without suppression a dismissed proposal would return in
      // 15 minutes. Fingerprint = module|campaignId|action (the family tabs' proposedKey
      // semantics — the VALUE may wobble tick to tick; the identity is what was dismissed).
      // Expired dismissals are pruned first, which is exactly what lets a proposal return
      // after the window — the suggestions re-propose sweep's 7-day behaviour.
      // SUGGEST-only on purpose: AUTO is delegated autonomy — an old snooze must not veto it.
      await prisma.autopilotDecision.deleteMany({
        where: { planId: plan.id, status: 'DISMISSED', at: { lt: new Date(Date.now() - DISMISS_SUPPRESSION_MS) } },
      })
      const dismissed = await prisma.autopilotDecision.findMany({
        where: { planId: plan.id, status: 'DISMISSED' },
        select: { module: true, campaignId: true, action: true },
      })
      // SG.9 — and campaigns the operator muted from the A.I. Bids tab: "stop suggesting
      // changes for this campaign". The campaign keeps running; only the proposing stops.
      const muted = await mutedKeys('ai')
      const fresh = suppressDismissed(result.actions, dismissed)
        .filter((a) => !muted.has(`CAMPAIGN|${a.campaignId}`))
        .filter((a) => {
          const lever = autopilotActionLever(a.module)
          return !(lever && leverHolds.skip(a.campaignId, lever))
        })
      // SUGGEST/dry-run: record fresh proposals (NO live writes).
      if (fresh.length) {
        await prisma.autopilotDecision.createMany({
          data: fresh.map((a) => ({
            planId: plan.id, cycle: 'fast', module: a.module, campaignId: a.campaignId, action: a.action,
            before: (a.beforeCents != null ? { cents: a.beforeCents } : a.before ?? undefined) as object | undefined,
            after: (a.afterCents != null ? { cents: a.afterCents } : a.after ?? undefined) as object | undefined,
            reason: a.reason, status: 'PROPOSED', source: 'autopilot',
          })),
        })
      }
      decisions += fresh.length
      // 1d — what the dial held back from an AUTO plan: each campaign it would have applied to.
      if (plan.autonomy === 'AUTO' && guard) {
        const campaigns = new Set(result.actions.map((a) => a.campaignId)).size
        for (let i = 0; i < campaigns; i++) guard.settle(guard.permit(), 0, { ...nothingHeld(), forward: true })
      }
    }
    // Coordinate with the Rule-Setting session's harvest/negate engine: provision the linked
    // rules for this plan + mirror their pending decisions into our unified feed (real-time sync).
    addLeverHeld(leverHeld, leverHolds.counts())
    let links: Awaited<ReturnType<typeof syncLinkedRules>> = []
    // As it is now: a person may have switched the plan off, or on, while this look was counting; then its rules follow them, not this look.
    let kept = false
    try {
      const fresh = await prisma.autopilotPlan.findUnique({ where: { id: plan.id } })
      if (fresh && fresh.enabled && fresh.autonomy !== 'OFF') { links = await syncLinkedRules(fresh); kept = true; await mirrorRuleDecisions(fresh, links) }
    } catch { /* best-effort coordination */ }
    await prisma.autopilotPlan.update({
      where: { id: plan.id },
      data: { lastEvaluatedAt: new Date(), ...(kept ? { linkedRuleIds: links as object } : {}), ...(result.actions.length ? { lastDecisionAt: new Date() } : {}) },
    })
  }
  logger.info('[autopilot] tick', { plans: plans.length, decisions, ...(Object.keys(leverHeld).length ? { leverHeld } : {}) })
  return {
    plans: plans.length, decisions, ...(guard ? { guard: guard.report() } : {}),
    ...(Object.keys(leverHeld).length ? { leverHeld } : {}), ...(leverHoldsUnread ? { leverHoldsUnread } : {}),
  }
}

/** 1d — the run's summary line: the counts, plus what the dial or the caps held back (nothing extra on a normal run). */
export function autopilotSummaryLine(r: AutopilotTick): string {
  return `plans=${r.plans} decisions=${r.decisions}${engineGuardNote(r.guard, {
    suggest: 'AUTO plans record proposals and write nothing',
    stopped: 'AUTO plans record proposals and write nothing until Resume',
  })}${leverHeldNote(r.leverHeld, r.leverHoldsUnread)}`
}

export async function runAutopilotCron(): Promise<void> {
  try { await recordCronRun('ad-autopilot', async () => autopilotSummaryLine(await runAutopilotOnce())) }
  catch (err) { logger.error('ad-autopilot cron failure', { error: err instanceof Error ? err.message : String(err) }) }
}

let task: ReturnType<typeof cron.schedule> | null = null
let running = false
export function startAutopilotCron(): void {
  if (task) return
  task = cron.schedule('*/15 * * * *', async () => {
    if (running) { await logger.warn('[ad-autopilot] previous tick still in flight — skipping'); return }
    running = true
    await runAutopilotCron().finally(() => { running = false })
  })
  logger.info('ad-autopilot cron scheduled (*/15 * * * *)')
}
