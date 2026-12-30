/**
 * GET /advertising/room/helpers — the Control room in one read: the switch of each shop, and everything that may change the ads by
 * itself, in one list for both shops: the rules, the engines, the hourly plans, budget schedules, shared money, goals, the Brain, the
 * guards, and what only shows itself in the log. Each part comes from the read its own page uses, so two pages never say two steps
 * for the same helper. A part that cannot be read is named in `unread`; its helpers are then missing, and nothing else is.
 */
import type { AdsRoom, AdsRoomDial, AdsRoomHelper, AdsRoomJob, AdsRoomStep, AdsRoomTrouble } from '@nexus/shared/ads-room'
import { ADS_ROOM_JOBS, roomRank } from '@nexus/shared/ads-room'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { PAGE_SWITCHES, engineEnv, readEngineSwitch, ENGINES, levelWithoutRow } from '../../automation/engine-switch.service.js'
import { EBAY_MARKETPLACE_SHORT } from '../../ads-core/ebay-marketplace.js'
import { getAutomationState } from '../ads-automation-state.service.js'
import { campaignCensus } from '../ads-census.service.js'
import { getEngineLevers, type EngineLever } from '../ads-control-room.service.js'
import { classifyActor, engineForActor, engineLabel, NON_CHANGE_ACTION_TYPES } from '../ads-engine-actors.js'
import { GRADUATION_GATE } from '../ads-rule-crud.service.js'
import { adsRuleActivity, listAdsRuleBoard } from '../ads-rule-list.service.js'
import { read } from '../manager/run.js'
import { poolBoard } from '../money-pages/pools.js'
import { asksItself } from '../rule-runs-as.js'
import { kindOfActions, STEP } from '../today/kinds.js'
import { marketsHeld } from '../../marketing/ebay-month-limit.js'
import { actorNames } from '../waste/hold.js'
import { ebayJob, engineAt, engineSteps, everyMs, inOrder, jobOfKind, lookTrouble, ownerOf, proofLeft, ruleSteps, weekOf, type LogCount } from './pure.js'

const DAY = 86_400_000
const RULE_PAGE = '/marketing/ads/rules-automation', EBAY_RULE = '/marketing/ads/ebay/automation/rules'
/** The page that lists the rules of a job. */
const RULE_AT: Readonly<Partial<Record<AdsRoomJob, string>>> = { bids: 'bid', budgets: 'budget', places: 'placement', harvest: 'keyword-harvest', blocks: 'negative-targeting' }
const step = (word: string | null | undefined, or: AdsRoomStep = 'OFF'): AdsRoomStep => STEP[word ?? ''] ?? or
const lowest = (a: AdsRoomStep, b: AdsRoomStep): AdsRoomStep => (roomRank(a) <= roomRank(b) ? a : b)
const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** What everybody who is no person changed in 7 days, by day. A line that only says what would be done is no change. */
const DID_SQL = `SELECT "userId" AS actor, to_char("createdAt", 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM "AdvertisingActionLog"
  WHERE "createdAt" >= $1 AND "userId" LIKE 'automation:%' AND "actionType" <> ALL($2::text[]) AND ("amazonResponseStatus" IS NULL OR "amazonResponseStatus" IN ('SUCCESS', 'PENDING')) GROUP BY 1, 2`
const EBAY_DID_SQL = `SELECT "ruleId" AS actor, to_char("decidedAt", 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM "EbayAdsProposal"
  WHERE "decidedAt" >= $1 AND "status" = 'APPLIED' AND "decidedBy" LIKE 'automation%' GROUP BY 1, 2`

type Board = Awaited<ReturnType<typeof listAdsRuleBoard>>['items'][number]
type Base = Pick<AdsRoomHelper, 'trouble' | 'ready' | 'order' | 'rule' | 'perDay' | 'reach' | 'market' | 'lastAt' | 'week' | 'waits' | 'key' | 'atMost' | 'closed' | 'onlyTells' | 'canAsk' | 'madeBy' | 'channel'>
const PLAIN: Base = { trouble: null, ready: false, order: null, rule: null, perDay: null, reach: null, market: null, lastAt: null, week: null, waits: 0, key: null, atMost: null, closed: null, onlyTells: false, canAsk: false, madeBy: 'person', channel: 'amazon' }

