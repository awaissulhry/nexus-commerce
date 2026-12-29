/**
 * AG.1 — AI Advertising "Product Goal" service (Helium 10-style). Persists goals
 * created in the AI Goal builder and lists them for the AI Advertising dashboard.
 * DB-only / sandbox: creating a goal does NOT push to Amazon (P8 write gate). The
 * goal config is the source of truth; campaign materialization is a later phase.
 */
import { limitsInForce } from './autopilot/presets.js'
import prisma from '../../db.js'

// AIAD.4 — the five-strategy superset (Perpetua has 4, H10 has 3): each maps to a
// Conductor goal preset in ai-goal-materialize.service.ts.
export type AiTarget = 'IMPRESSION' | 'SALES' | 'ROAS' | 'LIQUIDATE' | 'RANK'
export type BudgetMode = 'STRICT' | 'SHARED'

export interface GoalProduct {
  productId?: string
  asin?: string
  sku?: string
  name?: string
  imageUrl?: string | null
  lqs?: number
  budgetCents?: number | null // per-product daily budget (Strict Control mode)
}
export interface ProductGoalInput {
  name: string
  aiTarget: AiTarget
  budgetMode: BudgetMode
  advancedAllocation?: boolean
  totalBudgetCents?: number | null
  products: GoalProduct[]
  seedKeywords?: string[]
  excludeKeywords?: string[]
  productTargets?: string[]
  excludeAsins?: string[]
  marketplace?: string | null
  portfolioId?: string | null
  // AIAD.4 — strategy dials; null = conductor defaults (30% / 5¢ / €3).
  targetAcosPct?: number | null
  bidMinCents?: number | null
  bidMaxCents?: number | null
}

// Amazon's minimum daily budget is ~1 unit of the account currency.
const MIN_DAILY_BUDGET_CENTS = 100

const clean = (a?: string[]) => Array.from(new Set((a ?? []).map((s) => String(s).trim()).filter(Boolean)))

/** Validate + persist a product goal. Throws ValidationError (caller → 400). */
export async function createProductGoal(input: ProductGoalInput) {
  const name = (input?.name ?? '').trim()
  if (!name) throw new ValidationError('Goal name is required')

  const products = Array.isArray(input?.products) ? input.products : []
  if (products.length === 0) throw new ValidationError('Add at least one product')

  // CC-29 / CC-5 — a goal launches in one market, never a guessed one (materialize used to default to IT), and never
  // with a portfolio Amazon does not know.
  const marketplace = (input?.marketplace ?? '').trim()
  if (!marketplace) throw new ValidationError('Pick the Amazon marketplace for this goal')
  if ((input?.portfolioId ?? '').startsWith('local-pf-')) {
    throw new ValidationError('This portfolio exists only in Nexus (it was created while Amazon writes were closed), so Amazon would refuse the campaigns. Pick a portfolio that exists on Amazon, or no portfolio.')
  }

  const aiTarget: AiTarget = (['IMPRESSION', 'SALES', 'ROAS', 'LIQUIDATE', 'RANK'] as const).includes(input?.aiTarget) ? input.aiTarget : 'SALES'
  const budgetMode: BudgetMode = input?.budgetMode === 'SHARED' ? 'SHARED' : 'STRICT'
  const intOrNull = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null }
  const targetAcosPct = intOrNull(input?.targetAcosPct, 5, 300)
  const bidMinCents = intOrNull(input?.bidMinCents, 5, 10_000)
  const bidMaxCents = intOrNull(input?.bidMaxCents, 10, 20_000)

  let totalBudgetCents: number | null = null
  if (budgetMode === 'SHARED') {
    totalBudgetCents = Math.round(Number(input?.totalBudgetCents) || 0)
    if (totalBudgetCents < MIN_DAILY_BUDGET_CENTS) throw new ValidationError('Enter a total budget of at least €1.00')
  } else {
    for (const p of products) {
      const b = Math.round(Number(p?.budgetCents) || 0)
      if (b < MIN_DAILY_BUDGET_CENTS) throw new ValidationError('Each product needs a daily budget of at least €1.00')
    }
  }

  const normProducts: GoalProduct[] = products.map((p) => ({
    productId: p.productId, asin: p.asin, sku: p.sku, name: p.name, imageUrl: p.imageUrl ?? null,
    lqs: typeof p.lqs === 'number' ? p.lqs : undefined,
    budgetCents: budgetMode === 'STRICT' ? Math.round(Number(p.budgetCents) || 0) : null,
  }))

  return prisma.adProductGoal.create({
    data: {
      name, aiTarget, budgetMode,
      advancedAllocation: budgetMode === 'STRICT' ? !!input.advancedAllocation : false,
      totalBudgetCents,
      products: normProducts as never,
      seedKeywords: clean(input.seedKeywords),
      excludeKeywords: clean(input.excludeKeywords),
      productTargets: clean(input.productTargets),
      excludeAsins: clean(input.excludeAsins),
      status: 'ACTIVE',
      marketplace,
      portfolioId: (input.portfolioId ?? '').trim() || null,
      targetAcosPct,
      bidMinCents,
      bidMaxCents: bidMaxCents != null && bidMinCents != null && bidMaxCents <= bidMinCents ? null : bidMaxCents,
    },
  })
}

