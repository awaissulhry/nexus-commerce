/**
 * The seven kinds of rule: their words, the numbers they can check, what they can do and the ready rules they start from.
 * One maker reads this file; a kind has no page of its own.
 *
 * `metric`, `op` and the action keys are the words a stored rule carries: never change them. The labels are for people.
 */
import type { RuleKind, RulePlaceKey } from '@nexus/shared/ads-rule-maker'
import { TARGET_PERFORMANCE_FLOOR, WASTING_FLOOR } from '@nexus/shared/ads-rule-window'

export type { RuleKind } from '@nexus/shared/ads-rule-maker'
export type Unit = 'eur' | 'pct' | ''
/** `small`: the label inside a sentence. */
export interface Metric { metric: string; label: string; unit: Unit; hint?: string; small?: string }
export interface Act {
  op: string
  label: string
  /** 'none': it works out its own number. */
  unit: 'eur' | 'pct' | 'none'
  words: (v: string) => string
  /** One line under the picked action; it changes with the number. `e`: the sign of the market's money. */
  note: (v: string, e: string) => string
  /** Nexus cannot do it yet: listed with its reason, never picked. A stored rule keeps it. */
  planned?: string
}
export interface StartCheck { metric: string; op: string; value: string; scope?: 'campaign' | RulePlaceKey }
export interface Starter { name: string; says: string; checks: StartCheck[]; act?: { op: string; value: string; place?: RulePlaceKey }; days?: string }
/** What Nexus asks for before it looks at the checks. A check can ask for more, never for less (`soft`: the number per check). */
export interface Floor { chips: string[]; note: string; soft?: Record<string, number>; /** "None of them …" */ none: string; /** "31: …", the ones Nexus never looks at */ out: string }
export interface Kind {
  kind: RuleKind
  /** Its list of rules, under `RULES_ROOT`; some lists are one view of a page. */
  list: string
  title: string
  sub: string
  thing: string
  things: string
  /** What a rule of this kind changes. */
  moves: 'bid' | 'budget' | 'place' | 'harvest' | 'negative'
  /** It works with ad groups, not with campaigns. */
  groups: boolean
  metrics: Metric[]
  acts: Act[]
  starters: Starter[]
  floor: Floor
  /** The days a person can choose; null when Nexus fixes them. */
  days: string | null
  /** Its name when the page opens on the first ready rule. */
  name: string
  low?: string
  high?: string
}

const M = {
  acos: { metric: 'ACOS', label: 'ACoS', unit: 'pct', hint: 'Ad cost out of €100 sales', small: 'ACoS' },
  roas: { metric: 'ROAS', label: 'ROAS', unit: '', hint: 'Sales for €1 of ads', small: 'ROAS' },
  spend: { metric: 'Spend', label: 'Spend', unit: 'eur' },
  sales: { metric: 'Sales', label: 'Sales', unit: 'eur' },
  orders: { metric: 'Orders', label: 'Orders', unit: '' },
  ppc: { metric: 'PPC Orders', label: 'Orders from ads', unit: '' },
  clicks: { metric: 'Clicks', label: 'Clicks', unit: '' },
  views: { metric: 'Impressions', label: 'Views', unit: '' },
  ctr: { metric: 'CTR', label: 'Clicks per 100 views', unit: 'pct' },
  cvr: { metric: 'CVR', label: 'Orders per 100 clicks', unit: 'pct' },
  cpc: { metric: 'CPC', label: 'Price of a click', unit: 'eur' },
  bid: { metric: 'Current Bid', label: 'Bid now', unit: 'eur' },
  used: { metric: 'Budget Utilization', label: 'Budget used', unit: 'pct' },
  share: { metric: 'Share of Voice', label: 'Our share of views', unit: 'pct' },
  best: { metric: 'Campaign Concentration', label: 'Share of our best campaign', unit: 'pct' },
  volume: { metric: 'Search Volume', label: 'Searches a week', unit: '' },
  organic: { metric: 'Organic Rank', label: 'Place in normal results', unit: '' },
  sponsored: { metric: 'Sponsored Rank', label: 'Place in ads', unit: '' },
  moved: { metric: 'Rank Change', label: 'Change of place', unit: '' },
} satisfies Record<string, Metric>
const BASE: Metric[] = [M.acos, M.roas, M.spend, M.sales, M.orders, M.ppc, M.clicks, M.views, M.ctr, M.cvr, M.cpc]

