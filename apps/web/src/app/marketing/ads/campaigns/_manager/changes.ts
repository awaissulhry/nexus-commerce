/**
 * What a change of campaigns becomes: for each campaign what it is now, what it will be, or why it is left out; and the
 * requests that do it. Pure (`changes.vitest.test.ts`); `send.ts` sends them, the windows only draw this.
 *
 * RULES
 *   · Nothing is a pause by accident: "sleep" lowers the bids and keeps the old ones, "pause" is its own choice.
 *   · A person's change waits a moment (`_parts/stopTime.ts`), so it can be stopped. What makes ads stop goes at once.
 *   · What a shop refuses is left out before it is sent, with the reason; the server has the last word on all others.
 *   · A budget goes with the budget it was worked out from: when that moved, the server refuses it.
 */
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { adsMarketName, isAdsTestMode } from '@nexus/shared/ads-places'
import { nextDailyBudget, type BudgetMode } from '../../_shared/budgetInput'
import { AMAZON_PLACEMENT } from '../../_shared/placementLanes'
import { DASH, money, percent, unitsOf } from './format'
import { limitPauseWords } from './levels'
import { AT_ONCE, HELD } from '../../_parts/stopTime'
import { NEEDS_MONEY } from '../../_shared/whole'

export type Line = AdsManagerCampaignLine
export type Kind = 'budget' | 'rate' | 'rates' | 'onoff' | 'acos' | 'bids' | 'limits' | 'places' | 'type' | 'may' | 'portfolio' | 'self' | 'algo' | 'rule' | 'agent'
/** Changes of ad groups, keywords and ads (`small.ts`). */
export type SmallKind = 'bid' | 'run' | 'mode' | 'name'
export type OnOff = 'on' | 'sleep' | 'pause' | 'archive'
export type BiddingType = 'LEGACY_FOR_SALES' | 'AUTO_FOR_SALES' | 'MANUAL'
export type BidGoal = 'TARGET_ACOS' | 'MAX_IMPRESSIONS' | 'MAX_ORDERS'
export type Lane = 'top' | 'rest' | 'page'

/** What a person chose, kind by kind. Only the kinds in it are changed. */
export interface Asked {
  budget?: { mode: BudgetMode; value: number }
  onoff?: OnOff
  /** Percent; null takes it away. */
  acos?: number | null
  bids?: { min: number | null; max: number | null }
  limits?: { min: number | null; max: number | null }
  /** eBay General: percent of a sale. */
  rate?: { mode: BudgetMode; value: number }
  rates?: { min: number | null; max: number | null }
  /** Only the places in it change; the others stay as they are. */
  places?: Partial<Record<Lane, number>>
  type?: BiddingType
  may?: { on: boolean; /** Give bids that are held low back before Nexus may not write any more. */ lowFirst: boolean }
  portfolio?: { id: string; name: string } | null
  self?: boolean
  /** null: no goal. */
  algo?: BidGoal | null
  /** Budget rules to put on (true) or take off (false); a rule not in it stays as it is. */
  rule?: Record<string, boolean>
}

export interface Req { method: 'PATCH' | 'POST' | 'PUT'; path: string; body: Record<string, unknown> }
/** What a step needs to know of its line, on any level. */
export interface StepLine { key: string; id: string; name: string; channel: string; currency?: string | null; access?: Line['access'] }
export interface Step {
  id: string
  kind: Kind | SmallKind
  line: StepLine
  now: string
  next: string
  /** What is changed, when the word of its kind does not say it. */
  what?: string
  note?: string
  /** The sentence of a limit the person set that this passes: they are asked before it is sent. */
  past?: string
  /** Where the change ends: at the shop, or in Nexus. */
  to: 'shop' | 'nexus'
  /** It makes ads stop: it goes at once and nobody waits. */
  stops?: boolean
  /** It goes at once although it stops nothing. */
  atOnce?: true
  /** One request; steps with the same `many` go together in one. */
  req: Req
  many?: 'suppress' | 'restore' | 'live-on' | 'live-off' | 'rules' | 'bids' | `ebay:${string}`
  /** Writes the old value again: the way back of a setting the server keeps no undo for. */
  back?: Req
  /** Must be done before this one. */
  after?: string
}
export type Plan = { state: 'change'; step: Step; first?: Step } | { state: 'same'; now: string } | { state: 'out'; now: string; why: string }