export interface GoalChange { name?: unknown; aiTarget?: unknown; targetAcosPct?: unknown; bidMinCents?: unknown; bidMaxCents?: unknown; mode?: unknown }
/**
 * What a person changes in a goal that runs: its name, what they want, the target and the limits of the bids, and whether it
 * asks them. The goal and its plan change together, by the rule a launch sets the plan by (planGoalScaffold), and only in what the
 * person changed: the plan has limits of its own address, and a new name must not write the old ones back. The money of the
 * plan and its campaigns stay as they are, and its two rules follow its mode (followPlan). Nothing goes to Amazon. "By itself" is not opened here: a plan that
 * runs like that keeps it when no mode is asked.
 */
export async function changeProductGoal(id: string, b: GoalChange) {
  const g = await prisma.adProductGoal.findFirst({ where: { id, status: { not: 'ARCHIVED' } } })
  if (!g) return null
  const { planGoalScaffold } = await import('./ai-goal-materialize.service.js')
  const plan = g.planId ? await prisma.autopilotPlan.findUnique({ where: { id: g.planId } }) : null
  // What was not sent stays as it works now, at the plan; the goal takes that over, so both say the same after it.
  const at = limitsInForce(g, plan?.guardrails)
  const has = (k: keyof GoalChange) => b[k] !== undefined, int = (k: 'targetAcosPct' | 'bidMinCents' | 'bidMaxCents', lo: number, hi: number, was: number | null): number | null => {
    if (!has(k)) return was
    if (b[k] === null) return null
    const n = Math.round(Number(b[k]))
    if (!Number.isFinite(n) || n < lo || n > hi) throw new ValidationError(`${k} is a number from ${lo} to ${hi}`)
    return n
  }
  const name = has('name') ? String(b.name ?? '').trim() : g.name
  if (!name) throw new ValidationError('Goal name is required')
  if (has('aiTarget') && !(['IMPRESSION', 'SALES', 'ROAS', 'LIQUIDATE', 'RANK'] as unknown[]).includes(b.aiTarget)) throw new ValidationError('aiTarget is not one of the five')
  if (has('mode') && b.mode !== 'OFF' && b.mode !== 'SUGGEST') throw new ValidationError('mode is OFF or SUGGEST')
  const next = { name, aiTarget: has('aiTarget') ? String(b.aiTarget) : g.aiTarget, targetAcosPct: int('targetAcosPct', 5, 300, at.targetAcosPct), bidMinCents: int('bidMinCents', 5, 10_000, at.bidMinCents), bidMaxCents: int('bidMaxCents', 10, 20_000, at.bidMaxCents) }
  if (next.bidMinCents != null && next.bidMaxCents != null && next.bidMaxCents <= next.bidMinCents) throw new ValidationError('The highest bid has to be over the lowest one')
  // What the person sent, and nothing else of the plan.
  const s = plan ? planGoalScaffold({ ...g, ...next, products: (Array.isArray(g.products) ? g.products : []) as unknown as GoalProduct[] }) : null, to = s?.guardrails
  const limits = { ...((plan?.guardrails ?? {}) as Record<string, unknown>), ...(to ? { ...(has('targetAcosPct') ? { targetAcosPct: to.targetAcosPct } : {}), ...(has('bidMinCents') ? { bidMinCents: to.bidMinCents } : {}), ...(has('bidMaxCents') ? { bidMaxCents: to.bidMaxCents } : {}), ...(has('aiTarget') ? { rampPct: to.rampPct } : {}) } : {}) }
  const own = { ...(has('name') ? { name } : {}), ...(s && has('aiTarget') ? { goal: s.planGoal } : {}) }
  if ((has('bidMinCents') || has('bidMaxCents')) && Number(limits.bidMaxCents) <= Number(limits.bidMinCents)) throw new ValidationError(`The highest bid has to be over the lowest one: this goal works with ${(Number(limits.bidMinCents) / 100).toFixed(2)} and ${(Number(limits.bidMaxCents) / 100).toFixed(2)} then`)
  const goal = await prisma.adProductGoal.update({ where: { id }, data: next })
  if (!plan || !s) return { goal, plan: null }
  // "Ask me" also ends an off that was set at the plan itself (`enabled`), or the goal would stay off and say it asks.
  const saved = await prisma.autopilotPlan.update({ where: { id: plan.id }, data: { ...own, guardrails: limits as object, ...(has('mode') ? { autonomy: String(b.mode), ...(b.mode === 'SUGGEST' ? { enabled: true } : {}) } : {}) } })
  if (has('mode')) await (await import('./autopilot/coordination.js')).followPlan(plan.id)
  return { goal, plan: saved }
}

