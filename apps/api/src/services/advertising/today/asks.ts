/**
 * GET /advertising/today/questions — every question of Nexus in one shape, for the page Suggestions. Each source is read by its
 * own request (`from`), so a slow one never holds the others, and one that fails says so for itself.
 *
 *   rule    AdsRuleSuggestion     the pending cards of the rules, with the same numbers and the same delivery as before
 *   goal    AutopilotDecision     what a plan on "Ask me" wants. What a plan on Auto did is no yes of a person: the change log has it
 *   idea    the computed feed     no row of its own: what a person said about one is in AdsSuggestionMute (a yes settles it)
 *   ebay    EbayAdsProposal       a "no" with an end date in the future is "quiet"
 *   asked   AgentApproval         only what waits, and only about ads; the rest is a number with a link
 *
 * It reads only. A yes, a no and "quiet" go to the routes that hold each question, so every page shows the same state.
 */
import type { AdsTodayAsk, AdsTodayAsks, AdsTodayDone, AdsTodayFrom, AdsTodayView } from '@nexus/shared/ads-today'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import type { ToolPrincipal } from '../../agents/call-tool.js'
import { queuePage } from '../../agent-fleet/approval-queue.service.js'
import { acosThresholdOf, attachDecisionData, attachDeliveryData, attachSourceLinks, familyOfRow } from '../ads-suggestions.service.js'
import { buildRecommendations } from '../ads-recommendations.service.js'
import { isSettle } from '../ads-recommendation-mutes.service.js'
import { listAiDecisions } from '../autopilot/decisions.js'
import { LIMIT_COLUMNS, storedLimit } from '../../ads-core/ebay-margin.js'
import { openTax } from '../../ads-core/market-tax.js'
import { asSaid } from '../../marketing/ebay-take-back.js'
import { rollbackWindowMsFor } from '../rollback.service.js'
import { conditionsTextOf, ruleWindowOf } from '../rule-conditions-text.js'
import { askedAsk, backDays, byMoney, ebayAsk, ebayMarket, goalAsk, ideaAsk, NO_PLACE, ruleAsk, shopOf, valueSaid, type EbayAskRow, type GoalAskRow, type GroupNames, type IdeaFacts, type RuleSays } from './asks-pure.js'
import { peopleOf } from './people.js'
import { placesOf } from './places.js'

/** One read of a list. More than this is not read; the page says how many there are. */
export const ASKS_MOST = 1000
const DAY = 86_400_000
type Part = Pick<AdsTodayAsks, 'items' | 'total' | 'leftOut' | 'elsewhere'>
const NOTHING: Part = { items: [], total: 0 }

export async function asksOf(q: { from: AdsTodayFrom; view: AdsTodayView; /** Also what is older than 30 days: as many as fit (`ASKS_MOST`). */ older?: boolean }, viewer: ToolPrincipal | null, now = new Date()): Promise<AdsTodayAsks> {
  const back = backDays(q.view, q.older)
  const part = await ({ rule: () => ruleAsks(q.view, now, back), goal: () => goalAsks(q.view, now, back), idea: () => ideaAsks(q.view, now, back), ebay: () => ebayAsks(q.view, now, back), asked: () => askedAsks(q.view, viewer) })[q.from]()
  return { at: now.toISOString(), from: q.from, view: q.view, ...part, items: q.view === 'waiting' ? part.items.sort(byMoney) : part.items }
}

/**
 * The ideas are worked out from many numbers, so the bar never waits for them: it has the last number, and an hour later they are counted
 * again beside it. Kept in this process and for each business: the caches of the ads are emptied at each change, and a number that comes
 * and goes looks like new questions.
 */