const A = '/api/advertising', E = '/api/ebay-ads'
export const isEbay = (l: Pick<Line, 'channel'>) => l.channel === 'EBAY'
export const isBrand = (l: Pick<Line, 'kind'>) => l.kind === 'sb' || l.kind === 'sd' || l.kind === 'tv'
const BRAND_WORDS: Record<string, string> = { sb: 'Brands', sd: 'Display', tv: 'TV' }
/** In test mode every change may be tried: it stays in Nexus. */
export const isTest = (l: { access?: Line['access'] }): boolean => l.access?.mayWrite === 'read' && isAdsTestMode(l.access.why)

/** Why nothing of this line can be changed from Nexus; null = it can. A market that is not open for writing is said in short words. */
export function heldWhy(l: Pick<Line, 'access' | 'channel'> & { market?: string | null }): string | null {
  if (l.channel !== 'AMAZON' && l.channel !== 'EBAY') return 'Nexus only reads this channel. Change it there.'
  if (l.access.mayWrite !== 'read' || isTest(l)) return null
  const why = l.access.why ?? ''
  return why && !/writes are off for this market/i.test(why) ? why : l.market ? `Nexus only reads ${isEbay(l) ? 'eBay' : 'Amazon'} ${adsMarketName(l.market)}` : 'Nexus only reads here.'
}
/** Why a change that goes to the shop is held: also Brands, Display and TV, which the server refuses. */
export const shopHeldWhy = (l: Pick<Line, 'access' | 'channel' | 'kind'>): string | null =>
  heldWhy(l) ?? (isBrand(l) ? `This is a ${BRAND_WORDS[l.kind]} campaign. Nexus changes only Sponsored Products for now. Change it at Amazon.` : null)

const TO_SHOP: ReadonlySet<Kind> = new Set(['budget', 'onoff', 'places', 'type', 'portfolio', 'rate'])
export const goesToShop = (k: Kind) => TO_SHOP.has(k)
/** The kinds a campaign of this channel has at all. */
export function kindsOf(l: Pick<Line, 'channel' | 'kind'>): Kind[] {
  if (!isEbay(l)) return ['budget', 'onoff', 'acos', 'bids', 'limits', 'places', 'type', 'may', 'portfolio', 'self', 'algo', 'rule', 'agent']
  return l.kind === 'ebay_general' ? ['rate', 'rates', 'onoff', 'may'] : l.kind === 'ebay_priority' ? ['budget', 'onoff', 'may'] : ['onoff', 'may']
}
const NO_SUCH: Partial<Record<Kind, string>> = { rate: 'only eBay General has a rate', rates: 'only eBay General has a rate' }
/** The number a change starts from (or must be able to set again) was taken out for this person: they may not see money, so they cannot change it here. */
const STARTS_FROM: Partial<Record<Kind, 'budgetCents' | 'ratePct' | 'targetAcosPct' | 'minBidCents' | 'minBudgetCents'>> = { budget: 'budgetCents', rate: 'ratePct', acos: 'targetAcosPct', bids: 'minBidCents', limits: 'minBudgetCents' }
export const notForYouWhy = (l: Pick<Line, 'settings'>, k: Kind): string | null => { const key = STARTS_FROM[k]; return key && l.settings && l.settings[key] === undefined ? NEEDS_MONEY : null }
/** Why this kind of change is not for this campaign; null = it is. */
export function outWhy(l: Line, k: Kind): string | null {
  const held = goesToShop(k) ? shopHeldWhy(l) : heldWhy(l)
  if (held) return held
  if (kindsOf(l).includes(k)) return notForYouWhy(l, k)
  return isEbay(l) ? 'eBay has no such setting' : NO_SUCH[k] ?? 'This campaign has no such setting'
}