/** List goals for the dashboard "Goals" table (newest first, non-archived). */
export async function listProductGoals(opts?: { marketplace?: string | null }) {
  const where: { status: { not: string }; marketplace?: string } = { status: { not: 'ARCHIVED' } }
  if (opts?.marketplace) where.marketplace = opts.marketplace
  const goals = await prisma.adProductGoal.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 })
  // AIAD.2 — the "AI Control" column reads the linked AutopilotPlan's autonomy, not a copy.
  const planIds = goals.map((g) => g.planId).filter((x): x is string => !!x)
  const plans = planIds.length
    ? await prisma.autopilotPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, autonomy: true, enabled: true, lastEvaluatedAt: true } })
    : []
  const planById = new Map(plans.map((p) => [p.id, p]))
  return goals.map((g) => {
    const products = Array.isArray(g.products) ? (g.products as unknown as GoalProduct[]) : []
    const dailyBudgetCents = g.budgetMode === 'SHARED'
      ? (g.totalBudgetCents ?? 0)
      : products.reduce((a, p) => a + (Number(p.budgetCents) || 0), 0)
    const plan = g.planId ? planById.get(g.planId) : undefined
    return {
      id: g.id, name: g.name, aiTarget: g.aiTarget, budgetMode: g.budgetMode,
      advancedAllocation: g.advancedAllocation, status: g.status, marketplace: g.marketplace,
      productCount: products.length, dailyBudgetCents,
      seedKeywords: g.seedKeywords, excludeKeywords: g.excludeKeywords,
      products, startDate: g.createdAt, createdAt: g.createdAt,
      materializedAt: g.materializedAt, planId: g.planId,
      campaignCount: Array.isArray(g.campaignIds) ? (g.campaignIds as unknown[]).length : 0,
      aiControl: plan ? (plan.enabled ? plan.autonomy : 'OFF') : null,
    }
  })
}

/**
 * AIAD.0 — per-goal + account-level performance rollup for the AI Advertising dashboard.
 * Aggregates AmazonAdsDailyPerformance (CAMPAIGN grain) over each goal's materialized
 * campaigns. Goals without campaigns simply don't appear in `goals` — the dashboard shows
 * them as "not launched" rather than faking zeros. Dates are UTC day keys (YYYY-MM-DD).
 */
