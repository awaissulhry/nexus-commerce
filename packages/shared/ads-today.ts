/**
 * ads-today.ts — what needs a person today: the questions Nexus asks (Suggestions), what goes wrong (Alerts & health) and what
 * changed the ads (Change log), for Amazon and eBay in one shape. The API answers with these types (GET /api/advertising/today/…).
 *
 * The same rules as in ads-places.ts: a number nobody read is null, money of two currencies is never added, percent is in
 * points, money is in the smallest unit of its currency.
 */
import type { AdsManagerRef } from './ads-manager.js'
import type { AdsTaxPair } from './ads-places.js'

// ── questions ───────────────────────────────────────────────────────────────────────────────────

/** What a question is about; the tabs of the page. */
export const ADS_TODAY_KINDS = ['bid', 'budget', 'place', 'new', 'block', 'ai', 'other'] as const
export type AdsTodayKind = (typeof ADS_TODAY_KINDS)[number]

/**
 * Where a question lives. Each is read on its own, so that a slow or broken one never holds the others.
 *   rule   a rule of Amazon        goal   an AI goal           idea   an idea of Nexus itself, counted new at each read
 *   ebay   a rule of eBay          asked  a request in Approvals about ads (Claude, a helper)
 */
export const ADS_TODAY_FROM = ['rule', 'goal', 'idea', 'ebay', 'asked'] as const
export type AdsTodayFrom = (typeof ADS_TODAY_FROM)[number]

/** waiting · you: a person said yes · no · old: not true any more · quiet: nobody asks about it for a while. */
export const ADS_TODAY_VIEWS = ['waiting', 'you', 'no', 'old', 'quiet'] as const
export type AdsTodayView = (typeof ADS_TODAY_VIEWS)[number]

/** What a yes does. `look`: only an idea, nothing to press. */
export type AdsTodayDoes = 'bid' | 'rate' | 'budget' | 'place' | 'keyword' | 'block' | 'pause' | 'start' | 'ad_out' | 'low' | 'goal' | 'sweep' | 'look' | 'other'

export interface AdsTodayValue { unit: 'money' | 'percent' | 'word'; v: number | string; /** The upper end of a range. */ to?: number }

export interface AdsTodayNumbers { days: number; views: number | null; clicks: number | null; spendCents: number | null; salesCents: number | null; orders: number | null }

/** `cents`: a month. `pure`: it brought no sale at all, so a yes costs none. `most`: the upper end, not a forecast. */
export interface AdsTodayMoney { cents: number; way: 'less' | 'more' | 'move'; pure?: true; most?: true }

export interface AdsTodayLand { campaign: string | null; group: string | null; match: string | null; bidCents?: number | null }

/** What became of a yes at the shop. `held`: Nexus' own check said no. `skipped`: there was nothing to send any more. */
export type AdsTodayShop = 'arrived' | 'on_its_way' | 'held' | 'refused' | 'skipped' | 'not_known' | 'test'

export interface AdsTodayDone {
  at: string
  /** The person, by name when it is known. */
  who: string | null
  shop: AdsTodayShop | null
  /** Why it did not arrive, in the words of the shop or of Nexus. */
  error: string | null
  from: AdsTodayValue | null
  to: AdsTodayValue | null
  /** A limit changed the number on its way. */
  note: string | null
  /** `id`: what the way back takes; `until`: how long. `via`: whose way back. */
  back: { id: string; until: string | null; via: 'log' | 'ebay' } | null
  /** It went back already. */
  returned: boolean
}

