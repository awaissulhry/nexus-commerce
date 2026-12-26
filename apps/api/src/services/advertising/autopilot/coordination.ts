/**
 * AC-5 — coordination with the parallel Rule-Setting session's HARVEST + NEGATE engine.
 * The Autopilot does NOT run its own harvest/negate; it (1) PROVISIONS the established
 * advertising AutomationRule (trigger SEARCH_TERM_CONVERTING / SEARCH_TERM_WASTING, scoped to the
 * plan's campaigns, with goal-derived thresholds), and (2) MIRRORS that engine's decisions into
 * our unified AutopilotDecision feed (source='rule-setting') in real time. All best-effort +
 * defensive so it never breaks the cron if the other session's shape shifts.
 *
 * CONTRACT to confirm with the Rule-Setting session:
 *  - conditions use the {metric, op, value} group shape their RuleBuilder produces.
 *  - campaign scope is carried as `actions[0].campaignIds` (+ scopeMarketplace). CC-15: the evaluator ignored it
 *    until `builderScopeCampaignIds` learned it, so these rules read the whole market; now the list binds them and
 *    an empty list binds them to nothing.
 *  - rules we create are tagged `createdBy='autopilot'` + name-prefixed "Autopilot ·".
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { GOAL_PRESETS, type Goal } from './presets.js'

/**
 * A linked rule. CC-15 adds two remembered facts, kept in the plan's `linkedRuleIds` JSON (no schema change):
 *  · `syncedEnabled` — the on/off value this sync last wrote, so a rule found OFF that the sync left ON was switched
 *    off by a person in the Rules screen;
 *  · `personOff` — that person's choice, which the sync now keeps: it no longer touches the rule until a person
 *    switches it on again. It used to re-enable it every 15 minutes.
 *  · `offBy: 'goal-archive'` (W4-12b) — the rule was switched off when the plan's AI goal was archived
 *    (archiveProductGoal), not in the Rules screen: the plan, switched on again, keeps it off like a person's off, and
 *    its note says why.
 */
type LinkRef = { module: 'harvest' | 'negate'; ruleId: string; syncedEnabled?: boolean; personOff?: boolean; offBy?: 'goal-archive' }
interface PlanLike {
  id: string; name: string; marketplace: string; goal: string; autonomy: string
  campaignIds: unknown; modules: unknown; linkedRuleIds: unknown
}

const moduleOn = (modules: Record<string, { on?: boolean }> | undefined, k: string): boolean => modules?.[k]?.on !== false // default ON

// goal → harvest/negate thresholds (mirrors the RuleBuilder condition defaults).
function thresholds(goal: Goal) {
  const h = GOAL_PRESETS[goal].harvest
  const minOrders = h === 'aggressive' ? 1 : h === 'medium' ? 2 : 3
  const minNegSpendEur = h === 'aggressive' ? 10 : h === 'medium' ? 20 : 30
  return { minOrders, minNegSpendEur }
}

function ruleConfig(module: 'harvest' | 'negate', plan: PlanLike, campaignIds: string[]) {
  const goal = plan.goal as Goal
  const t = thresholds(goal)
  const control = plan.autonomy === 'AUTO' ? 'automate' : 'manual'
  const base = { domain: 'advertising', enabled: plan.autonomy !== 'OFF', dryRun: plan.autonomy !== 'AUTO', scopeMarketplace: plan.marketplace, createdBy: 'autopilot' as const }
  if (module === 'harvest') {
    return {
      ...base,
      name: `Autopilot · Harvest — ${plan.name}`,
      trigger: 'SEARCH_TERM_CONVERTING',
      conditions: [{ match: 'all', lookback: 'Last 60 Days', exclude: 'Last 3 Days', conditions: [{ metric: 'PPC Orders', op: 'gte', value: String(t.minOrders) }] }],
      actions: [{ type: 'keyword-harvesting', control, campaignIds }],
    }
  }
  return {
    ...base,
    name: `Autopilot · Negate — ${plan.name}`,
    trigger: 'SEARCH_TERM_WASTING',
    conditions: [{ match: 'all', lookback: 'Last 60 Days', exclude: 'Last 3 Days', conditions: [{ metric: 'Sales', op: 'eq', value: '0' }, { metric: 'Spend', op: 'gte', value: String(t.minNegSpendEur) }] }],
    actions: [{ type: 'negative-targeting', control, campaignIds }],
  }
}