export async function productGoalSummary(opts?: { start?: string; end?: string; marketplace?: string | null }) {
  const where: { status: { not: string }; marketplace?: string } = { status: { not: 'ARCHIVED' } }
  if (opts?.marketplace) where.marketplace = opts.marketplace
  const goals = await prisma.adProductGoal.findMany({ where, select: { id: true, budgetMode: true, totalBudgetCents: true, products: true, campaignIds: true, planId: true } })
  const idsByGoal = new Map<string, string[]>()
  for (const g of goals) {
    const refs = Array.isArray(g.campaignIds) ? (g.campaignIds as Array<{ id?: string }>) : []
    const ids = refs.map((r) => String(r?.id ?? '')).filter(Boolean)
    if (ids.length) idsByGoal.set(g.id, ids)
  }
  const allIds = Array.from(new Set(Array.from(idsByGoal.values()).flat()))
  const parseDay = (s?: string) => {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
    const d = new Date(`${s}T00:00:00Z`)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const end = parseDay(opts?.end) ?? new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')
  const start = parseDay(opts?.start) ?? new Date(end.getTime() - 29 * 86_400_000)
  const empty = { spendCents: 0, salesCents: 0, orders: 0, acosPct: null as number | null }
  if (!allIds.length) return { goals: [], series: [], totals: empty, prevTotals: empty }

  // AIAD.3 — KPI deltas: the same-length window immediately before `start`.
  const prevEnd = new Date(start.getTime() - 86_400_000)
  const prevStart = new Date(prevEnd.getTime() - (end.getTime() - start.getTime()))
  // AIAD.3 — "Proposals" per goal: PROPOSED AutopilotDecision rows on the goal's plan
  // (includes the mirrored harvest/negate suggestions via coordination.mirrorRuleDecisions).
  const planIds = goals.map((g) => g.planId).filter((x): x is string => !!x)
  const [rows, prevRows, pendingByPlan] = await Promise.all([
    prisma.amazonAdsDailyPerformance.groupBy({
      by: ['localEntityId', 'date'],
      where: { entityType: 'CAMPAIGN', localEntityId: { in: allIds }, date: { gte: start, lte: end } },
      _sum: { costMicros: true, sales7dCents: true, clicks: true, orders7d: true, impressions: true },
    }),
    prisma.amazonAdsDailyPerformance.groupBy({
      by: ['entityType'],
      where: { entityType: 'CAMPAIGN', localEntityId: { in: allIds }, date: { gte: prevStart, lte: prevEnd } },
      _sum: { costMicros: true, sales7dCents: true, orders7d: true },
    }),
    planIds.length
      ? prisma.autopilotDecision.groupBy({ by: ['planId'], where: { planId: { in: planIds }, status: 'PROPOSED' }, _count: { _all: true } })
      : Promise.resolve([] as Array<{ planId: string; _count: { _all: number } }>),
  ])
  type Acc = { spendCents: number; salesCents: number; orders: number; clicks: number; impressions: number }
  const blank = (): Acc => ({ spendCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0 })
  const goalOfCampaign = new Map<string, string>()
  for (const [gid, ids] of idsByGoal) for (const id of ids) goalOfCampaign.set(id, gid)

  const byGoal = new Map<string, Acc>()
  const byGoalDay = new Map<string, Map<string, number>>() // goalId → day → spendCents (utilization)
  const byDay = new Map<string, Acc>()
  for (const r of rows) {
    const gid = r.localEntityId ? goalOfCampaign.get(r.localEntityId) : undefined
    if (!gid) continue
    const day = r.date.toISOString().slice(0, 10)
    const spendCents = Math.round(Number(r._sum.costMicros ?? 0n) / 10_000)
    const add = (a: Acc) => {
      a.spendCents += spendCents
      a.salesCents += r._sum.sales7dCents ?? 0
      a.orders += r._sum.orders7d ?? 0
      a.clicks += r._sum.clicks ?? 0
      a.impressions += r._sum.impressions ?? 0
    }
    add(byGoal.get(gid) ?? byGoal.set(gid, blank()).get(gid)!)
    add(byDay.get(day) ?? byDay.set(day, blank()).get(day)!)
    const gd = byGoalDay.get(gid) ?? byGoalDay.set(gid, new Map()).get(gid)!
    gd.set(day, (gd.get(day) ?? 0) + spendCents)
  }

  const acos = (spend: number, sales: number) => (sales > 0 ? Math.round((spend / sales) * 10_000) / 100 : null)
  const pendingOfPlan = new Map(pendingByPlan.map((p) => [p.planId, p._count._all]))
  const goalRows = goals.filter((g) => idsByGoal.has(g.id)).map((g) => {
    const a = byGoal.get(g.id) ?? blank()
    const products = Array.isArray(g.products) ? (g.products as unknown as GoalProduct[]) : []
    const dailyBudgetCents = g.budgetMode === 'SHARED' ? (g.totalBudgetCents ?? 0) : products.reduce((n, p) => n + (Number(p.budgetCents) || 0), 0)
    // Utilization from the most recent day that has data (report ingest lags D-0/D-1).
    const days = byGoalDay.get(g.id)
    const utilizationDate = days ? Array.from(days.keys()).sort().pop() ?? null : null
    const utilSpend = utilizationDate ? days!.get(utilizationDate)! : null
    return {
      goalId: g.id, ...a, acosPct: acos(a.spendCents, a.salesCents),
      utilizationPct: utilSpend != null && dailyBudgetCents > 0 ? Math.round((utilSpend / dailyBudgetCents) * 1000) / 10 : null,
      utilizationDate,
      pendingProposals: g.planId ? (pendingOfPlan.get(g.planId) ?? 0) : 0,
    }
  })
  const series = Array.from(byDay.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, a]) => ({
    date, spendCents: a.spendCents, salesCents: a.salesCents, orders: a.orders, acosPct: acos(a.spendCents, a.salesCents),
  }))
  const t = blank()
  for (const a of byDay.values()) { t.spendCents += a.spendCents; t.salesCents += a.salesCents; t.orders += a.orders; t.clicks += a.clicks; t.impressions += a.impressions }
  const p = prevRows[0]?._sum
  const prevSpend = Math.round(Number(p?.costMicros ?? 0n) / 10_000)
  const prevSales = p?.sales7dCents ?? 0
  return {
    goals: goalRows, series,
    totals: { spendCents: t.spendCents, salesCents: t.salesCents, orders: t.orders, acosPct: acos(t.spendCents, t.salesCents) },
    prevTotals: { spendCents: prevSpend, salesCents: prevSales, orders: p?.orders7d ?? 0, acosPct: acos(prevSpend, prevSales) },
  }
}