export interface AdsTodayAsk {
  /** `rule:ckx…`: the place it lives in and its own id there. */
  id: string
  from: AdsTodayFrom
  ref: string
  kind: AdsTodayKind
  does: AdsTodayDoes
  channel: 'amazon' | 'ebay'
  /** Null: more than one market, or not known. */
  market: string | null
  currency: string | null
  name: string
  match: string | null
  /** The place in the search, with `place`. */
  lane: string | null
  campaign: (AdsManagerRef & { channel?: 'ebay' }) | null
  group: AdsManagerRef | null
  /** The keyword or target it is about, by Nexus' own id: it can be paused or put low from here. */
  target?: string
  /** The product most of its ads are for. */
  product: AdsManagerRef | null
  portfolio: AdsManagerRef | null
  by: { kind: 'rule' | 'ebay_rule' | 'goal' | 'claude' | 'brain' | 'idea' | 'helper'; id: string | null; name: string }
  /** The reason in the words its asker wrote; the page says it in plain words. */
  why: string | null
  /** What the rule checks, in its own short form: "PPC Orders >= 2, ACoS <= 40%", and over which days. */
  checks: string | null
  over: string | null
  now: AdsTodayValue | null
  next: AdsTodayValue | null
  money: AdsTodayMoney | null
  /** Trailing days of what it is about; null: nobody measured it. */
  numbers: AdsTodayNumbers | null
  /** Percent points: the goal its ACoS is measured against, and whose goal it is. */
  goal: { pct: number; from: 'campaign' | 'rule' } | null
  /** A listing of eBay: what a sale leaves for ads now, percent: the number in force, and both. */
  leavesPct?: number | null
  leavesTax?: AdsTaxPair
  /** Searches a week at the market, and the week's first day. */
  volume: { n: number; week: string | null } | null
  askedAt: string
  /** The last time a rule still wanted it. */
  seenAt: string | null
  strong: 'high' | 'medium' | 'low' | null
  /** A yes goes to the shop at once: there are no seconds to stop it. */
  atOnce: boolean
  /** One yes sends this many changes (all bids of a campaign). */
  set: number | null
  /** Why a yes is not possible; a no always is. */
  noYes: string | null
  /**
   * What it is about, in one short word: it goes back with a yes, so a yes is one to what stood here and to nothing newer (yes-shown.ts).
   * `stampMoney`: with its amounts, only for who may see money. `says`: eBay, the value of now and the new one in the words of its rule.
   */
  stamp?: string
  stampMoney?: string
  says?: { now?: string; next?: string }
  /** A person may write a number of their own. */
  own: boolean
  /** Where a new keyword or a block goes. */
  lands: AdsTodayLand[]
  /** The body an idea sends with its yes. */
  apply?: { kind: string; payload: unknown }
  done?: AdsTodayDone
  /** Quiet: until when; null: for good. */
  quiet?: { until: string | null; by: string | null; id: string }
}

export interface AdsTodayAsks {
  at: string
  from: AdsTodayFrom
  view: AdsTodayView
  items: AdsTodayAsk[]
  /** All there are; more than `items`: the list is cut. */
  total: number
  /** What the reader left out, and why (`idea` only). */
  leftOut?: { total: number; by: Record<string, number> }
  /** Requests about other parts of Nexus that wait in Approvals (`asked` only). */
  elsewhere?: number
}

// ── how far may Nexus go ────────────────────────────────────────────────────────────────────────

export const ADS_TODAY_STEPS = ['OFF', 'WATCH', 'ASK', 'AUTO'] as const
export type AdsTodayStep = (typeof ADS_TODAY_STEPS)[number]

export interface AdsTodayRule {
  id: string
  name: string
  step: AdsTodayStep
  channel: 'amazon' | 'ebay'
  from: 'rule' | 'goal'
  /** Why it may not be set to Auto now; null: it may. */
  closed: string | null
  /** Changes it made alone, 7 days; null: not counted. */
  alone7d: number | null
  /** Yes and no it got, 30 days. */
  yes: number
  no: number
  /** What its own limits are, the ends of the numbers it holds. */
  limits: { maxStepPct: number | null; maxADay: number | null; minCents: number | null; maxCents: number | null } | null
}
export interface AdsTodayKindLine {
  kind: AdsTodayKind
  /** The strongest step of its rules: what is true today, not a setting. */
  step: AdsTodayStep
  /** How many rules stand on each step. */
  steps: Record<AdsTodayStep, number>
  /** Changes made alone, 7 days, by rules of this kind and by the engines of Nexus. */
  alone7d: number
  rules: AdsTodayRule[]
}
export interface AdsTodayKinds { at: string; kinds: AdsTodayKindLine[]; /** The parts that could not be read. */ unread: string[] }