export const OPS = [
  { op: 'gt', label: 'is more than', say: 'over' }, { op: 'gte', label: 'is at least', say: 'at least' }, { op: 'lt', label: 'is less than', say: 'under' },
  { op: 'lte', label: 'is at most', say: 'at most' }, { op: 'eq', label: 'is exactly', say: 'exactly' }, { op: 'ne', label: 'is not', say: 'not' },
]
/** The places of a Sponsored Products ad; the first is the campaign as a whole (a check only). */
export const PLACES: Array<{ key: 'campaign' | RulePlaceKey; label: string; say: string }> = [
  { key: 'campaign', label: 'Whole campaign', say: 'the whole campaign' }, { key: 'tos', label: 'Top of search', say: 'top of search' },
  { key: 'ros', label: 'Rest of search', say: 'rest of search' }, { key: 'pdp', label: 'Product pages', say: 'product pages' },
]

/** A typed number, or 0: for a sentence only, never for what is saved. */
export const loose = (v: string): number => { const x = Number(String(v).replace(',', '.')); return Number.isFinite(x) ? x : 0 }
const money = (v: number, e: string) => `${e}${Math.max(0, v).toFixed(2)}`
/** "For example €0.60 becomes €0.51." */
const example = (from: number, f: (from: number, v: number) => number, tail = '') => (v: string, e: string) => `For example ${money(from, e)} becomes ${money(f(from, loose(v)), e)}.${tail}`
const up = (a: number, v: number) => a * (1 + v / 100), down = (a: number, v: number) => a * (1 - v / 100)

const BID_ACTS: Act[] = [
  { op: 'decPct', label: 'Lower the bid by', unit: 'pct', words: (v) => `lower its bid by ${v}%`, note: example(0.6, down) },
  { op: 'incPct', label: 'Raise the bid by', unit: 'pct', words: (v) => `raise its bid by ${v}%`, note: example(0.6, up) },
  { op: 'set', label: 'Set the bid to', unit: 'eur', words: (v) => `set its bid to ${v}`, note: () => 'Every keyword that fits gets this bid. The old bid does not matter.' },
  { op: 'incAbs', label: 'Raise the bid by (€)', unit: 'eur', words: (v) => `raise its bid by ${v}`, note: example(0.6, (a, v) => a + v) },
  { op: 'decAbs', label: 'Lower the bid by (€)', unit: 'eur', words: (v) => `lower its bid by ${v}`, note: example(0.6, (a, v) => a - v) },
  { op: 'targetAcos', label: 'Fit an ACoS, from the click price', unit: 'pct', words: (v) => `set the bid that fits an ACoS of ${v}%`, note: (v) => `Starts from what a click really costs. ACoS ${loose(v) * 2}% is double your ${loose(v)}%, so the bid is half of it. No sale = no answer: the bid stays.` },
  { op: 'curBidTargetAcos', label: 'Fit an ACoS, from the bid now', unit: 'pct', words: (v) => `move the bid towards an ACoS of ${v}%`, note: (v) => `Starts from the bid now. ACoS ${loose(v) * 2}% is double your ${loose(v)}%, so the bid is cut in half. No sale = no answer: the bid stays.` },
  { op: 'setCpc', label: 'Set the bid to the real click price', unit: 'none', words: () => 'set its bid to what a click really costs', note: () => 'What you really paid for a click in these days. Often a little less than the bid.' },
  { op: 'revPerClick', label: 'Set the bid to what a click earns', unit: 'none', words: () => 'set its bid to what a click earns', note: () => 'Sales divided by clicks. Above this bid the ads cost more than they sell. No sale = no answer: the bid stays.' },
  { op: 'pauseTarget', label: 'Pause the keyword', unit: 'none', words: () => 'pause it', note: () => 'Always asks you first, also on Auto. Amazon must learn again when it starts later. A very low bid is softer.' },
  { op: 'enableTarget', label: 'Start the keyword again', unit: 'none', words: () => 'start it again', note: () => 'A rule sees only keywords that run, so today it never finds a paused one.', planned: 'Planned. Today a rule sees only keywords that run, so it never finds a paused one.' },
]
const FROM_START = ' It counts from the start value of the campaign, so it does not add up day after day. A campaign without a start value counts from its budget now: there it adds up.'
const BUDGET_ACTS: Act[] = [
  { op: 'incPct', label: 'Raise the budget by', unit: 'pct', words: (v) => `raise its budget by ${v}%`, note: example(10, up, FROM_START) },
  { op: 'decPct', label: 'Lower the budget by', unit: 'pct', words: (v) => `lower its budget by ${v}%`, note: example(10, down, FROM_START) },
  { op: 'set', label: 'Set the budget to', unit: 'eur', words: (v) => `set its budget to ${v}`, note: () => 'Every campaign that fits gets this budget a day.' },
  { op: 'incAbs', label: 'Raise the budget by (€)', unit: 'eur', words: (v) => `raise its budget by ${v}`, note: example(10, (a, v) => a + v, FROM_START) },
  { op: 'decAbs', label: 'Lower the budget by (€)', unit: 'eur', words: (v) => `lower its budget by ${v}`, note: example(10, (a, v) => a - v, FROM_START) },
]
const PLACE_ACTS: Act[] = [
  { op: 'decPct', label: 'Lower by', unit: 'pct', words: (v) => `lower it by ${v}%`, note: (v) => `A part of the % now: 50% becomes ${Math.round(down(50, loose(v)))}%, not ${50 - loose(v)}%.` },
  { op: 'incPct', label: 'Raise by', unit: 'pct', words: (v) => `raise it by ${v}%`, note: (v) => `A part of the % now: 50% becomes ${Math.round(up(50, loose(v)))}%, not ${50 + loose(v)}%. 0% stays 0%.` },
  { op: 'set', label: 'Set to', unit: 'pct', words: (v) => `set it to ${v}%`, note: (v) => `The old % does not matter. ${loose(v)}% means: a click there may cost ${loose(v)}% more than the bid.` },
]