/**
 * AIAD.3 — one goal, fully resolved for the drawer: config + the scaffold campaigns (joined
 * with their live Campaign rows, in scaffold-role order) + the driving plan + pending count.
 */
export async function getProductGoalDetail(id: string) {
  const g = await prisma.adProductGoal.findUnique({ where: { id } })
  if (!g) return null
  const refs = Array.isArray(g.campaignIds) ? (g.campaignIds as Array<{ id?: string; role?: string; label?: string }>) : []
  const ids = refs.map((r) => String(r?.id ?? '')).filter(Boolean)
  const campaigns = ids.length
    ? await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, status: true, dailyBudget: true, marketplace: true, liveBidWritesEnabled: true, externalCampaignId: true } })
    : []
  const byId = new Map(campaigns.map((c) => [c.id, c]))
  const campaignsOut = refs.flatMap((r) => {
    const c = r?.id ? byId.get(String(r.id)) : undefined
    if (!c) return []
    return [{
      id: c.id, role: String(r.role ?? ''), name: c.name, status: c.status,
      dailyBudgetCents: Math.round(Number(c.dailyBudget) * 100), marketplace: c.marketplace,
      live: !!c.liveBidWritesEnabled, onAmazon: !!c.externalCampaignId,
    }]
  })
  const plan = g.planId
    ? await prisma.autopilotPlan.findUnique({ where: { id: g.planId }, select: { id: true, goal: true, autonomy: true, enabled: true, stage: true, lastEvaluatedAt: true, lastDecisionAt: true, guardrails: true } })
    : null
  const pendingProposals = g.planId
    ? await prisma.autopilotDecision.count({ where: { planId: g.planId, status: 'PROPOSED' } })
    : 0

  // AIAD.4 — drawer depth: a 30-day daily series for the goal + per-campaign totals, so the
  // drawer can show the goal's own chart and the discovery-vs-performance split per role.
  const end = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')
  const start = new Date(end.getTime() - 29 * 86_400_000)
  const rows = ids.length
    ? await prisma.amazonAdsDailyPerformance.groupBy({
        by: ['localEntityId', 'date'],
        where: { entityType: 'CAMPAIGN', localEntityId: { in: ids }, date: { gte: start, lte: end } },
        _sum: { costMicros: true, sales7dCents: true, clicks: true, orders7d: true },
      })
    : []
  const acos = (spend: number, sales: number) => (sales > 0 ? Math.round((spend / sales) * 10_000) / 100 : null)
  const byDay = new Map<string, { spendCents: number; salesCents: number; orders: number }>()
  const byCampaign = new Map<string, { spendCents: number; salesCents: number; orders: number; clicks: number }>()
  for (const r of rows) {
    if (!r.localEntityId) continue
    const spendCents = Math.round(Number(r._sum.costMicros ?? 0n) / 10_000)
    const day = r.date.toISOString().slice(0, 10)
    const d = byDay.get(day) ?? byDay.set(day, { spendCents: 0, salesCents: 0, orders: 0 }).get(day)!
    d.spendCents += spendCents; d.salesCents += r._sum.sales7dCents ?? 0; d.orders += r._sum.orders7d ?? 0
    const c = byCampaign.get(r.localEntityId) ?? byCampaign.set(r.localEntityId, { spendCents: 0, salesCents: 0, orders: 0, clicks: 0 }).get(r.localEntityId)!
    c.spendCents += spendCents; c.salesCents += r._sum.sales7dCents ?? 0; c.orders += r._sum.orders7d ?? 0; c.clicks += r._sum.clicks ?? 0
  }
  const series = Array.from(byDay.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({
    date, spendCents: d.spendCents, salesCents: d.salesCents, orders: d.orders, acosPct: acos(d.spendCents, d.salesCents),
  }))
  const campaignsWithPerf = campaignsOut.map((c) => {
    const p = byCampaign.get(c.id)
    return { ...c, perf: p ? { ...p, acosPct: acos(p.spendCents, p.salesCents) } : null }
  })
  // The limits it works with, as the page of goals says them (goals/page.ts).
  return { goal: { ...g, ...limitsInForce(g, plan?.guardrails) }, campaigns: campaignsWithPerf, plan, pendingProposals, series }
}