/**
 * One line in the plan's own feed (`AutopilotDecision`, SKIPPED, nothing written), recorded once: the same sentence is
 * not added again while it is the latest note of its module. Best-effort, like everything in this file.
 */
async function noteOnce(planId: string, module: 'harvest' | 'negate', reason: string): Promise<void> {
  try {
    const last = await prisma.autopilotDecision.findFirst({
      where: { planId, module, action: 'NOOP', source: 'autopilot' }, orderBy: { at: 'desc' }, select: { reason: true },
    })
    if (last?.reason === reason) return
    await prisma.autopilotDecision.create({ data: { planId, cycle: 'slow', module, campaignId: null, action: 'NOOP', reason, status: 'SKIPPED', source: 'autopilot' } })
  } catch (e) {
    logger.warn('[autopilot] plan note failed', { planId, module, error: (e as Error).message })
  }
}

const MODULE_WORD = { harvest: 'harvest', negate: 'negative' } as const

/**
 * The rules a plan does not have yet, made once: two people who press "Ask me", or a person and the look of every 15 minutes, each read a
 * plan without rules, and each made two. The two that no plan named stayed on and asked for ever. So the row of the plan is held while they
 * are made, its links are read again, and the new ones are written in the same transaction.
 */
async function makeOnce(plan: PlanLike, missing: ReadonlyArray<'harvest' | 'negate'>, campaignIds: string[], gone: ReadonlySet<string>): Promise<LinkRef[]> {
  return prisma.$transaction(async (tx) => {
    const [now] = await tx.$queryRawUnsafe<Array<{ linkedRuleIds: unknown }>>('SELECT "linkedRuleIds" FROM "AutopilotPlan" WHERE id = $1 FOR UPDATE', plan.id)
    if (!now) return []
    const there = ((Array.isArray(now.linkedRuleIds) ? now.linkedRuleIds : []) as LinkRef[]).filter((l) => !gone.has(l.ruleId)), have = there.filter((l) => missing.includes(l.module)), made: LinkRef[] = []
    for (const module of missing) {
      if (have.some((l) => l.module === module)) continue
      const data = ruleConfig(module, plan, campaignIds), created = await tx.automationRule.create({ data })
      made.push({ module, ruleId: created.id, syncedEnabled: data.enabled })
    }
    if (made.length) await tx.autopilotPlan.update({ where: { id: plan.id }, data: { linkedRuleIds: [...there, ...made] as object } })
    return [...have, ...made]
  })
}