const cents = (l: Line, n: number) => Math.round(n * unitsOf(l.currency ?? 'EUR'))
export const span = (min: number | null | undefined, max: number | null | undefined, show: (n: number) => string): string => (min == null && max == null ? 'No limit' : `${min == null ? 'none' : show(min)} – ${max == null ? 'none' : show(max)}`)
export const placesWords = (p: { top: number; rest: number; page: number } | null | undefined) => (p ? `${p.top}% · ${p.rest}% · ${p.page}%` : DASH)
export const TYPE_WORDS: Record<BiddingType, string> = { LEGACY_FOR_SALES: 'Down only', AUTO_FOR_SALES: 'Up and down', MANUAL: 'Fixed' }
export const typeWords = (t: string | null | undefined): string => ({ down_only: 'Down only', up_and_down: 'Up and down', fixed: 'Fixed', rule_based: 'By a rule at Amazon', rate: 'Rate', click: 'Price of a click' } as Record<string, string>)[t ?? ''] ?? DASH
export const GOAL_WORDS: Record<BidGoal, string> = { TARGET_ACOS: 'Target ACoS', MAX_IMPRESSIONS: 'Most views', MAX_ORDERS: 'Most orders' }
export const goalWords = (g: string | null | undefined): string => GOAL_WORDS[g as BidGoal] ?? 'None'
export const rateWords = (l: Line): string => { const s = l.settings; return s && s.ratePct === undefined ? DASH : s?.ratePct == null ? 'By listing' : `${s.rateBy === 'shop' ? 'up to ' : ''}${percent(s.ratePct, 1)}` }
export const onoffWords = (l: Line): string => l.status === 'paused' && l.limitPause ? limitPauseWords(l.limitPause) : ({ on: 'On', sleeping: 'Sleeps, bids very low', paused: 'Paused', archived: 'Archived', ended: 'Ended', draft: 'Draft' })[l.status]

/** What the setting is now, in words. */
export function nowWords(l: Line, k: Kind): string {
  const s = l.settings, m = (n: number) => money(n, l.currency)
  if (notForYouWhy(l, k)) return DASH
  switch (k) {
    case 'budget': return s?.budgetCents == null ? 'None' : m(s.budgetCents)
    case 'rate': return rateWords(l)
    case 'rates': return 'As set at the campaign'
    case 'onoff': return onoffWords(l)
    case 'acos': return s?.targetAcosPct == null ? 'None' : percent(s.targetAcosPct, 1).replace('.0%', '%')
    case 'bids': return span(s?.minBidCents, s?.maxBidCents, m)
    case 'limits': return span(s?.minBudgetCents, s?.maxBudgetCents, m)
    case 'places': return placesWords(s?.places)
    case 'type': return typeWords(s?.biddingType)
    case 'may': return l.access.mayWrite === 'yes' ? 'Yes' : l.access.mayWrite === 'only_you' ? 'No, only you' : isTest(l) ? 'Test mode' : 'No, only read'
    case 'portfolio': return l.portfolio?.name ?? 'None'
    case 'self': return s?.bidsByItself ? 'On' : 'Off'
    case 'algo': return goalWords(s?.bidGoal)
    case 'rule': return `${l.auto?.rules.length ?? 0} ${l.auto?.rules.length === 1 ? 'rule' : 'rules'}`
    case 'agent': return 'Nobody'
  }
}

/** Your own budget limits: outside is a question, never a no. */
export function budgetPast(l: Line, budgetCents: number): string | undefined {
  const { minBudgetCents: min, maxBudgetCents: max } = l.settings ?? {}
  if (max != null && budgetCents > max) return `${money(budgetCents, l.currency)} is over your highest budget, ${money(max, l.currency)}`
  if (min != null && budgetCents < min) return `${money(budgetCents, l.currency)} is under your lowest budget, ${money(min, l.currency)}`
  return undefined
}