/** B-2 — the campaigns a goal names (its launched scaffold, in order) and its plan: create-ai-goal-campaigns reads its goal back. */
export async function goalCampaignRefs(id: string): Promise<{ planId: string | null; refs: Array<{ id: string; role: string | null }> } | null> {
  const g = await prisma.adProductGoal.findUnique({ where: { id }, select: { campaignIds: true, planId: true } })
  if (!g) return null
  const refs = (Array.isArray(g.campaignIds) ? g.campaignIds : []) as Array<{ id?: unknown; role?: unknown }>
  return { planId: g.planId, refs: refs.flatMap((r) => (r?.id ? [{ id: String(r.id), role: r.role ? String(r.role) : null }] : [])) }
}

/**
 * B-2 — the undo of Claude's goal (its campaigns archived): the goal archived as every archive is (archiveProductGoal),
 * its AutopilotPlan disabled and the plan's rules switched off.
 */
export async function retireProductGoal(id: string): Promise<void> {
  await archiveProductGoal(id)
}

/**
 * B-2 — the live campaigns of a market that already buy one of these keywords (any match type, case-insensitive), with
 * what their ad group advertises (ASIN, SKU and product, so a product advertised by SKU only is still recognised).
 */
export async function keywordBuyers(market: string, keywords: readonly string[]): Promise<Array<{
  keyword: string; campaignId: string; campaign: string; products: Array<{ asin: string | null; sku: string | null; productId: string | null }>
}>> {
  if (!keywords.length) return []
  const rows = await prisma.adTarget.findMany({
    where: {
      kind: 'KEYWORD', isNegative: false, status: { not: 'ARCHIVED' }, orphanedAt: null,
      OR: keywords.map((k) => ({ expressionValue: { equals: k, mode: 'insensitive' as const } })),
      adGroup: { campaign: { marketplace: market, status: { not: 'ARCHIVED' } } },
    },
    take: 2000,
    select: {
      expressionValue: true,
      adGroup: { select: {
        campaign: { select: { id: true, name: true } },
        productAds: { where: { status: { not: 'ARCHIVED' } }, select: { asin: true, sku: true, productId: true } },
      } },
    },
  })
  return rows.flatMap((r) => (r.adGroup?.campaign
    ? [{ keyword: r.expressionValue, campaignId: r.adGroup.campaign.id, campaign: r.adGroup.campaign.name, products: r.adGroup.productAds }]
    : []))
}