/** Ensure the plan's harvest/negate AutomationRules exist + reflect its goal/autonomy. Returns links. */
export async function syncLinkedRules(plan: PlanLike): Promise<LinkRef[]> {
  const modules = (plan.modules ?? {}) as Record<string, { on?: boolean }>
  const campaignIds = Array.isArray(plan.campaignIds) ? (plan.campaignIds as unknown[]).map((c) => String(c ?? '')).filter(Boolean) : []
  const linked = (Array.isArray(plan.linkedRuleIds) ? plan.linkedRuleIds : []) as LinkRef[]
  const out: LinkRef[] = [], gone = new Set<string>()

  // AIAD.2 — sync the rules that already exist. A goal materialization provisions rules in
  // the richer SPW-proven `harvest_and_negate` shape (sources/destinations per scaffold, and
  // possibly SEVERAL per module for Strict-Control multi-product goals). For those, autonomy
  // sync means enabled/dryRun/control ONLY — overwriting their actions with this file's older
  // guessed shape would destroy the graduation destinations. Legacy links keep the old full
  // re-provision behaviour.
  for (const stored of linked) {
    let link: LinkRef = stored
    const want = moduleOn(modules, link.module)
    const wantEnabled = want && plan.autonomy !== 'OFF'
    try {
      const rule = await prisma.automationRule.findUnique({ where: { id: link.ruleId }, select: { id: true, actions: true, enabled: true, name: true } })
      if (!rule) { gone.add(link.ruleId); continue } // rule deleted → drop the link
      /**
       * CC-15 — a rule a PERSON switched off stays off. Told apart from the sync's own writes by `syncedEnabled`: found
       * OFF while the sync last left it ON (or never recorded a value, as on links made before this) means someone
       * switched it off in the Rules screen. The sync then leaves the rule alone — no enable, no dryRun, no actions —
       * and says so once in the plan's feed. Switching it on again in Rules hands it back to the plan.
       */
      // W4-12b — a rule switched on again since the goal's archive no longer carries the archive's mark.
      if (link.offBy && rule.enabled) link = { module: link.module, ruleId: link.ruleId, ...(link.syncedEnabled !== undefined ? { syncedEnabled: link.syncedEnabled } : {}), ...(link.personOff ? { personOff: true } : {}) }
      if (link.personOff) {
        if (!rule.enabled) { out.push(link); continue }
        link = { module: link.module, ruleId: link.ruleId }
      } else if (!rule.enabled && link.offBy === 'goal-archive') {
        // W4-12b — off since the goal's archive, whatever the sync last wrote: kept off like a person's off, said truly.
        if (wantEnabled) await noteOnce(plan.id, link.module, `"${rule.name}" was switched off when this plan's AI goal was archived. The plan leaves it off; switch it on in Rules to hand it back to the plan.`)
        out.push({ ...link, personOff: true })
        continue
      } else if (!rule.enabled && (wantEnabled ? link.syncedEnabled !== false : link.syncedEnabled === true)) {
        // Also seen when the plan goes off itself: the person's off must outlive it, or "on again" would undo it.
        if (wantEnabled) await noteOnce(plan.id, link.module, `"${rule.name}" was switched off in Rules. The plan leaves it off; switch it on in Rules to hand it back to the plan.`)
        out.push({ ...link, personOff: true })
        continue
      }
      const a0 = (Array.isArray(rule.actions) ? rule.actions[0] : null) as Record<string, unknown> | null
      if (a0?.type === 'harvest_and_negate') {
        const control = plan.autonomy === 'AUTO' ? 'automate' : 'manual'
        const actions = (rule.actions as Array<Record<string, unknown>>).map((a, i) => (i === 0 ? { ...a, control } : a))
        await prisma.automationRule.update({ where: { id: link.ruleId }, data: {
          enabled: wantEnabled, dryRun: plan.autonomy !== 'AUTO', actions: actions as never,
        } })
      } else {
        // CC-15 — the legacy shape is bound to the plan's campaigns by `campaignIds` (builderScopeCampaignIds); an
        // empty list binds it to none, so it proposes nothing. Said once rather than left to look armed.
        if (want && campaignIds.length === 0) {
          await noteOnce(plan.id, link.module, `This plan lists no campaigns, so its ${MODULE_WORD[link.module]} rule "${rule.name}" acts on none.`)
        }
        const cfg = ruleConfig(link.module, plan, campaignIds)
        await prisma.automationRule.update({ where: { id: link.ruleId }, data: want
          ? { enabled: cfg.enabled, dryRun: cfg.dryRun, conditions: cfg.conditions, actions: cfg.actions }
          : { enabled: false } })
      }
      out.push({ ...link, syncedEnabled: wantEnabled })
    } catch (e) {
      logger.warn('[autopilot] syncLinkedRules failed', { planId: plan.id, module: link.module, error: (e as Error).message })
      out.push(link)
    }
  }

  // Modules that are ON but have no linked rule at all → provision the legacy default shape
  // (pre-materialization plans, e.g. SP Super Wizard AI Control launches).
  const haveModule = new Set(out.map((l) => l.module)), missing: Array<'harvest' | 'negate'> = []
  for (const module of ['harvest', 'negate'] as const) {
    // A plan that is off gets no new rule: it would only stand there switched off.
    if (haveModule.has(module) || !moduleOn(modules, module) || plan.autonomy === 'OFF') continue
    /**
     * 🔴 CC-15 — never provision a rule for a plan with no campaigns. The SP Super Wizard read the launch answer's wrong
     * field, so its "AI Control" plans were created with `campaignIds: []`, and this created harvest and negative rules
     * that read every search term in the market. A rule meant for this plan's campaigns has nothing to act on here.
     */
    if (campaignIds.length === 0) {
      await noteOnce(plan.id, module, `No ${MODULE_WORD[module]} rule was created: this plan lists no campaigns.`)
      continue
    }
    missing.push(module)
  }
  if (missing.length) {
    try { out.push(...(await makeOnce(plan, missing, campaignIds, gone))) } catch (e) { logger.warn('[autopilot] syncLinkedRules create failed', { planId: plan.id, modules: missing, error: (e as Error).message }) }
  }
  return out
}

