/**
 * AIAD — AI Advertising routes: goal materialization + the dashboard metrics rollup.
 * 🔴 A NEW FILE, not `advertising.routes.ts`, on purpose (same reason as
 * keyword-actions.routes.ts): that file carries a parallel session's uncommitted work,
 * and these routes must be committable on their own.
 */
import { shownIn, changedWithoutAmounts } from '../services/advertising/yes-shown.js'
import { inPersonsWindow, stopFields, pressHooks } from '../services/advertising/person-window.js'
import { stopWindowOf } from '../services/advertising/stop-window.js'
import { makersMoney } from '../services/advertising/makers/money.js'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FIELDS } from '@nexus/shared/permissions'
import { financialPayloadCopy } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { answer, DAY, rightsOf } from './advertising-manager.routes.js'

const NO_PERMISSIONS: ResolvedPermissions = { isOwner: false, permissions: new Set() }
const SPEND = ['spendCents', 'acosPct', 'budgetCents', 'nowCents', 'goalCents', 'minBidCents', 'maxBidCents', 'dayLimitCents']
export const GOALS_MONEY: Readonly<Record<string, string>> = Object.fromEntries([...SPEND.map((k) => [k, FIELDS.financialsAdspendView]), ['salesCents', FIELDS.financialsRevenueView], ...['earns', 'earnsTax', 'earnedCents'].map((k) => [k, FIELDS.financialsMarginsView])])
/** The page as this person may read it. */
function mine<T>(request: FastifyRequest, payload: T): T {
  if (process.env.NEXUS_RBAC_MODE !== 'enforce' && process.env.NEXUS_WORKSPACES_ENABLED !== '1') return payload
  return financialPayloadCopy(payload, request.__rbacResolved ?? NO_PERMISSIONS, GOALS_MONEY)
}
const MARKETS = z.string().max(400).optional().transform((x) => { const all = (x ?? '').toUpperCase().split(',').map((m) => m.trim()).filter(Boolean); return all.length ? all : null })