/** Did it help? Only what Nexus did alone, after its days are over. */
export type AdsTodayHelp = 'better' | 'same' | 'worse' | 'few'
export interface AdsTodayJudge {
  days: number
  counts: Record<AdsTodayHelp, number>
  /** What the judge would have put back, and what it did put back. */
  wouldBack: number
  putBack: number
  step: AdsTodayStep
  /** Why its switch may not go further here. */
  closed: string | null
}

// ── alerts ──────────────────────────────────────────────────────────────────────────────────────

/** Every kind of trouble there is a read for. The words and the order are the page's. */
export const ADS_TODAY_TROUBLES = [
  'no_sale', 'too_expensive', 'spend_jump', 'sales_drop', 'month_budget', 'month_goes_on', 'still_paused', 'out_of_budget',
  'sold_out', 'buy_box', 'old_stock', 'still_low',
  'ebay_over_limit', 'ebay_over_earn', 'ebay_fees_jump', 'ebay_clicks_fell', 'ebay_ended',
  'changed_there', 'not_compared',
] as const
export type AdsTodayTrouble = (typeof ADS_TODAY_TROUBLES)[number]

/** What a button of an alert writes, line by line. */
export type AdsTodayRepair = 'bids_low' | 'bids_down' | 'give_back' | 'budget_more' | 'budget_down' | 'month_more' | 'block' | 'drift_back' | 'drift_keep' | 'look'

export interface AdsTodayAlertLine {
  id: string
  name: string
  campaign: AdsManagerRef | null
  /** Under these heads of its choice: now, new, and one more number that explains it. */
  now: AdsTodayValue | null
  next: AdsTodayValue | null
  more: AdsTodayValue | null
}
export interface AdsTodayChoice { repair: AdsTodayRepair; /** Which number `more` holds. */ more: 'acos' | 'cost' | 'clicks' | 'sales' | 'limit' | 'empty_at' | null; lines: AdsTodayAlertLine[]; /** Why it cannot be done here. */ held: string | null; /** Not in `lines`: ads that only Amazon's own pages can change, lines that are at a limit of the person already, and bids that moved this way in the last days, which the numbers do not show yet. */ out?: { other: number; limit: number; lately: number } }
export interface AdsTodayAlert {
  /** Stable for the same trouble at the same place: a mark holds on to it. */
  id: string
  trouble: AdsTodayTrouble
  serious: boolean
  channel: 'amazon' | 'ebay'
  market: string | null
  currency: string | null
  product: AdsManagerRef | null
  campaigns: AdsManagerRef[]
  /** The numbers its sentence is made of. */
  facts: Record<string, number | string | null>
  /** Money lost or missing if nobody does anything; null: cannot be counted. */
  moneyCents: number | null
  since: string | null
  chart: { what: 'cost' | 'sales' | 'acos' | 'clicks' | 'rate' | 'fees'; days: string[]; values: Array<number | null>; limit: number | null } | null
  choices: AdsTodayChoice[]
  mark: { state: 'seen' | 'quiet' | 'fixed'; until: string | null; by: string | null; at: string } | null
}
export interface AdsTodayAlerts {
  at: string
  days: 7 | 14 | 30
  alerts: AdsTodayAlert[]
  /** Repaired in the last 30 days, and on quiet: what a mark remembers of an alert that is no longer in the list. */
  fixed: AdsTodayMarked[]
  quiet: AdsTodayMarked[]
  /** Parts that did not answer: their troubles are not in the list. */
  unread: string[]
  looked: { campaigns: number; products: number }
}
export interface AdsTodayMarked { id: string; key: string; trouble: AdsTodayTrouble; title: string; note: string | null; moneyCents: number | null; currency: string | null; until: string | null; by: string | null; at: string }

export interface AdsTodayHold {
  product: AdsManagerRef & { image: string | null; sku: string | null }
  trouble: 'sold_out' | 'ends_soon' | 'back' | 'sizes_gone' | 'old_stock' | 'buy_box'
  units: number | null
  /** Days until it is sold out at this pace. */
  daysLeft: number | null
  next: { day: string; units: number | null } | null
  campaigns: number
  /** Of these, how many have nothing else to sell. */
  only: number
  /** Of these, how many are held low now, and by whom. */
  low: number
  lowBy: string | null
  oldUnits: number | null
}
export interface AdsTodayHelper { id: string; name: string; step: AdsTodayStep; lastAt: string | null; nextAt: string | null; today: number; trouble: string | null }
export interface AdsTodayHealth {
  at: string
  holds: AdsTodayHold[] | null
  helpers: AdsTodayHelper[] | null
  /** Rules and engines by step, and their looks in 30 days. */
  rules: { steps: Record<AdsTodayStep, number>; looks: number; failed: number } | null
  unread: string[]
}