const IDEAS_FOR = 3_600_000
const ideasKnown = new Map<string, { n: number; at: number }>(), counting = new Set<string>()
const keepIdeas = (n: number) => { ideasKnown.set(workspaceIdForQuery() ?? '', { n, at: Date.now() }) }
function ideasNow(count: () => Promise<number>): number | null {
  const of = workspaceIdForQuery() ?? '', had = ideasKnown.get(of)
  if ((!had || Date.now() - had.at > IDEAS_FOR) && !counting.has(of)) {
    counting.add(of)
    void count().then(keepIdeas).catch((e: unknown) => logger.warn('[ads-today] the ideas could not be counted', { error: e instanceof Error ? e.message : String(e) })).finally(() => counting.delete(of))
  }
  return had?.n ?? null
}
/** How many questions wait, as the page counts them; the rules by their kind. What Claude asks is for one person: only the page counts it. */
export async function questionsWaiting(countIdeas: () => Promise<number> = async () => (await buildRecommendations()).recommendations.filter((r) => !r.byHand).length): Promise<{ pending: number; kinds: Record<string, number>; ideas: number | null }> {
  const ideas = ideasNow(countIdeas), [rules, goals, ebay] = await Promise.all([
    prisma.adsRuleSuggestion.findMany({ where: { status: 'pending' }, select: { proposedAction: true, proposedKey: true } }),
    // Questions of the rules are copied there as `rule-setting`: they count once.
    prisma.autopilotDecision.count({ where: { status: 'PROPOSED', source: { not: 'rule-setting' } } }), prisma.ebayAdsProposal.count({ where: { status: 'PENDING' } }),
  ])
  const kinds: Record<string, number> = {}
  for (const r of rules) { const kind = familyOfRow(r); kinds[kind] = (kinds[kind] ?? 0) + 1 }
  return { pending: rules.length + goals + ebay + (ideas ?? 0), kinds, ideas }
}

// ── the rules of Amazon ─────────────────────────────────────────────────────────────────────────

const RULE_STATUS: Record<AdsTodayView, string> = { waiting: 'pending', you: 'applied', no: 'dismissed', old: 'expired', quiet: 'muted' }

async function ruleAsks(view: AdsTodayView, now: Date, back: number | null): Promise<Part> {
  const where = { status: RULE_STATUS[view], ...(back ? { decidedAt: { gte: new Date(now.getTime() - back * DAY) } } : {}) }
  const [rows, total] = await Promise.all([prisma.adsRuleSuggestion.findMany({ where, orderBy: view === 'waiting' ? { createdAt: 'desc' } : { decidedAt: 'desc' }, take: ASKS_MOST }), prisma.adsRuleSuggestion.count({ where })])
  if (!rows.length) return NOTHING
  const full = (await attachDecisionData(await attachSourceLinks(rows))).map((r) => ({ ...r, family: familyOfRow(r) }))
  const [rules, places, groups, done, mutes] = await Promise.all([
    rulesSay([...new Set(rows.map((r) => r.ruleId))]), placesOf({ amazon: full.map((r) => r.source.campaignId) }), groupNames(rows), view === 'you' ? attachDeliveryData(full) : null,
    quietRows(view),
  ])
  const people = await peopleOf([...(done ?? full).map((r) => r.decidedBy), ...mutes.map((m) => m.createdBy)]), quiet = new Map(mutes.map((m) => [`${m.entityType}|${m.entityId}`, m] as const))
  const items = (done ?? full).map((r): AdsTodayAsk => {
    const ask = ruleAsk(r, rules.get(r.ruleId) ?? null, places.amazon(r.source.campaignId), groups), mute = quiet.get(`${r.entityType}|${r.entityId}`)
    if (view === 'quiet') return { ...ask, quiet: { until: mute?.until?.toISOString() ?? null, by: people(mute?.createdBy ?? r.decidedBy), id: r.id } }
    if (view === 'waiting') return ask
    const d = 'delivery' in r ? (r as typeof r & { delivery: { state: string; detail: string | null }; undo: { actionLogId: string; rolledBack: boolean } | null; appliedChange: { from: string | null; to: string; note: string | null } | null }) : null
    const out = (r.appliedResult as { output?: { noChange?: boolean }; pausedTarget?: string } | null), at = (r.decidedAt ?? r.createdAt)
    const actions: Record<string, string> = { bid: 'AD_BID_UPDATE', budget: 'AD_BUDGET_UPDATE', place: 'update_placement_bidding' }, open = at.getTime() + rollbackWindowMsFor(actions[ask.does] ?? 'AD_BID_UPDATE')
    const done_: AdsTodayDone = {
      at: at.toISOString(), who: people(r.decidedBy), ...shopOf(d?.delivery, out?.output?.noChange === true), from: d?.appliedChange ? valueSaid(d.appliedChange.from) : ask.now, to: d?.appliedChange ? valueSaid(d.appliedChange.to) : ask.next,
      note: d?.appliedChange?.note ?? null, back: d?.undo && !d.undo.rolledBack && open > now.getTime() ? { id: d.undo.actionLogId, until: new Date(open).toISOString(), via: 'log' } : null, returned: d?.undo?.rolledBack === true,
    }
    return { ...ask, done: done_ }
  })
  return { items, total }
}