const KEYWORD_FLOOR: Floor = {
  chips: ['the keyword runs', `${TARGET_PERFORMANCE_FLOOR.minClicks} ${TARGET_PERFORMANCE_FLOOR.minClicks === 1 ? 'click' : 'clicks'} or more`],
  note: 'No sale means no ACoS, so an ACoS check never finds such a keyword.', none: 'had a click', out: 'without a click',
}
const TIGHTER = 'Your checks can ask for more, never for less.'
const WASTE_MONEY = WASTING_FLOOR.minSpendCents / 100
const c = (metric: string, op: string, value: string, scope?: StartCheck['scope']): StartCheck => ({ metric, op, value, ...(scope ? { scope } : {}) })

export const KINDS: Record<RuleKind, Kind> = {
  bid: {
    kind: 'bid', list: 'bid', title: 'New bid rule', sub: 'Tell Nexus when to raise or lower a bid. It checks every keyword for you.', thing: 'keyword', things: 'keywords', moves: 'bid', groups: false,
    metrics: [...BASE, M.bid], acts: BID_ACTS, floor: KEYWORD_FLOOR, days: '14', name: 'Too expensive, bid down', low: 'Lowest bid', high: 'Highest bid',
    starters: [
      { name: 'Lower what is too expensive', says: 'ACoS over 35% and 10 clicks: bid down 15%', checks: [c('ACOS', 'gt', '35'), c('Clicks', 'gte', '10')], act: { op: 'decPct', value: '15' } },
      { name: 'Push what sells well', says: 'ACoS under 20% and 2 orders: bid up 10%', checks: [c('ACOS', 'lt', '20'), c('Orders', 'gte', '2')], act: { op: 'incPct', value: '10' } },
      { name: 'Stop clicks that never buy', says: '€5 spent, 10 clicks, no sale: bid to €0.05', checks: [c('Spend', 'gte', '5'), c('Clicks', 'gte', '10'), c('Sales', 'eq', '0')], act: { op: 'set', value: '0.05' } },
      { name: 'Go to 25% ACoS', says: '10 clicks: the bid that fits 25%', checks: [c('Clicks', 'gte', '10')], act: { op: 'targetAcos', value: '25' } },
      { name: 'Bid what a click earns', says: 'ACoS over 30%: the bid can go up, too', checks: [c('ACOS', 'gt', '30'), c('Clicks', 'gte', '10')], act: { op: 'revPerClick', value: '' } },
    ],
  },
  budget: {
    kind: 'budget', list: 'budget', title: 'New budget rule', sub: 'Give more money to campaigns that sell, and less to campaigns that do not.', thing: 'campaign', things: 'campaigns', moves: 'budget', groups: false,
    metrics: [M.used, ...BASE], acts: BUDGET_ACTS, days: '7', name: 'Feed the winners', low: 'Lowest budget a day', high: 'Highest budget a day',
    floor: { chips: ['the campaign runs', 'spent money in these days'], note: 'Budget used = the spend of a normal day out of the budget now. It can be over 100%.', none: 'spent money', out: 'without spend' },
    starters: [
      { name: 'Feed the winners', says: 'ACoS at most 20%, 2 orders, budget 90% used: 20% more', checks: [c('ACOS', 'lte', '20'), c('Orders', 'gte', '2'), c('Budget Utilization', 'gte', '90')], act: { op: 'incPct', value: '20' } },
      { name: 'Trim what is too expensive', says: 'ACoS at least 40% on €50: 15% less', checks: [c('ACOS', 'gte', '40'), c('Spend', 'gte', '50')], act: { op: 'decPct', value: '15' } },
      { name: 'Take back sleeping money', says: 'Under 10% used: 25% less', checks: [c('Budget Utilization', 'lte', '10'), c('Spend', 'gte', '5')], act: { op: 'decPct', value: '25' } },
    ],
  },
  placement: {
    kind: 'placement', list: 'placement', title: 'New placement rule', sub: 'Pay more for the places that sell, and less for the places that do not.', thing: 'campaign', things: 'campaigns', moves: 'place', groups: false,
    metrics: [M.acos, M.roas, M.sales, M.spend, M.orders, M.cvr, M.ctr, M.cpc, M.clicks, M.views], acts: PLACE_ACTS, days: '7', name: 'No sale in rest of search', low: 'Lowest %', high: 'Highest %',
    floor: { chips: ['spent money in these days'], note: 'A place without numbers is not a zero. Nexus leaves it alone.', none: 'spent money', out: 'without spend' },
    starters: [
      { name: 'Clicks without a sale', says: 'No sale on 20 clicks: rest of search down 30%', checks: [c('Sales', 'eq', '0', 'ros'), c('Clicks', 'gte', '20', 'ros')], act: { op: 'decPct', value: '30', place: 'ros' } },
      { name: 'Push good sellers on product pages', says: 'ACoS at most 25%, 2 orders in 30 days: 25%', checks: [c('ACOS', 'lte', '25'), c('Orders', 'gte', '2')], act: { op: 'set', value: '25', place: 'pdp' }, days: '30' },
      { name: 'Seen but not clicked', says: 'Under 0.3 clicks per 100 views: rest of search 0%', checks: [c('CTR', 'lte', '0.3'), c('Impressions', 'gte', '500')], act: { op: 'set', value: '0', place: 'ros' } },
    ],
  },
  'keyword-harvesting': {
    kind: 'keyword-harvesting', list: 'keyword-harvest?view=rules', title: 'New harvest rule', sub: 'When a search sells, Nexus makes it a keyword of its own and stops paying for it twice.', thing: 'search', things: 'searches', moves: 'harvest', groups: true,
    metrics: BASE, acts: [], days: null, name: 'Harvest what sold twice',
    floor: { chips: ['2 orders or more'], note: TIGHTER, soft: { 'PPC Orders': 2, Orders: 2 }, none: 'sold 2 times', out: 'sold less than 2 times' },
    starters: [
      { name: 'Proven winners', says: '2 orders and ACoS at most 30%', checks: [c('PPC Orders', 'gte', '2'), c('ACOS', 'lte', '30')] },
      { name: 'Strict', says: '3 orders and ACoS at most 20%', checks: [c('PPC Orders', 'gte', '3'), c('ACOS', 'lte', '20')] },
      { name: 'With enough proof', says: '2 orders and at least 10 clicks', checks: [c('PPC Orders', 'gte', '2'), c('Clicks', 'gte', '10')] },
    ],
  },
  'negative-targeting': {
    kind: 'negative-targeting', list: 'negative-targeting?view=rules', title: 'New negative rule', sub: 'When a search costs money and never sells, Nexus blocks it.', thing: 'search', things: 'searches', moves: 'negative', groups: true,
    metrics: BASE, acts: [], days: null, name: 'Block what never sells',
    floor: { chips: ['no order', `${WASTING_FLOOR.minClicks} clicks or more`, `€${WASTE_MONEY} spent or more`], note: TIGHTER, soft: { Clicks: WASTING_FLOOR.minClicks, Spend: WASTE_MONEY }, none: `cost €${WASTE_MONEY} and sold nothing`, out: `sold, or cost less than €${WASTE_MONEY}` },
    starters: [
      { name: 'Wasted money', says: 'No sale, 5 clicks, €3 spent', checks: [c('Sales', 'eq', '0'), c('Clicks', 'gte', '5'), c('Spend', 'gte', '3')] },
      { name: 'Clear waste only', says: 'No sale, 10 clicks, €10 spent', checks: [c('Sales', 'eq', '0'), c('Clicks', 'gte', '10'), c('Spend', 'gte', '10')] },
      { name: 'Many clicks, no sale', says: 'No sale on 20 clicks', checks: [c('Sales', 'eq', '0'), c('Clicks', 'gte', '20')] },
    ],
  },
  sov: {
    kind: 'sov', list: 'keyword-tracker?view=rules', title: 'New share rule', sub: 'Bid more where buyers do not see us, and less where we already lead.', thing: 'keyword', things: 'keywords', moves: 'bid', groups: false,
    metrics: [M.share, M.best, M.acos, M.spend, M.sales, M.orders], acts: BID_ACTS, days: null, name: 'Be seen more', low: 'Lowest bid', high: 'Highest bid',
    floor: { chips: ['the keyword runs', 'Amazon gave a share for it'], note: 'No number is not a zero. Nexus leaves such a keyword alone.', none: 'have a share from Amazon', out: 'without a share from Amazon' },
    starters: [
      { name: 'Hardly seen', says: 'Share under 1% on €5 spend: bid up 15%', checks: [c('Share of Voice', 'lt', '1'), c('Spend', 'gte', '5')], act: { op: 'incPct', value: '15' } },
      { name: 'Already leading', says: 'Share at least 3% on €10: bid down 10%', checks: [c('Share of Voice', 'gte', '3'), c('Spend', 'gte', '10')], act: { op: 'decPct', value: '10' } },
    ],
  },
  'keyword-tracker': {
    kind: 'keyword-tracker', list: 'keyword-tracker?view=rules', title: 'New search rule', sub: 'Change bids when more or fewer people search for a word.', thing: 'keyword', things: 'keywords', moves: 'bid', groups: false,
    metrics: [M.volume, M.organic, M.sponsored, M.moved, M.acos, M.spend], acts: BID_ACTS, days: null, name: 'Follow the season', low: 'Lowest bid', high: 'Highest bid',
    floor: { chips: ['the keyword runs', 'its number is not older than 14 days'], note: 'No number is not a zero. Nexus leaves such a keyword alone.', none: 'have search numbers', out: 'without search numbers' },
    starters: [{ name: 'Season starts', says: '2,000 searches a week and ACoS under 25%: bid up 10%', checks: [c('Search Volume', 'gte', '2000'), c('ACOS', 'lt', '25')], act: { op: 'incPct', value: '10' } }],
  },
}