/**
 * An AI goal archived, the one place it is done: the goal archived, its AutopilotPlan disabled and the plan's rules
 * switched off, whatever a person switched on meanwhile — an archived goal leaves nothing proposing (B-2). The AI
 * Advertising screen's Archive (POST /advertising/ai-goals/:id/archive), create-ai-goal-campaigns (a goal it saved and
 * could not launch) and that tool's undo (retireProductGoal) all come here. W4-12b — it set only the goal's status, so
 * the screen's Archive left the goal's plan running. A plan that is gone is not an error. A plan switched on again
 * later keeps these rules off (and says the archive did it) until a person switches them on in Rules.
 */
export async function archiveProductGoal(id: string) {
  const goal = await prisma.adProductGoal.update({ where: { id }, data: { status: 'ARCHIVED' } })
  const plan = goal.planId ? await prisma.autopilotPlan.findUnique({ where: { id: goal.planId }, select: { id: true, linkedRuleIds: true } }) : null
  if (!plan) return goal
  // Each link remembers that the archive switched its rule off (coordination.ts `offBy`), so a plan switched on again
  // keeps the rule off and says why, instead of saying a person switched it off in Rules.
  const links = (Array.isArray(plan.linkedRuleIds) ? plan.linkedRuleIds : []) as Array<Record<string, unknown>>
  const ruleIds = links.map((l) => String(l?.ruleId ?? '')).filter(Boolean)
  await prisma.autopilotPlan.update({
    where: { id: plan.id },
    data: { enabled: false, ...(links.length ? { linkedRuleIds: links.map((l) => ({ ...l, offBy: 'goal-archive' })) as never } : {}) },
  })
  if (ruleIds.length) await prisma.automationRule.updateMany({ where: { id: { in: ruleIds } }, data: { enabled: false } })
  // Nobody answers for a goal that is gone: its open questions were counted for ever.
  await (await import('./autopilot/coordination.js')).dropQuestions(plan.id, ruleIds, 'system:archived')
  return goal
}

/**
 * An archived goal comes back, switched off: nothing works before a person says so. The mark of the archive leaves its two rules, so
 * "Ask me" switches them on with the goal; one that a person had switched off keeps its off. Null: it is not in the archive.
 */
export async function restoreProductGoal(id: string) {
  const g = await prisma.adProductGoal.findFirst({ where: { id, status: 'ARCHIVED' } })
  if (!g) return null
  const goal = await prisma.adProductGoal.update({ where: { id }, data: { status: 'ACTIVE' } }), plan = g.planId ? await prisma.autopilotPlan.findUnique({ where: { id: g.planId }, select: { id: true, linkedRuleIds: true } }) : null
  if (!plan) return goal
  const links = (Array.isArray(plan.linkedRuleIds) ? plan.linkedRuleIds : []) as Array<Record<string, unknown>>
  await prisma.autopilotPlan.update({ where: { id: plan.id }, data: { enabled: true, autonomy: 'OFF', linkedRuleIds: links.map(({ offBy: _, ...l }) => ({ ...l, syncedEnabled: l.personOff ? l.syncedEnabled : false })) as never } })
  await (await import('./autopilot/coordination.js')).followPlan(plan.id)
  return goal
}

export class ValidationError extends Error {}