interface Mute { entityType: string; entityId: string; until: Date | null; createdBy: string | null }
const quietRows = async (view: AdsTodayView): Promise<Mute[]> => (view === 'quiet' ? prisma.adsSuggestionMute.findMany({ where: { scope: 'rules' }, select: { entityType: true, entityId: true, until: true, createdBy: true } }) : [])
async function rulesSay(ids: string[]): Promise<Map<string, RuleSays>> {
  const rows = await prisma.automationRule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, conditions: true } })
  return new Map(rows.map((r) => [r.id, { name: r.name, checks: conditionsTextOf(r.conditions) || null, over: ruleWindowOf(r.conditions) ?? null, acosPct: acosThresholdOf(r.conditions) }]))
}
/** The ad groups a sweep names by the shop's number. */
async function groupNames(rows: ReadonlyArray<{ proposedAction: unknown }>): Promise<GroupNames> {
  const ids = [...new Set(rows.flatMap((r) => { const items = (r.proposedAction as { items?: Array<{ externalAdGroupId?: unknown }> } | null)?.items; return Array.isArray(items) ? items.map((i) => String(i?.externalAdGroupId ?? '')).filter(Boolean) : [] }))]
  if (!ids.length) return new Map()
  const found = await prisma.adGroup.findMany({ where: { externalAdGroupId: { in: ids } }, select: { externalAdGroupId: true, name: true, campaign: { select: { name: true } } } })
  return new Map(found.map((g) => [g.externalAdGroupId!, { group: g.name, campaign: g.campaign.name }]))
}

// ── the goals ───────────────────────────────────────────────────────────────────────────────────