/** A step saved here sets the own switch of these kinds too (`_rules/ruleApi.ts` saveMode), so nothing holds them on asking. */
const SWITCH_HERE: ReadonlySet<unknown> = new Set(['bid', 'budget', 'placement']), kindOfFirst = (actions: unknown): unknown => (Array.isArray(actions) ? (actions[0] as { type?: unknown } | undefined)?.type : null)
/** A rule of Amazon as the list shows it. Pure. */
export function ruleHelper(r: Board, did: { writes7d: number; pending: number } | undefined, noWords: boolean): AdsRoomHelper {
  const shown = { days: r.ageDays, checks: r.lifetime.evaluations, finds: r.lifetime.matches }, job = r.writes ? jobOfKind(kindOfActions(r.actionTypes)) : 'guards'
  const ceiling = step(r.ceiling, 'AUTO'), at = step(r.runsAs), byHand = asksItself(r.actions) && !SWITCH_HERE.has(kindOfFirst(r.actions)) // its own switch keeps it on asking, and only its maker opens that switch
  const own = byHand ? { steps: ['OFF', 'ASK'] as AdsRoomStep[], closed: { why: 'said' as const, said: 'Its own page says that a person decides each time. Change that there first.' } } : ruleSteps({ step: at, ceiling, ceilingSaid: r.ceilingReason ?? '', noWords: noWords && /no protected terms/i.test(r.ceilingReason ?? ''), shown, need: GRADUATION_GATE })
  const looks = r.week.acted + r.week.proposed + r.week.failed, off = at === 'OFF'
  const trouble: AdsRoomTrouble | null = r.scope.product?.missing ? 'product_gone' : off ? null : r.reach?.campaigns === 0 ? 'no_campaign' : looks > 0 && r.week.failed / looks > 0.2 ? 'failed' : !r.lastEvaluatedAt && r.ageDays >= 1 ? 'never_ran' : null
  return {
    ...PLAIN, id: `rule:${r.id}`, job, kind: 'rule', name: r.name, step: at, ...own, switchedAt: 'rule', onlyTells: !r.writes, canAsk: true, trouble,
    reach: r.reach ? { n: r.reach.campaigns, of: r.reach.total } : null, market: r.marketplace, perDay: r.caps.writesPerDay ?? r.caps.perDay, lastAt: iso(r.lastEvaluatedAt), week: did?.writes7d ?? 0, waits: did?.pending ?? 0,
    ready: at === 'ASK' && ceiling === 'AUTO' && !byHand && proofLeft(shown, GRADUATION_GATE) == null, madeBy: r.legacy ? 'nexus' : 'person', order: r.priority,
    href: `${RULE_PAGE}/${RULE_AT[job] ?? 'automations'}?rule=${encodeURIComponent(r.id)}`, rule: { trigger: r.trigger, conditions: r.conditions, actions: r.actions },
  }
}

/** An engine as the list shows it: the step its switch stands on, whatever the shop's switch does with it. `brain`: how far a part of the Brain goes for the products a person gave it. Pure. */
export function engineHelper(l: EngineLever, now: Date, brain?: string): AdsRoomHelper {
  const def = engineAt(l.key), env = step(l.control.env.mode, 'AUTO'), own = l.control.switch ? step(l.control.switch.mode) : brain ? step(brain) : env, page = PAGE_SWITCHES.get(l.key)
  const levels = l.control.levels.map((x) => step(x)), can = def.fixed || !l.control.switchable || !page ? null : engineSteps(levels, l.control.ceiling ? step(l.control.ceiling) : null, step(page, 'AUTO'))
  const trouble = lookTrouble({ step: lowest(own, env), runs7d: l.runs7d, failures7d: l.failures7d, lastAt: l.lastRunAt, everyMs: everyMs(l.schedule) }, now)
  return {
    ...PLAIN, id: `engine:${l.key}`, job: def.job, kind: def.kind, key: l.key, name: l.name, step: def.fixed ? 'AUTO' : own, steps: can?.steps ?? [], closed: can?.closed ?? null, switchedAt: def.fixed ? 'fixed' : can ? 'engine' : 'own',
    atMost: env === 'AUTO' ? null : env, onlyTells: !l.writesOnOwn, canAsk: !!def.canAsk || levels.includes('ASK'), lastAt: iso(l.lastRunAt), week: l.writes7d, madeBy: 'nexus',
    trouble: trouble ?? (l.exposure.group === 'ready' && own === 'AUTO' ? 'nothing_set_up' : null), href: def.href,
  }
}