/** When to warn: one number for each trouble that has one. `on: false`: never. */
export interface AdsTodayLimit { trouble: AdsTodayTrouble; on: boolean; n: number | null }

// ── change log ──────────────────────────────────────────────────────────────────────────────────

/** Who did it. */
export const ADS_TODAY_MAKERS = ['you', 'rule', 'plan', 'brain', 'schedule', 'budget', 'goal', 'claude', 'engine', 'shop'] as const
export type AdsTodayMaker = (typeof ADS_TODAY_MAKERS)[number]
export type AdsTodayWent = 'arrived' | 'on_its_way' | 'held' | 'refused' | 'stopped' | 'replaced' | 'not_known' | 'test' | 'nexus' | 'changed_there' | 'note'

export interface AdsTodayChange {
  id: string
  at: string
  channel: 'amazon' | 'ebay'
  market: string | null
  currency: string | null
  maker: AdsTodayMaker
  /** The rule, plan or person, by name; `makerId`: its id, for its filter. */
  by: string | null
  makerId: string | null
  /** The plain kind (AdsOneKind of ads-one.ts). */
  what: string
  name: string
  campaign: (AdsManagerRef & { channel?: 'ebay' }) | null
  unit: 'money' | 'range' | 'percent' | 'word'
  before: string | null
  after: string | null
  why: string | null
  /** The numbers it rests on, as its maker wrote them. */
  evidence: Record<string, unknown> | null
  went: AdsTodayWent
  error: string | null
  tries: number | null
  /** A way back, a stop, the shop's own change, or why there is none. */
  back: { can: 'back'; id: string; until: string | null; via: 'log' | 'ebay' } | { can: 'stop'; id: string } | { can: 'keep'; id: string } | { can: 'done' } | { can: 'no'; why: string }
  /** Many of one kind by the same one at the same minute. */
  count: number
  run: string | null
  /** What the judge found a week later, with the ACoS of the days before and after (percent points). Only for what Nexus did alone. */
  help?: { v: AdsTodayHelp; was: number | null; is: number | null }
}
/** In `unread`: the lines are all here, but not what became of them (on its way, held back, refused). */
export const ADS_TODAY_FATE = 'what became of the changes'
export interface AdsTodayLog {
  items: AdsTodayChange[]
  /** All lines of this choice, not only this page. */
  total: number
  from: string
  to: string
  /** Not all of the time is read: from here on every line is. Null: all of it. */
  older: string | null
  unread: string[]
}
export interface AdsTodayLogHead {
  from: string
  to: string
  today: number
  byDay: Array<{ day: string; n: number }>
  byYou: number
  people: number
  onTheirWay: number
  notArrived: { held: number; refused: number }
  withReason: { n: number; all: number }
  takenBack: number
  hourly: number
  /** The numbers count only from here on: there are more changes in this time than are read. Null: all of it. */
  older: string | null
  makers: Record<AdsTodayMaker, number>
  /** By rule or plan, the ones with trouble first. */
  by: Array<{ maker: AdsTodayMaker; id: string | null; name: string; n: number; bad: number }>
  newest: string | null
  unread: string[]
}

export interface AdsTodayRun {
  id: string
  channel: 'amazon' | 'ebay'
  maker: AdsTodayMaker
  by: string
  ruleId: string | null
  at: string
  looked: number | null
  n: number
  arrived: number
  onTheirWay: number
  held: number
  refused: number
  /** How many go back together; null with the reason in `why`. */
  back: number | null
  why: string | null
}

export interface AdsTodayWeek { monday: string; sunday: string; amazon: 'counted' | 'not_counted'; ebay: { id: string } | null; readAt: string | null }