const GOAL_STATUS: Partial<Record<AdsTodayView, string>> = { waiting: 'proposed', you: 'applied', no: 'dismissed', old: 'expired' }
type GoalRow = GoalAskRow & { delivery: { state: string; detail: string | null } | null; undo: { actionLogId: string; rolledBack: boolean } | null }
async function goalAsks(view: AdsTodayView, now: Date, back: number | null): Promise<Part> {
  if (view === 'quiet') {
    const mutes = await prisma.adsSuggestionMute.findMany({ where: { scope: 'ai' }, orderBy: { createdAt: 'desc' }, take: ASKS_MOST }), places = await placesOf({ amazon: mutes.map((m) => m.entityId) }), people = await peopleOf(mutes.map((m) => m.createdBy))
    const names = new Map((await prisma.campaign.findMany({ where: { id: { in: mutes.map((m) => m.entityId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
    return { total: mutes.length, items: mutes.map((m) => ({ ...goalAsk({ id: m.id, at: m.createdAt, module: 'quiet', action: '', campaignId: m.entityId, campaignName: names.get(m.entityId) ?? m.entityName, before: null, after: null, reason: m.reason ?? '', planId: '', planName: null, planEnabled: true, status: '' }, places.amazon(m.entityId), null), quiet: { until: m.until?.toISOString() ?? null, by: people(m.createdBy), id: m.entityId } })) }
  }
  const status = GOAL_STATUS[view]
  if (!status) return NOTHING
  const { items } = (await listAiDecisions(status)) as { items: GoalRow[] }
  const auto = view === 'you' ? new Set((await prisma.autopilotPlan.findMany({ where: { autonomy: 'AUTO' }, select: { id: true } })).map((p) => p.id)) : new Set<string>()
  const rows = items.filter((r) => !auto.has(r.planId) && (!back || r.at.getTime() >= now.getTime() - back * DAY)), ids = [...new Set(rows.flatMap((r) => (r.campaignId ? [r.campaignId] : [])))]
  const [places, bids] = await Promise.all([placesOf({ amazon: ids }), prisma.adTarget.groupBy({ by: ['adGroupId'], where: { isNegative: false, status: 'ENABLED', adGroup: { campaignId: { in: ids } } }, _count: { _all: true } })])
  const groups = new Map((await prisma.adGroup.findMany({ where: { id: { in: bids.map((b) => b.adGroupId) } }, select: { id: true, campaignId: true } })).map((g) => [g.id, g.campaignId])), count = new Map<string, number>()
  for (const b of bids) { const c = groups.get(b.adGroupId); if (c) count.set(c, (count.get(c) ?? 0) + b._count._all) }
  return {
    total: rows.length, items: rows.map((r): AdsTodayAsk => {
      const ask = goalAsk(r, places.amazon(r.campaignId), count.get(r.campaignId ?? '') ?? null)
      if (view === 'waiting') return ask
      if (view === 'old') return { ...ask, noYes: 'goal_off' }
      const said = r.status === 'SKIPPED' ? { shop: 'skipped' as const, error: r.reason } : r.status === 'DENIED' ? { shop: 'held' as const, error: r.reason } : shopOf(r.delivery), until = r.at.getTime() + rollbackWindowMsFor(r.module === 'budget' ? 'AD_BUDGET_UPDATE' : r.module === 'placement' ? 'update_placement_bidding' : 'AD_BID_UPDATE')
      return { ...ask, done: { at: r.at.toISOString(), who: null, ...said, from: ask.now, to: ask.next, note: null, back: r.undo && !r.undo.rolledBack && until > now.getTime() ? { id: r.undo.actionLogId, until: new Date(until).toISOString(), via: 'log' } : null, returned: r.undo?.rolledBack === true } }
    }),
  }
}

// ── the ideas ───────────────────────────────────────────────────────────────────────────────────

async function ideaAsks(view: AdsTodayView, now: Date, back: number | null): Promise<Part> {
  if (view === 'waiting') {
    const feed = await buildRecommendations({ pages: true }), found = await ideaFacts(feed.recommendations), places = await placesOf({ amazon: [...found.values()].map((f) => f.campaign?.id) }), at = new Date(feed.generatedAt)
    // The yes here goes the way of a rule: what that way would refuse is not asked.
    const hand = feed.recommendations.filter((r) => r.byHand).length, by = { ...feed.leftOut?.byReason, ...(hand ? { overOwnLimit: hand } : {}) } as Record<string, number>, left = (feed.leftOut?.total ?? 0) + hand
    const items = feed.recommendations.filter((r) => !r.byHand).map((r) => { const f = found.get(r.id) ?? EMPTY; return ideaAsk(r, feed.windowDays, f, places.amazon(f.campaign?.id), at) })
    keepIdeas(items.length)
    return { items, total: items.length, ...(left ? { leftOut: { total: left, by } } : {}) }
  }
  // An idea is counted new at each read: of an old one only its name and what was said about it are left.
  const mutes = await prisma.adsSuggestionMute.findMany({ where: { scope: 'recommendations', entityType: 'RECOMMENDATION' }, orderBy: { createdAt: 'desc' }, take: ASKS_MOST })
  const kind = (m: (typeof mutes)[number]): AdsTodayView => (isSettle(m.createdBy) ? 'you' : m.reason === IDEA_NO ? 'no' : 'quiet')
  const rows = mutes.filter((m) => kind(m) === view && (!m.until || m.until > now) && (!back || m.createdAt.getTime() >= now.getTime() - back * DAY)), people = await peopleOf(rows.map((m) => m.createdBy?.replace(/^request:(yes:)?/, '')))
  return {
    total: rows.length, items: rows.map((m): AdsTodayAsk => {
      const who = people(m.createdBy?.replace(/^request:(yes:)?/, '')), category = (Object.entries({ bid: 'bid', neg: 'negative', grad: 'graduate', budget: 'budget', sov: 'sov', retail: 'retail' }).find(([k]) => m.entityId.startsWith(`${k}:`))?.[1] ?? 'sov') as 'bid'
      const ask = ideaAsk({ id: m.entityId, category, severity: 'low', title: m.entityName ?? m.entityId, detail: '', estImpactCents: 0, apply: null }, 30, EMPTY, NO_PLACE, m.createdAt)
      return view === 'you' ? { ...ask, noYes: null, done: { at: m.createdAt.toISOString(), who, shop: null, error: null, from: null, to: null, note: null, back: null, returned: false } }
        : view === 'no' ? { ...ask, noYes: null, done: { at: m.createdAt.toISOString(), who, shop: null, error: null, from: null, to: null, note: m.until?.toISOString() ?? null, back: null, returned: false } }
          : { ...ask, noYes: null, quiet: { until: m.until?.toISOString() ?? null, by: who, id: m.entityId } }
    }),
  }
}
/** Why a row of AdsSuggestionMute stands there: a person said no to an idea (it asks again after its end). */
export const IDEA_NO = 'no'
const EMPTY: IdeaFacts = { market: null, campaign: null, group: null, nowCents: null, match: null }

/** The campaign, the ad group and today's bid or budget of each idea: its id names them. */
async function ideaFacts(list: ReadonlyArray<{ id: string; category: string; apply: { payload: unknown } | null }>): Promise<Map<string, IdeaFacts>> {
  const targets = list.flatMap((r) => (r.id.startsWith('bid:') ? [r.id.slice(4)] : [])), campaigns = list.flatMap((r) => (/^(budget|retail):/.test(r.id) ? [r.id.slice(r.id.indexOf(':') + 1)] : []))
  const termGroup = (id: string) => (/^(neg|grad):/.test(id) ? id.split(':')[1]! : null), groups = [...new Set(list.flatMap((r) => { const g = termGroup(r.id); return g ? [g] : [] }))]
  const [t, c, g] = await Promise.all([
    prisma.adTarget.findMany({ where: { id: { in: targets } }, select: { id: true, bidCents: true, expressionType: true, adGroup: { select: { id: true, name: true, campaign: { select: { id: true, name: true, marketplace: true } } } } } }),
    prisma.campaign.findMany({ where: { id: { in: campaigns } }, select: { id: true, name: true, marketplace: true, dailyBudget: true } }),
    prisma.adGroup.findMany({ where: { externalAdGroupId: { in: groups } }, select: { id: true, externalAdGroupId: true, name: true, campaign: { select: { id: true, name: true, marketplace: true } } } }),
  ])
  const byT = new Map(t.map((x) => [x.id, x])), byC = new Map(c.map((x) => [x.id, x])), byG = new Map(g.map((x) => [x.externalAdGroupId, x]))
  return new Map(list.map((r): [string, IdeaFacts] => {
    const a = byT.get(r.id.slice(4)), b = byC.get(r.id.slice(r.id.indexOf(':') + 1)), d = byG.get(termGroup(r.id) ?? '')
    if (a) return [r.id, { market: a.adGroup.campaign.marketplace, campaign: { id: a.adGroup.campaign.id, name: a.adGroup.campaign.name }, group: { id: a.adGroup.id, name: a.adGroup.name }, nowCents: a.bidCents, match: a.expressionType }]
    if (b) return [r.id, { market: b.marketplace, campaign: { id: b.id, name: b.name }, group: null, nowCents: b.dailyBudget == null ? null : Math.round(Number(b.dailyBudget) * 100), match: null }]
    if (d) return [r.id, { market: d.campaign.marketplace, campaign: { id: d.campaign.id, name: d.campaign.name }, group: { id: d.id, name: d.name }, nowCents: null, match: null }]
    return [r.id, { ...EMPTY, market: r.id.startsWith('sov:') ? r.id.split(':')[2] ?? null : null }]
  }))
}

// ── the rules of eBay ───────────────────────────────────────────────────────────────────────────

async function ebayAsks(view: AdsTodayView, now: Date, back: number | null): Promise<Part> {
  const since = back ? { decidedAt: { gte: new Date(now.getTime() - back * DAY) } } : {}
  const where = view === 'waiting' ? { status: 'PENDING' } : view === 'you' ? { status: { in: ['APPLIED', 'ROLLED_BACK'] }, NOT: { decidedBy: { startsWith: 'automation' } }, ...since }
    : view === 'no' ? { status: 'REJECTED', OR: [{ expiresAt: null }, { expiresAt: { lte: now } }], ...since } : view === 'old' ? { status: 'EXPIRED', ...(back ? { updatedAt: { gte: new Date(now.getTime() - back * DAY) } } : {}) } : { status: 'REJECTED', expiresAt: { gt: now } }
  const [rows, total] = await Promise.all([prisma.ebayAdsProposal.findMany({ where, orderBy: { createdAt: 'desc' }, take: ASKS_MOST }), prisma.ebayAdsProposal.count({ where })])
  if (!rows.length) return NOTHING
  const ref = (r: { entityRef: unknown }) => (r.entityRef ?? {}) as { campaignId?: string; listingId?: string }, items = [...new Set(rows.flatMap((r) => (ref(r).listingId ? [ref(r).listingId!] : [])))]
  const [tax, places, rules, titles, people, limits] = await Promise.all([
    openTax('EBAY'),
    placesOf({ amazon: [], ebay: rows.map((r) => ref(r).campaignId), items }), prisma.ebayAdsRule.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => (r.ruleId ? [r.ruleId] : [])))] } }, select: { id: true, name: true } }),
    prisma.ebayListingIndex.findMany({ where: { itemId: { in: items } }, select: { itemId: true, title: true } }), peopleOf(rows.map((r) => r.decidedBy)),
    items.length ? prisma.ebayListingEconomics.findMany({ where: { itemId: { in: items } }, select: { itemId: true, ...LIMIT_COLUMNS } }) : [],
  ])
  // What a sale leaves now, not when it was asked: the check of the yes takes this one.
  const leaves = new Map(limits.map((l): [string, ReturnType<typeof storedLimit>] => [`${ebayMarket(l.marketplace)}|${l.itemId}`, storedLimit(l, tax)]))
  const rule = new Map(rules.map((r) => [r.id, r.name])), title = new Map(titles.map((t) => [t.itemId, t.title]))
  return {
    total, items: rows.map((r): AdsTodayAsk => {
      const plain = ebayAsk(asSaid(r) as unknown as EbayAskRow, title.get(ref(r).listingId ?? '') ?? null, rule.get(r.ruleId ?? '') ?? null, places.ebay(ref(r).campaignId, ref(r).listingId ? [ref(r).listingId!] : [])), l = leaves.get(`${plain.market}|${ref(r).listingId}`), ask: AdsTodayAsk = l?.pct == null ? plain : { ...plain, leavesPct: l.pct, ...(l.tax ? { leavesTax: l.tax } : {}) }
      if (view === 'waiting') return ask
      // "For good" is ten years there: a date that far is no date a person set.
      if (view === 'quiet') return { ...ask, quiet: { until: r.expiresAt && r.expiresAt.getTime() - now.getTime() < 5 * 365 * DAY ? r.expiresAt.toISOString() : null, by: people(r.decidedBy), id: r.id } }
      const detail = (r.appliedResult as { detail?: string } | null)?.detail ?? null, canBack = r.status === 'APPLIED' && !!(r.proposedAction as { inverse?: unknown } | null)?.inverse
      return { ...ask, done: { at: (r.decidedAt ?? r.updatedAt).toISOString(), who: people(r.decidedBy), shop: view !== 'you' ? null : /\(sandbox\)/.test(detail ?? '') ? 'test' : 'arrived', error: null, from: ask.now, to: ask.next, note: null, back: canBack ? { id: r.id, until: null, via: 'ebay' } : null, returned: r.status === 'ROLLED_BACK' } }
    }),
  }
}

// ── requests in Approvals ───────────────────────────────────────────────────────────────────────

async function askedAsks(view: AdsTodayView, viewer: ToolPrincipal | null): Promise<Part> {
  if (view !== 'waiting') return NOTHING
  const { rows, total } = await queuePage({ show: 'open', limit: 200 }, viewer), waits = rows.filter((r) => r.state === 'waiting' || r.state === 'back_to_you'), mine = waits.filter((r) => r.area === 'advertising')
  return { items: mine.map((r) => askedAsk(r, NO_PLACE)), total: mine.length, elsewhere: waits.length - mine.length + Math.max(0, total - rows.length) }
}