/** Everything of the Control room now. */
export async function roomNow(now = new Date()): Promise<AdsRoom> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-room] a part of the Control room could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none })
  const today = now.toISOString().slice(0, 10), since = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * DAY), week = { gte: new Date(now.getTime() - 7 * DAY) }
  const [state, ebayState, census, ebayCampaigns, levers, board, activity, did, ebayRules, ebayWaits, ebayDid, ebayRuns, groups, alone, budgets, pools, goals, goalAsks, judge, brain] = await Promise.all([
    or('amazon', getAutomationState(), null), or('ebay', prisma.marketingAutomationState.findFirst({ where: { channel: 'EBAY' } }), undefined), or('campaigns', campaignCensus(), null), or('campaigns', prisma.ebayCampaign.count({ where: { status: { notIn: ['ENDED', 'DELETED'] } } }), 0),
    or('engines', getEngineLevers().then((l) => l.levers), [] as EngineLever[]), or('rules', listAdsRuleBoard(), null), or('changes', adsRuleActivity().then((a) => a.items), null), or('changes', read<LogCount>(DID_SQL, [since, [...NON_CHANGE_ACTION_TYPES]]), null),
    or('ebay rules', prisma.ebayAdsRule.findMany({ select: { id: true, name: true, enabled: true, mode: true, marketplace: true, action: true, trigger: true, lastEvaluatedAt: true, createdAt: true } }), []),
    or('ebay rules', prisma.ebayAdsProposal.groupBy({ by: ['ruleId'], where: { status: 'PENDING' }, _count: { _all: true } }), []), or('ebay changes', read<LogCount>(EBAY_DID_SQL, [since]), null),
    or('ebay rules', prisma.ebayAdsRuleExecution.groupBy({ by: ['ruleId', 'status'], where: { createdAt: week }, _count: { _all: true } }), []),
    or('hourly plans', prisma.rankScheduleGroup.findMany({ select: { id: true, name: true, marketplace: true, enabled: true, schedules: { select: { id: true, campaignId: true, enabled: true, lastEvaluatedAt: true } } } }), []),
    or('hourly plans', prisma.adSchedule.findMany({ where: { groupId: null }, select: { id: true, name: true, enabled: true, lastEvaluatedAt: true } }), []),
    or('budget schedules', prisma.budgetSchedule.findMany({ select: { id: true, name: true, enabled: true, campaigns: true, lastEvaluatedAt: true, startDate: true, endDate: true, neverExpire: true } }), []),
    or('shared money', poolBoard(now).then((p) => p.pools), []), or('goals', prisma.autopilotPlan.findMany({ select: { id: true, name: true, marketplace: true, enabled: true, autonomy: true, campaignIds: true, lastEvaluatedAt: true } }), []),
    or('goals', prisma.autopilotDecision.groupBy({ by: ['planId'], where: { status: 'PROPOSED' }, _count: { _all: true } }), []), or('judge', judgeRow(), null),
    or('brain', import('../brain/engine-levers.js').then((m) => m.brainEngineFacts(now)).then((l) => new Map(l.map((f) => [f.def.key, f.effective.mode as string]))), new Map<string, string>()),
  ])
  const noWords = board ? board.protectedTerms === 0 : null, of = census?.total ?? 0

  // Whose change each line of the log is.
  const rules = new Set((board?.items ?? []).map((r) => r.id)), schedules = new Map<string, string>([...groups.flatMap((g) => g.schedules.map((s) => [s.id, `plan:${g.id}`] as const)), ...alone.map((s) => [s.id, `plan:${s.id}`] as const)])
  const per = new Map<string, LogCount[]>(), put = (id: string, c: LogCount) => { const l = per.get(id); if (l) l.push(c); else per.set(id, [c]) }, strangers = new Map<string, LogCount[]>()
  for (const c of did ?? []) {
    const id = ownerOf(c.actor, { rules, schedules, engine: engineForActor })
    if (id) put(id, c); else if (classifyActor(c.actor).kind !== 'person') { const l = strangers.get(c.actor); if (l) l.push(c); else strangers.set(c.actor, [c]) }
  }
  for (const c of ebayDid ?? []) if (c.actor) put(`ebay:${c.actor}`, c)
  const sum = (id: string): number => (per.get(id) ?? []).reduce((n, c) => n + c.n, 0)
  /** What the engine behind a plan may do at most: a plan never goes further than its engine. */
  const under = (key: string): AdsRoomStep | null => { const l = levers.find((x) => x.key === key); if (!l) return null; const top = lowest(step(l.control.env.mode, 'AUTO'), l.control.switch ? step(l.control.switch.mode) : 'AUTO'); return top === 'AUTO' ? null : top }
  const own = (id: string, job: AdsRoomJob, kind: AdsRoomHelper['kind'], name: string, at: AdsRoomStep, href: string, more: Partial<AdsRoomHelper>): AdsRoomHelper => ({ ...PLAIN, id, job, kind, name, step: at, steps: [], switchedAt: 'own', href, week: sum(id), ...more })
  const nothing = (n: number, at: AdsRoomStep): AdsRoomTrouble | null => (at !== 'OFF' && n === 0 ? 'no_campaign' : null)
  const newest = (list: ReadonlyArray<{ lastEvaluatedAt: Date | null }>) => list.reduce<Date | null>((a, s) => (s.lastEvaluatedAt && (!a || s.lastEvaluatedAt > a) ? s.lastEvaluatedAt : a), null)

  const helpers: AdsRoomHelper[] = [
    ...(board?.items ?? []).map((r) => ruleHelper(r, activity?.[r.id] ?? (activity ? { writes7d: 0, pending: 0 } : undefined), noWords === true)).map((h) => (activity ? h : { ...h, week: null })),
    ...ebayRules.map((r): AdsRoomHelper => {
      const { job, onlyTells } = ebayJob(r.action), at = r.enabled ? step(r.mode, 'ASK') : 'OFF', runs = ebayRuns.filter((x) => x.ruleId === r.id), all = runs.reduce((n, x) => n + x._count._all, 0), bad = runs.filter((x) => /FAIL|ERROR/i.test(x.status)).reduce((n, x) => n + x._count._all, 0)
      return {
        ...PLAIN, id: `ebay:${r.id}`, job, kind: 'rule', channel: 'ebay', name: r.name, step: at, steps: ['OFF', 'ASK', 'AUTO'], closed: { why: 'no_watch' }, switchedAt: 'ebay', onlyTells, canAsk: true, market: r.marketplace ? EBAY_MARKETPLACE_SHORT[r.marketplace] ?? r.marketplace.replace(/^EBAY_/, '') : null,
        lastAt: iso(r.lastEvaluatedAt), week: ebayDid ? sum(`ebay:${r.id}`) : null, waits: ebayWaits.find((w) => w.ruleId === r.id)?._count._all ?? 0, trouble: at === 'OFF' ? null : all > 0 && bad / all > 0.2 ? 'failed' : !r.lastEvaluatedAt && now.getTime() - r.createdAt.getTime() > 2 * DAY ? 'never_ran' : null,
        href: `${EBAY_RULE}/${encodeURIComponent(r.id)}`, rule: { trigger: 'EBAY', conditions: r.trigger, actions: r.action },
      }
    }),
    ...groups.map((g) => { const on = g.enabled && g.schedules.some((s) => s.enabled), at: AdsRoomStep = on ? 'AUTO' : 'OFF', n = new Set(g.schedules.map((s) => s.campaignId)).size; return own(`plan:${g.id}`, 'hours', 'plan', g.name, at, `${RULE_PAGE}/dayparting?plan=${encodeURIComponent(g.id)}`, { market: g.marketplace, reach: { n, of }, lastAt: iso(newest(g.schedules)), atMost: under('rank-defend'), trouble: nothing(n, at) }) }),
    ...alone.map((s) => own(`plan:${s.id}`, 'hours', 'plan', s.name, s.enabled ? 'AUTO' : 'OFF', `${RULE_PAGE}/dayparting`, { reach: { n: 1, of }, lastAt: iso(s.lastEvaluatedAt), atMost: under('rank-defend') })),
    ...budgets.map((b) => { const over = !b.neverExpire && b.endDate != null && b.endDate < now, at: AdsRoomStep = b.enabled && !over ? 'AUTO' : 'OFF', n = Array.isArray(b.campaigns) ? b.campaigns.length : 0; return own(`schedule:${b.id}`, 'budgets', 'plan', b.name, at, `${RULE_PAGE}/budget?view=schedules`, { reach: { n, of }, lastAt: iso(b.lastEvaluatedAt), atMost: under('budget-schedules'), trouble: nothing(n, at) }) }),
    // One that only moves money when a person presses does nothing by itself, so it is no helper.
    ...pools.filter((p) => p.system === 'amazon').map((p) => { const at = step(p.mode); return own(`pool:${p.key}`, 'budgets', 'plan', p.name, at, '/marketing/ads/budget-manager?tab=pools', { reach: { n: p.campaigns.length, of }, lastAt: p.lastLookAt, atMost: under('budget-pools'), week: p.moved7d, trouble: nothing(p.campaigns.length, at) }) }),
    ...goals.map((g) => { const at = g.enabled ? step(g.autonomy) : 'OFF', n = strings(g.campaignIds).length; return own(`goal:${g.id}`, 'goals', 'goal', g.name, at, '/marketing/ads/ai-advertising', { market: g.marketplace, canAsk: true, reach: { n, of }, lastAt: iso(g.lastEvaluatedAt), waits: goalAsks.find((a) => a.planId === g.id)?._count._all ?? 0, atMost: under('autopilot'), trouble: nothing(n, at) }) }),
    ...levers.filter((l) => { const f = engineAt(l.key).folds; return !(f === 'schedule' ? budgets.length : f === 'pool' ? pools.some((p) => p.system === 'amazon') : f === 'goal' ? goals.length : l.key === 'dayparting' ? alone.length + groups.length : 0) }).map((l) => engineHelper(l, now, brain.get(l.key))),
    ...(judge ? [{ ...PLAIN, id: 'engine:auto-undo', job: 'guards' as const, kind: 'nexus' as const, key: 'auto-undo', name: 'The judge', ...judge, switchedAt: 'engine' as const, canAsk: true, week: sum('engine:auto-undo') + (did ?? []).filter((c) => c.actor === 'automation:auto-undo').reduce((n, c) => n + c.n, 0), madeBy: 'nexus' as const, href: '/marketing/ads/what-works' }] : []),
  ]
  const atLimit = await or('month limits', import('../limit-pause.service.js').then(async (m) => (await m.limitPausesNow(now)).filter((h) => !h.asks)), []), guard = helpers.find((h) => h.id === 'engine:budget-enforce')
  if (guard && atLimit.length) guard.holds = { n: atLimit.length, until: atLimit.map((h) => h.backOn).sort().at(-1)! }
  const known = new Set(helpers.map((h) => h.id))
  for (const [actor, list] of strangers) if (actor !== 'automation:auto-undo') helpers.push(seenHelper(actor, list))
  // An engine that writes and has no line of its own (it finishes a stop, it gives bids back) is seen too.
  for (const [id, list] of per) if (!known.has(id) && id.startsWith('engine:') && id !== 'engine:auto-undo') helpers.push({ ...seenHelper(id, list), name: engineLabel(id.slice('engine:'.length) as Parameters<typeof engineLabel>[0]) })

  const jobOf = new Map(helpers.map((h) => [h.id, h.job])), all = new Map<AdsRoomJob, LogCount[]>()
  for (const [id, list] of per) { const job = jobOf.get(id) ?? jobOf.get(`seen:${id}`); if (job) all.set(job, [...(all.get(job) ?? []), ...list]) }
  const names = await or('people', actorNames([state?.haltedBy, ebayState?.haltedBy ? (ebayState.haltedBy.includes(':') ? ebayState.haltedBy : `user:${ebayState.haltedBy}`) : null].filter((x): x is string => !!x)), new Map<string, string>())
  const amazon = state && !state.degraded ? { ...dialOf({ step: step(state.autonomy, 'ASK'), stopped: state.halted || process.env.NEXUS_ADS_AUTOMATION_KILL === '1', why: state.haltReason, by: state.haltedBy, since: state.haltedAt }, names), test: (process.env.NEXUS_AMAZON_ADS_MODE ?? '') !== 'live', serverStop: process.env.NEXUS_ADS_AUTOMATION_KILL === '1' } : null
  const stoppedAt = ebayState?.halted ? await or('ebay', prisma.campaignAction.findFirst({ where: { channel: 'EBAY', actionType: 'halt_automation', entityType: 'AUTOMATION' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, userId: true } }), null) : null
  const held = [...await or('ebay', marketsHeld(now), new Map<string, Date>())].map(([m, since]) => ({ market: EBAY_MARKETPLACE_SHORT[m] ?? m.replace(/^EBAY_/, ''), since: since.toISOString() }))
  return {
    at: now.toISOString(), amazon,
    // No row yet: nobody ever switched eBay on.
    ebay: ebayState === undefined ? null : dialOf({ step: step(ebayState?.globalMode ?? 'OFF'), stopped: !!ebayState?.halted, why: ebayState?.haltReason ?? null, by: ebayState?.haltedBy ?? null, since: stoppedAt && stoppedAt.userId === ebayState?.haltedBy ? stoppedAt.createdAt.toISOString() : null }, names, held),
    campaigns: of + ebayCampaigns, helpers: helpers.sort(inOrder),
    jobs: ADS_ROOM_JOBS.map((job) => ({ job, days: did && (job !== 'claude') ? weekOf(all.get(job) ?? [], today) : null })), noWords, unread: [...new Set(unread)],
  }
}