/**
 * The rules of a plan follow it at once when a person (or a request they approved) switches it off, or on again to "Ask me". The look
 * every 15 minutes runs only plans that are on, so it never switched the rules of a plan that went off: they kept asking, and one that
 * somebody had set on Auto kept blocking. Off: both rules off, back on Ask me underneath, and the open questions go away. "Ask me", also after
 * an off: both ask; one that a person had switched off in Rules stays off. A plan on Auto is left to its own look.
 */
export async function followPlan(planId: string): Promise<void> {
  const plan = await prisma.autopilotPlan.findUnique({ where: { id: planId } }), on = !!plan?.enabled && plan.autonomy !== 'OFF'
  if (!plan || (on && plan.autonomy === 'AUTO')) return
  const links = await syncLinkedRules({ ...plan, autonomy: on ? plan.autonomy : 'OFF' })
  await prisma.autopilotPlan.update({ where: { id: planId }, data: { linkedRuleIds: links as object } })
  // The dial of a rule stands above its dry run (ads-autonomy.ts): a person's Auto on it would outlive the off, and "Ask me" would not be true.
  if (links.length) await prisma.automationRule.updateMany({ where: { id: { in: links.map((l) => l.ruleId) }, autonomyLevel: 'AUTO' }, data: { autonomyLevel: 'PROPOSE', dryRun: true } })
  if (!on) await dropQuestions(planId, links.map((l) => l.ruleId), 'system:goal-off')
}
/**
 * The open questions of a plan and of its rules end: nobody can answer them any more, and a person can still read what was asked
 * (Suggestions, "Too old"). They are no answers, so the test before "Auto" does not count them. The copies of the rules' questions in the
 * feed of the plan go: the questions themselves stay with the rules.
 */
export async function dropQuestions(planId: string, ruleIds: readonly string[], by: string): Promise<void> {
  await prisma.autopilotDecision.updateMany({ where: { planId, status: 'PROPOSED', source: 'autopilot' }, data: { status: 'EXPIRED' } })
  await prisma.autopilotDecision.deleteMany({ where: { planId, status: 'PROPOSED' } })
  if (ruleIds.length) await prisma.adsRuleSuggestion.updateMany({ where: { ruleId: { in: [...ruleIds] }, status: 'pending' }, data: { status: 'expired', decidedAt: new Date(), decidedBy: by } })
}

/** Mirror the harvest/negate engine's pending suggestions into our feed (source='rule-setting'). */
export async function mirrorRuleDecisions(plan: PlanLike, links: LinkRef[]): Promise<number> {
  if (!links.length) return 0
  const ruleIds = links.map((l) => l.ruleId)
  const moduleByRule = new Map(links.map((l) => [l.ruleId, l.module]))
  try {
    const suggs = await prisma.adsRuleSuggestion.findMany({ where: { ruleId: { in: ruleIds }, status: 'pending' }, orderBy: { createdAt: 'desc' }, take: 200 })
    // refresh: drop our prior mirrored proposals, re-insert the current pending set.
    await prisma.autopilotDecision.deleteMany({ where: { planId: plan.id, source: 'rule-setting', status: 'PROPOSED' } })
    if (!suggs.length) return 0
    await prisma.autopilotDecision.createMany({
      data: suggs.map((s) => {
        const module = (moduleByRule.get(s.ruleId) ?? 'harvest') as 'harvest' | 'negate'
        return {
          planId: plan.id, cycle: 'slow', module, campaignId: s.entityType === 'CAMPAIGN' ? s.entityId : null,
          action: module === 'harvest' ? 'HARVEST' : 'NEGATE',
          after: s.proposedAction as object,
          reason: `${s.entityName ?? s.entityId}${s.trigger ? ` · ${s.trigger}` : ''}`,
          status: 'PROPOSED', source: 'rule-setting', executionId: s.executionId ?? null,
        }
      }),
    })
    return suggs.length
  } catch (e) {
    logger.warn('[autopilot] mirrorRuleDecisions failed', { planId: plan.id, error: (e as Error).message })
    return 0
  }
}