/** The addresses of the maker. The last part names the kind; changing a rule is the same address with `?ruleId=`. */
export const MAKER_PATH: Record<RuleKind, string> = {
  bid: 'bid/new-bid', budget: 'budget/new-budget', placement: 'placement/new-placement', 'keyword-harvesting': 'keyword-harvest/new-keyword-harvesting',
  'negative-targeting': 'negative-targeting/new-negative-targeting', sov: 'keyword-tracker/new-sov', 'keyword-tracker': 'keyword-tracker/new-keyword-tracker',
}
export const RULES_ROOT = '/marketing/ads/rules-automation'
/** The list of a kind; `rule`: with that rule open, and `saved`: the list says once that it was made or changed. */
export const listHref = (kind: RuleKind, q: { rule?: string | null; tab?: string; saved?: 'made' | 'changed' } = {}): string => {
  const [path, view] = KINDS[kind].list.split('?'), p = new URLSearchParams(view)
  if (q.rule) { p.set('rule', q.rule); p.set('tab', q.tab ?? 'overview') }
  if (q.saved) p.set('saved', q.saved)
  return `${RULES_ROOT}/${path}${p.size ? `?${p}` : ''}`
}
export const makerHref = (kind: RuleKind, q: { ruleId?: string | null; market?: string | null } = {}): string => {
  const p = new URLSearchParams()
  if (q.ruleId) p.set('ruleId', q.ruleId)
  if (q.market && q.market !== 'all') p.set('market', q.market)
  return `${RULES_ROOT}/${MAKER_PATH[kind]}${p.size ? `?${p}` : ''}`
}

/** A check a rule may carry that its kind does not offer (an old rule): it keeps its own name, and is saved as it is. */
export const metricOf = (k: Kind, metric: string): Metric => k.metrics.find((m) => m.metric === metric) ?? Object.values(M as Record<string, Metric>).find((m) => m.metric === metric) ?? { metric, label: metric, unit: '' }
export const actOf = (k: Kind, op: string): Act => k.acts.find((a) => a.op === op) ?? { op, label: op, unit: 'eur', words: (v) => `${op} ${v}`.trim(), note: () => 'This page does not know this action. It is kept as it is.' }
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
/** Words written with €, for a market with other money. */
export const inSign = (text: string, sign: string): string => (sign === '€' ? text : text.replace(/€/g, sign))
/** The sign of a market's money. A rule for every market is written in euro, as its stored numbers are. */
export const signOf = (market: string | null | undefined): string => (market === 'UK' || market === 'GB' ? '£' : '€')