const advertisingAiRoutes: FastifyPluginAsync = async (fastify) => {
  /** Money is taken out for a person who may not see it (makers/money.ts). */
  const MONEY = { preSerialization: makersMoney() }, TOTALS = { preSerialization: makersMoney(['acosPct']) }
  /** Ideas for a goal are bids and budgets by names of their own; a question of a goal is a bid or a budget in `cents`. */
  const IDEAS = { preSerialization: makersMoney(['acosPct', 'suggestedBidCents', 'lowCents', 'highCents', 'autoBaseCents', 'bidCentsByKeyword']) }, ASKED = { preSerialization: makersMoney(['cents']) }, GOAL = { preSerialization: makersMoney(['targetAcosPct', 'acosPct', 'maxBidCents']) }
  pressHooks(fastify) // person-window.ts: one press, one time, one id
  // AIAD.0 — per-goal + account-level performance rollup for the AI Advertising dashboard.
  fastify.get('/advertising/ai-goals/summary', TOTALS, async (request, reply) => {
    const q = request.query as { start?: string; end?: string; marketplace?: string }
    const { productGoalSummary } = await import('../services/advertising/ai-product-goal.service.js')
    reply.header('Cache-Control', 'private, max-age=60')
    return productGoalSummary({ start: q.start, end: q.end, marketplace: q.marketplace ?? null })
  })

  // The page AI Advertising (goals/page.ts): every goal, the plans without a goal, their numbers and days; and the archive with its way back.
  fastify.get('/advertising/ai-goals/page', async (request, reply) => answer(reply, z.object({ from: DAY, to: DAY, markets: MARKETS }).refine((q) => q.from <= q.to, 'from is before to'), request.query, async (q) => mine(request, await (await import('../services/advertising/goals/page.js')).readGoals(q))))
  fastify.get('/advertising/ai-goals/archived', async (request, reply) => answer(reply, z.object({ markets: MARKETS }), request.query, async (q) => ({ items: await (await import('../services/advertising/goals/page.js')).goneGoals(q.markets) })))
  fastify.post('/advertising/ai-goals/:id/restore', async (request, reply) => {
    const goal = await (await import('../services/advertising/ai-product-goal.service.js')).restoreProductGoal((request.params as { id: string }).id)
    return goal ? { ok: true, goal } : reply.code(404).send({ ok: false, error: 'This goal is not in the archive.' })
  })

  // AIAD.4 — evidence for the builder: real converting terms (with metrics + starting bids)
  // and history-backed budget ranges for the selected ASINs.
  fastify.get('/advertising/ai-goals/suggest', IDEAS, async (request, reply) => {
    const q = request.query as { asins?: string; marketplace?: string; limit?: string }
    const { suggestForGoal } = await import('../services/advertising/ai-goal-suggest.service.js')
    reply.header('Cache-Control', 'private, max-age=120')
    return suggestForGoal({
      asins: (q.asins ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      marketplace: q.marketplace ?? null,
      limit: q.limit ? Number(q.limit) : undefined,
    })
  })

  // AIAD.4 — "what will be built": the pure scaffold plan for a builder payload. No writes —
  // materialize executes this same plan (same bid evidence), so the preview cannot drift.
  fastify.post('/advertising/ai-goals/preview', MONEY, async (request, reply) => {
    const { planGoalScaffold, MaterializeError } = await import('../services/advertising/ai-goal-materialize.service.js')
    const { resolveGoalBids } = await import('../services/advertising/ai-goal-suggest.service.js')
    const { goalLaunchPlan, launchChecks } = await import('../services/advertising/ads-launch-checks.service.js')
    const body = (request.body ?? {}) as { seedKeywords?: string[]; marketplace?: string | null; portfolioId?: string | null; budgetMode?: string; products?: unknown }
    try {
      const bidOpts = await resolveGoalBids(body.seedKeywords ?? [], body.marketplace, { portfolioId: body.portfolioId, budgetMode: body.budgetMode ?? '', products: body.products })
      const scaffold = planGoalScaffold(request.body as never, bidOpts)
      // CC-13 / CC-14 — what would stop the launch (refusals) and what only warns (his bid policies, spend ceilings).
      const checks = await launchChecks(goalLaunchPlan(scaffold, body.portfolioId))
      return { ok: true, scaffold, checks }
    } catch (e) {
      if (e instanceof MaterializeError) { reply.status(e.statusCode); return { ok: false, error: e.message } }
      request.log.error({ err: e }, '[AIAD] a goal could not be planned')
      reply.status(500); return { ok: false, error: 'Nexus could not plan this goal now. Try again in a minute.' }
    }
  })

  // AIAD.3 — one goal fully resolved for the drawer (config + campaigns by role + plan).
  fastify.get('/advertising/ai-goals/:id', GOAL, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { getProductGoalDetail } = await import('../services/advertising/ai-product-goal.service.js')
    const detail = await getProductGoalDetail(id)
    if (!detail) { reply.status(404); return { error: 'not found' } }
    reply.header('Cache-Control', 'private, max-age=15')
    return detail
  })

  // What a person changes in a goal that is there: the goal and its plan together. Nothing goes to Amazon.
  fastify.patch('/advertising/ai-goals/:id', MONEY, async (request, reply) => {
    const { changeProductGoal, ValidationError } = await import('../services/advertising/ai-product-goal.service.js')
    try {
      const changed = await changeProductGoal((request.params as { id: string }).id, (request.body ?? {}) as object)
      if (!changed) { reply.status(404); return { ok: false, error: 'This goal is not there any more.' } }
      return { ok: true, ...changed }
    } catch (e) {
      if (e instanceof ValidationError) { reply.status(400); return { ok: false, error: e.message } }
      throw e
    }
  })

  // AIAD.1 — materialize a goal: campaign scaffold + harvest/negate rules + AutopilotPlan.
  fastify.post('/advertising/ai-goals/:id/materialize', MONEY, async (request, reply) => {
    const { id } = request.params as { id: string }
    // CC-28 — the signed-in person (auth sets `authUser`); the header only without one. The web never sent the header,
    // so a goal's campaigns and rules carried no author.
    const raw = request.headers['x-actor-id']
    const signedIn = (request as { authUser?: { id?: string } }).authUser?.id
    const userId = signedIn ? `user:${signedIn}` : typeof raw === 'string' && raw.length > 0 ? `user:${raw}` : undefined
    const { MaterializeError } = await import('../services/advertising/ai-goal-materialize.service.js')
    const { launchGoal } = await import('../services/advertising/makers/launch.js')
    try {
      const result = await launchGoal(id, userId, (request.body as { startAt?: unknown } | null)?.startAt)
      // W2-A (CC-2) — `ok` only when every campaign of the scaffold is live on Amazon; `launch` says what each one did.
      const { describeLaunch } = await import('../services/advertising/launch-outcome.js')
      return { ...result, ok: result.launch.ok, ...(result.launch.ok ? {} : { error: describeLaunch(result.launch) }) }
    } catch (e) {
      if (e instanceof MaterializeError) { reply.status(e.statusCode); return { ok: false, error: e.message, ...('sure' in e ? { sure: false } : {}), ...(e.launch ? { launch: e.launch } : {}) } }
      // Its campaigns, or some of them, are there: what is said is never "nothing was built", and the next press goes on (makers/launch.ts).
      request.log.error({ err: e, goalId: id }, '[AIAD] a start of a goal broke off')
      reply.status(500); return { ok: false, sure: false, error: 'Nexus broke off while it built this goal. What is made stands. Press again: it goes on from there, and nothing is made twice.' }
    }
  })

  // ── SG.8 — the A.I. Bids tab's verbs (operator ask 2026-08-21) ───────────────────────────
  // The tab was read-only because no decision route existed; these are those routes. Approve
  // executes through applyPlanActions — the SAME engine an AUTO plan uses (write-gated,
  // audited) — so operator approval and autonomy share one implementation. The old list route
  // GET /advertising/suggestions/ai-bids (advertising.routes.ts) is superseded by the list
  // here and is retired by its owning block; /suggestions/count keeps serving the tab pill.

  // status: proposed (default) | applied (incl. the executor's DENIED/SKIPPED history) | dismissed
  fastify.get('/advertising/ai-decisions', ASKED, async (request) => {
    const q = request.query as { status?: string }
    const { listAiDecisions } = await import('../services/advertising/autopilot/decisions.js')
    return listAiDecisions(q.status ?? 'proposed')
  })

  fastify.post('/advertising/ai-decisions/:id/approve', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { approveDecision } = await import('../services/advertising/autopilot/decisions.js')
    const { result, queued } = await inPersonsWindow(stopWindowOf((request.body as { stopWindow?: string } | null)?.stopWindow), () => approveDecision(id, shownIn((request.body as { shown?: unknown } | null)?.shown)), { decisionId: id })
    const res = { ...changedWithoutAmounts(result, rightsOf(request).adSpend), ...stopFields(queued) }
    if (!res.ok && !res.refused) reply.status(409)
    return res
  })

  fastify.post('/advertising/ai-decisions/:id/dismiss', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { dismissDecision } = await import('../services/advertising/autopilot/decisions.js')
    const res = await dismissDecision(id)
    if (!res.ok) reply.status(409)
    return res
  })

  fastify.post('/advertising/ai-decisions/:id/restore', async (request, reply) => {
    const { id } = request.params as { id: string }
    const { restoreDecision } = await import('../services/advertising/autopilot/decisions.js')
    const res = await restoreDecision(id)
    if (!res.ok) reply.status(409)
    return res
  })

  // The staging bar's [Apply N Changes] — one round trip, per-row outcomes (the W2 lesson:
  // a partial result must name which rows were refused and why, not dissolve into a count).
  fastify.post('/advertising/ai-decisions/bulk', async (request, reply) => {
    const KINDS = ['approve', 'dismiss', 'restore', 'mute']
    const body = (request.body ?? {}) as { ops?: Array<{ id?: unknown; kind?: unknown; shown?: unknown }>; stopWindow?: string }
    const ops = (body.ops ?? []).filter(
      (o): o is { id: string; kind: 'approve' | 'dismiss' | 'restore' | 'mute' } =>
        typeof o?.id === 'string' && typeof o?.kind === 'string' && KINDS.includes(o.kind),
    )
    if (!ops.length) { reply.status(400); return { error: 'ops[] with {id, kind: approve|dismiss|restore|mute} required' } }
    const { bulkDecide } = await import('../services/advertising/autopilot/decisions.js')
    const out = await bulkDecide(ops.map((o) => ({ id: o.id, kind: o.kind, shown: shownIn((o as { shown?: unknown }).shown) })), stopWindowOf(body.stopWindow)), money = rightsOf(request).adSpend
    return { ...out, results: out.results.map((r) => changedWithoutAmounts(r, money)) }
  })

  /**
   * SG.9 — the A.I. Muted view: campaigns the plans have been told to stop proposing for.
   * The campaigns keep running; only the proposing stopped (H10's "Pausing Suggestions").
   */
  fastify.get('/advertising/ai-decisions/mutes', async () => {
    const { listAiMutes } = await import('../services/advertising/autopilot/decisions.js')
    return listAiMutes()
  })

  fastify.delete('/advertising/ai-decisions/mutes/:campaignId', async (request, reply) => {
    const { campaignId } = request.params as { campaignId: string }
    const { unmuteAiCampaign } = await import('../services/advertising/autopilot/decisions.js')
    const res = await unmuteAiCampaign(campaignId)
    if (!res.ok) reply.status(409)
    return res
  })

  /**
   * SG.9 — the Recommendations tab's third verb. The feed is COMPUTED, so there is no row to
   * mark: the mute is keyed on the recommendation's deterministic id and `buildRecommendations`
   * drops it from the feed (and from the counts, so the totals describe what is on screen).
   */
  fastify.post('/advertising/recommendation-mutes', async (request, reply) => {
    const b = (request.body ?? {}) as { id?: unknown; label?: unknown }
    if (typeof b.id !== 'string' || !b.id) { reply.status(400); return { error: 'id required' } }
    // W3-1 — a person's mute over a settle (a request carried it out) becomes a real mute: hidden until unmuted.
    const { muteRecommendations } = await import('../services/advertising/ads-recommendation-mutes.service.js')
    await muteRecommendations([{ id: b.id, label: typeof b.label === 'string' ? b.label : null }], 'operator', 'muted from the Recommendations tab')
    return { ok: true }
  })

  /** The Recommendations Muted view — the same feed, filtered to what was silenced. */
  fastify.get('/advertising/recommendations-muted', async (request, reply) => {
    const { buildRecommendations, recommendationsWithoutMoney } = await import('../services/advertising/ads-recommendations.service.js')
    reply.header('Cache-Control', 'private, max-age=30')
    const all = await buildRecommendations({ includeMuted: true, pages: true })
    return rightsOf(request).adSpend ? all : recommendationsWithoutMoney(all)
  })

  fastify.delete('/advertising/recommendation-mutes/:id', async (request) => {
    const { id } = request.params as { id: string }
    const prisma = (await import('../db.js')).default
    const { count } = await prisma.adsSuggestionMute.deleteMany({
      where: { scope: 'recommendations', entityType: 'RECOMMENDATION', entityId: decodeURIComponent(id) },
    })
    return { ok: count > 0, removed: count }
  })
}

export default advertisingAiRoutes