const campaign = (l: Line, body: Record<string, unknown>, o: { now?: boolean } = {}): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}`, body: { ...body, ...(o.now ? AT_ONCE : HELD), reason: 'Ad Manager' } })
const automation = (l: Line, body: Record<string, unknown>): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}/automation`, body })
const guardrails = (l: Line, body: Record<string, unknown>): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}/guardrails`, body })
const LANE: Record<Lane, string> = { top: AMAZON_PLACEMENT.tos, rest: AMAZON_PLACEMENT.ros, page: AMAZON_PLACEMENT.pdp }
const scenario = (l: Line, kind: 'suppress' | 'restore'): Req => ({ method: 'POST', path: `${A}/budget-manager/scenario/commit`, body: { changes: [{ entityType: 'campaign', entityId: l.id, kind }] } })
const liveWrites = (l: Line, enabled: boolean): Req => ({ method: 'POST', path: `${A}/campaigns/live-writes/bulk`, body: { campaignIds: [l.id], enabled } })
const PLACES_BODY = (at: Partial<Record<Lane, number>>) => ({ partial: true, ...HELD, reason: 'Ad Manager', adjustments: (Object.keys(at) as Lane[]).map((k) => ({ placement: LANE[k], percentage: at[k]! })) })

/** One kind of change for one campaign. */
export function planOf(l: Line, k: Kind, asked: Asked, o: { budgetRules?: readonly string[] } = {}): Plan {
  const now = nowWords(l, k)
  const step = (next: string, req: Req, more: Partial<Step> = {}): Plan => ({ state: 'change', step: { id: `${k}:${l.key}`, kind: k, line: l, now, next, to: goesToShop(k) ? 'shop' : 'nexus', req, ...more } })
  // Nexus paused it at the month limit: it can be switched on again from here, although Brands and Display are changed at Amazon.
  if (k === 'onoff' && asked.onoff === 'on' && l.limitPause && !heldWhy(l)) return step('On for the rest of the month', { method: 'POST', path: `${A}/money-pages/month/bring-back`, body: { campaignIds: [l.id] } }, { note: 'Also while its market is over the month limit', atOnce: true })
  const why = outWhy(l, k)
  if (why) return { state: 'out', now, why }
  const same: Plan = { state: 'same', now }
  const s = l.settings, m = (n: number) => money(n, l.currency)
  switch (k) {
    case 'budget': {
      if (!asked.budget) return same
      if (s?.budgetCents == null) return { state: 'out', now, why: 'It has no budget of its own' }
      const unit = unitsOf(l.currency ?? 'EUR'), was = s.budgetCents / unit
      const next = nextDailyBudget(was, asked.budget.mode, asked.budget.value), nextCents = Math.round(next.value * unit)
      if (nextCents === s.budgetCents) return same
      const by = nextCents - s.budgetCents
      const note = `${by > 0 ? `Up to ${m(by)} more a day` : `${m(-by)} less a day`}${next.atMinimum ? '. It stops at the smallest budget' : ''}`
      return isEbay(l)
        ? step(m(nextCents), { method: 'POST', path: `${E}/campaigns/${encodeURIComponent(l.id)}/budget`, body: { dailyBudgetCents: nextCents } }, { note, past: budgetPast(l, nextCents), back: { method: 'POST', path: `${E}/campaigns/${encodeURIComponent(l.id)}/budget`, body: { dailyBudgetCents: s.budgetCents } } })
        : step(m(nextCents), campaign(l, { dailyBudget: next.value, expectedDailyBudget: was }), { note, past: budgetPast(l, nextCents) })
    }
    case 'onoff': {
      const want = asked.onoff
      if (!want) return same
      if (isEbay(l)) {
        if (want === 'sleep') return { state: 'out', now, why: 'eBay has no very low bids that come back. Use Pause' }
        const action = want === 'on' ? 'resume' : want === 'pause' ? 'pause' : 'end'
        if (l.status === 'ended') return { state: 'out', now, why: 'It has ended for ever' }
        if ((want === 'on' && l.status === 'on') || (want === 'pause' && l.status === 'paused')) return same
        const act = (a: string): Req => ({ method: 'POST', path: `${E}/campaigns/${encodeURIComponent(l.id)}/action`, body: { action: a } })
        return step({ on: 'On', pause: 'Paused', archive: 'Ended' }[want], act(action), { stops: want !== 'on', ...(want === 'archive' ? {} : { back: act(want === 'on' ? 'pause' : 'resume') }) })
      }
      if (l.status === 'archived') return { state: 'out', now, why: 'It is archived for ever' }
      if (want === 'on') {
        if (l.status === 'on') return same
        if (l.status === 'sleeping') return step('On, the old bids come back', scenario(l, 'restore'), { many: 'restore' })
        return step('On', campaign(l, { status: 'ENABLED' }))
      }
      if (want === 'sleep') return l.status === 'sleeping' ? same : l.status === 'paused' ? { state: 'out', now, why: 'It is paused already' } : step('Sleeps, bids very low', scenario(l, 'suppress'), { many: 'suppress', stops: true })
      if (want === 'pause') return l.status === 'paused' ? same : step('Paused', campaign(l, { status: 'PAUSED' }, { now: true }), { stops: true })
      return step('Archived', campaign(l, { status: 'ARCHIVED' }, { now: true }), { stops: true })
    }
    case 'acos': {
      if (asked.acos === undefined) return same
      const was = s?.targetAcosPct ?? null
      if (was === asked.acos) return same
      return step(asked.acos == null ? 'None' : `${asked.acos}%`, automation(l, { targetAcos: asked.acos == null ? null : asked.acos / 100 }), { note: 'Only in Nexus', back: automation(l, { targetAcos: was == null ? null : was / 100 }) })
    }
    case 'bids': case 'limits': {
      const want = asked[k]
      if (!want) return same
      const [min, max] = [want.min, want.max].map((n) => (n == null ? null : cents(l, n)))
      const [wasMin, wasMax] = k === 'bids' ? [s?.minBidCents ?? null, s?.maxBidCents ?? null] : [s?.minBudgetCents ?? null, s?.maxBudgetCents ?? null]
      if (min === wasMin && max === wasMax) return same
      const body = (a: number | null, b: number | null) => (k === 'bids' ? { minBidCents: a, maxBidCents: b } : { minBudgetCents: a, maxBudgetCents: b })
      return step(span(min, max, m), guardrails(l, body(min!, max!)), { back: guardrails(l, body(wasMin, wasMax)) })
    }
    case 'places': {
      const was = s?.places, want = asked.places ?? {}
      if (!was) return { state: 'out', now, why: 'It has no places' }
      const moved = (['top', 'rest', 'page'] as const).filter((x) => want[x] != null && want[x] !== was[x])
      if (!moved.length) return same
      const pick = (from: Partial<Record<Lane, number>>) => Object.fromEntries(moved.map((x) => [x, from[x]!])) as Partial<Record<Lane, number>>
      const req = (from: Partial<Record<Lane, number>>): Req => ({ method: 'PATCH', path: `${A}/campaigns/${encodeURIComponent(l.id)}/placements`, body: PLACES_BODY(pick(from)) })
      return step(placesWords({ ...was, ...want }), req(want), { back: req(was) })
    }
    case 'type': {
      if (!asked.type) return same
      const code = ({ down_only: 'LEGACY_FOR_SALES', up_and_down: 'AUTO_FOR_SALES', fixed: 'MANUAL' } as Record<string, BiddingType>)[s?.biddingType ?? '']
      return code === asked.type ? same : step(TYPE_WORDS[asked.type], campaign(l, { biddingStrategy: asked.type }))
    }
    case 'may': {
      if (!asked.may) return same
      if (isEbay(l)) {
        const locked = l.auto?.ebay?.protected ?? l.access.mayWrite === 'only_you'
        if (locked === !asked.may.on) return same
        const put = (on: boolean): Req => ({ method: 'PUT', path: `${E}/campaigns/${encodeURIComponent(l.id)}/automation-policy`, body: { protected: !on } })
        return step(asked.may.on ? 'Yes' : 'No, only you', put(asked.may.on), { back: put(!asked.may.on) })
      }
      const isOn = l.access.mayWrite === 'yes'
      if (isOn === asked.may.on && !isTest(l)) return same
      const it = step(asked.may.on ? 'Yes' : l.low && asked.may.lowFirst ? 'Bids back first, then No' : 'No, only you', liveWrites(l, asked.may.on), { many: asked.may.on ? 'live-on' : 'live-off', back: liveWrites(l, !asked.may.on) })
      if (it.state !== 'change' || asked.may.on || !l.low || !asked.may.lowFirst) return it
      const first: Step = { id: `low:${l.key}`, kind: 'onoff', line: l, now: 'Bids very low', next: 'The old bids come back', to: 'shop', req: scenario(l, 'restore'), many: 'restore' }
      return { state: 'change', step: { ...it.step, after: first.id }, first }
    }
    case 'portfolio': {
      if (asked.portfolio === undefined) return same
      if ((l.portfolio?.id ?? null) === (asked.portfolio?.id ?? null)) return same
      return step(asked.portfolio?.name ?? 'None', campaign(l, { portfolioId: asked.portfolio?.id ?? null }))
    }
    case 'self': return asked.self === undefined || asked.self === (s?.bidsByItself ?? false) ? same : step(asked.self ? 'On' : 'Off', automation(l, { bidAutomation: asked.self }), { back: automation(l, { bidAutomation: !asked.self }) })
    case 'algo': return asked.algo === undefined || asked.algo === (s?.bidGoal ?? null) ? same : step(goalWords(asked.algo), automation(l, { bidAlgorithm: asked.algo }), { back: automation(l, { bidAlgorithm: s?.bidGoal ?? null }) })
    case 'rule': {
      const has = [...(o.budgetRules ?? [])], want = asked.rule ?? {}
      const next = [...new Set([...has.filter((id) => want[id] !== false), ...Object.keys(want).filter((id) => want[id])])]
      if (next.length === has.length && next.every((id) => has.includes(id))) return same
      const words = (n: number) => `${n} budget ${n === 1 ? 'rule' : 'rules'}`
      const put = (ruleIds: string[]): Req => ({ method: 'POST', path: `${A}/campaign-rule-assignments/bulk`, body: { kind: 'budget', changes: [{ campaignId: l.id, ruleIds }] } })
      const it = step(words(next.length), put(next), { many: 'rules', back: put(has) })
      return it.state === 'change' ? { ...it, step: { ...it.step, now: words(has.length) } } : it
    }
    case 'rate': case 'rates': case 'agent': return same
  }
}

/** One request and the steps it does. Steps that the server takes together go in one. */
export interface Job { steps: Step[]; req: Req }
/** At most this many campaigns in one request, and this many bids (they are one press): the answer still names each one. */
const TOGETHER = 100, BIDS_TOGETHER = 10_000
export function jobsOf(steps: readonly Step[]): Job[] {
  const jobs: Job[] = [], open = new Map<string, Job>()
  for (const s of steps) {
    const at = s.many && open.get(s.many)
    if (!s.many) { jobs.push({ steps: [s], req: s.req }); continue }
    if (!at || at.steps.length >= (s.many === 'bids' ? BIDS_TOGETHER : TOGETHER)) { const job = { steps: [s], req: s.req }; open.set(s.many, job); jobs.push(job); continue }
    at.steps.push(s)
    const a = at.req.body, b = s.req.body
    // The one list both bodies carry (`campaignIds`, `changes`, `entries`, `updates`) grows; all else is the same.
    const list = Object.keys(b).find((k) => Array.isArray(b[k]))!
    at.req = { ...at.req, body: { ...a, [list]: [...(a[list] as unknown[]), ...(b[list] as unknown[])] } }
  }
  return jobs
}

/** The way back of steps, as steps of their own (only the ones that carry one). */
export const backSteps = (steps: readonly Step[]): Step[] => steps.filter((s) => s.back).map((s) => ({ ...s, id: `back:${s.id}`, now: s.next, next: s.now, req: s.back!, back: undefined, past: undefined, after: undefined, many: s.many === 'live-on' ? 'live-off' : s.many === 'live-off' ? 'live-on' : s.many }))