function dialOf(d: { step: AdsRoomStep; stopped: boolean; why: string | null; by: string | null; since: string | null }, names: ReadonlyMap<string, string>, held: AdsRoomDial['markets'] = []): AdsRoomDial {
  const self = !!d.by && /^(auto|automation|system)/.test(d.by)
  return { step: d.step, stopped: d.stopped, why: d.stopped ? d.why : null, by: d.stopped && d.by && !self ? names.get(d.by) ?? names.get(`user:${d.by}`) ?? null : null, since: d.stopped ? d.since : null, bySelf: d.stopped && self, ...(held.length ? { markets: held } : {}) }
}
/** Something that wrote and has no switch here. Its id is shown as it is: nobody gave it a name. */
const seenHelper = (actor: string, list: readonly LogCount[]): AdsRoomHelper => ({
  ...PLAIN, id: `seen:${actor}`, job: 'guards', kind: 'seen', name: actor.replace(/^(automation:)+/, ''), step: 'AUTO', steps: [], switchedAt: 'own', madeBy: 'nexus', href: '/marketing/ads/changelog',
  week: list.reduce((n, c) => n + c.n, 0), lastAt: null,
})
/** The judge looks at what Nexus changed alone. A page can take it up to asking; more is Claude's or a person's with the code of the second step. */
async function judgeRow(): Promise<Pick<AdsRoomHelper, 'step' | 'steps' | 'closed' | 'atMost' | 'lastAt'>> {
  const [row, env, last] = await Promise.all([readEngineSwitch('auto-undo'), engineEnv('auto-undo'), prisma.cronRun.findFirst({ where: { jobName: 'ads-auto-undo' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } })])
  const ceiling = step(env.ceiling, 'AUTO')
  return { step: step(row?.mode ?? levelWithoutRow(ENGINES['auto-undo'])), ...engineSteps(ENGINES['auto-undo'].levels.map((l) => step(l)), ceiling, step(PAGE_SWITCHES.get('auto-undo'), 'ASK')), atMost: ceiling === 'AUTO' ? null : ceiling, lastAt: iso(last?.startedAt) }
}
