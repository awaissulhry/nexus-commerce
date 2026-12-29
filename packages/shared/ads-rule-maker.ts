/**
 * What the page "New rule" / "Change a rule" of Nexus Advertising asks the API (routes/advertising-rule-maker.routes.ts),
 * and the answers. Two reads, nothing is ever written by them:
 *
 *   GET  /api/advertising/rule-maker/places   the campaigns, ad groups, portfolios and products a rule can be given
 *   POST /api/advertising/rule-maker/try      a rule that is not saved, run by the real engine as a test on today's numbers
 *
 * Money is in cents of the market's currency, and leaves the answer for a person who may not see it: an absent number
 * then means "not for you", never zero.
 */

/** The seven kinds, by the name a stored rule carries (`actions[0].type`). */
export const RULE_KINDS = ['bid', 'budget', 'placement', 'keyword-harvesting', 'negative-targeting', 'sov', 'keyword-tracker'] as const
export type RuleKind = (typeof RULE_KINDS)[number]

// ── the places a rule can be given ──────────────────────────────────────────────────────────────────────────────────

export type RuleAdProgram = 'SP' | 'SB' | 'SD'
export interface RuleCampaign {
  id: string
  name: string
  market: string | null
  program: RuleAdProgram
  status: string
  /** AUTO: Amazon picks the searches. */
  targeting: 'AUTO' | 'MANUAL'
  /** In the market's currency, whole units; absent without the right to see it. */
  dailyBudget?: number | null
  portfolioId: string | null
  /** Its highest keyword bid now: where a new rule's highest bid starts from. */
  topBidCents?: number | null
  /** The last 30 finished days. */
  spendCents?: number
  salesCents?: number
}
/** How the keywords of an ad group are matched: `auto` when Amazon picks, `mixed` when there is more than one kind. */
export type RuleGroupMatch = 'auto' | 'exact' | 'phrase' | 'broad' | 'product' | 'mixed' | 'none'
export interface RuleAdGroup { id: string; name: string; campaignId: string; status: string; match: RuleGroupMatch }
export interface RuleMakerPlaces {
  campaigns: RuleCampaign[]
  /** Only asked for by the kinds that work with ad groups (`groups=1`). */
  adGroups: RuleAdGroup[]
  portfolios: Array<{ id: string; name: string }>
  /** A product line and the campaigns that advertise it. */
  products: Array<{ id: string; sku: string; name: string; variations: number; campaignIds: string[] }>
  /** Words that no block ever touches. */
  protectedWords: number
  /** The newest day a rule reads, by kind of ad (YYYY-MM-DD): the days after it still get late sales. */
  readsUntil: { sp: string; other: string }
}

// ── the test of a rule that is not saved ────────────────────────────────────────────────────────────────────────────

/** The body the page would save, as far as the engine reads it. */
export interface RuleTryInput {
  actions: unknown[]
  conditions: unknown[]
  scopeMarketplace: string | null
  /** The rule that is being changed: it is left out of "other rules on these campaigns". */
  ruleId?: string | null
}

export type RulePlaceKey = 'tos' | 'pdp' | 'ros'
/**
 * Why a line fits and still stays as it is.
 *   limit      the rule's own lowest or highest holds it
 *   same       it has this number already
 *   noAnswer   there is no sale (or no click) to work it out from
 *   low        its bid is low on purpose
 *   waits      another automatic change came first; this one waits for new numbers
 *   there      the keyword, or the block, is already there
 *   filter     a word of the rule leaves it out
 *   sold       it sold in the days the rule protects
 *   locked     Nexus may not change this campaign, or this part of it
 *   closed     the engine refused it, in its own words (`words`)
 */
export type RuleStay = 'limit' | 'same' | 'noAnswer' | 'low' | 'waits' | 'there' | 'filter' | 'sold' | 'locked' | 'closed'
/**
 * What else is good to know about a line that would change.
 *   limit      it stops at the rule's own lowest or highest
 *   strategy   it stops at the limits of the ads strategy
 *   plan       an hourly plan decides this place
 *   brain      the Brain runs this campaign: the rule is only advice there
 *   asks       it asks a person first, also on Auto
 */
export type RuleTag = 'limit' | 'strategy' | 'plan' | 'brain' | 'asks'
/** The value of a check, by the check's own name: "ACOS", or "ros:ACOS" for one place. */
export const readKey = (metric: string, scope?: string | null): string => (scope && scope !== 'campaign' ? `${scope}:${metric}` : metric)

export interface RuleTryRow {
  id: string
  /** The keyword, the campaign or the search. */
  name: string
  campaign: string | null
  market: string | null
  /** Which part of the rule it fits, from 0. */
  part: number
  place?: RulePlaceKey
  nowCents?: number | null
  nextCents?: number | null
  nowPct?: number | null
  nextPct?: number | null
  pauses?: true
  /** The numbers the rule's checks read, as the page writes them (percent, whole currency units, counts). null = there is none. */
  reads: Record<string, number | null>
  /** Harvest: the ad groups it goes to. Negative: where it is blocked. */
  goesTo?: Array<{ adGroup: string; campaign: string; as: 'exact' | 'phrase' | 'product'; whole?: true; bidCents?: number | null }>
  /** More places than the ones listed in `goesTo`. */
  goesMore?: number
  stays?: RuleStay
  tag?: RuleTag
  /** The server's own sentence about it, when there is one. */
  words?: string
}
/** A check that stopped something: how many, and whether there was no number at all. */
export interface RuleMiss { key: string; metric: string; scope: string | null; op: string; value: string; none: number; no: number }

export interface RuleTryAnswer {
  ok: true
  kind: RuleKind
  /** When the bids, budgets and places were read. */
  readAt: string
  /** The days the numbers are from; null for a week of Amazon (share, searches). */
  days: number | null
  /** Everything in the chosen places. */
  total: number
  /** Those Nexus looks at: they pass what it always asks for. */
  seen: number
  /** Of those, in the rule's market. */
  inMarket: number
  /** Of those, the ones that fit the checks. */
  fits: number
  /** Of `fits`, how many the engine worked out line by line: the ones with the most spend first, until its time is up. */
  workedOut: number
  /** Of the worked out ones. */
  changes: number
  stays: number
  noAnswer: number
  asks: number
  /** In the chosen places, but low on purpose: never offered to a rule. */
  low: number
  /** What the ones that fit cost and sold in these days. */
  spendCents?: number
  salesCents?: number
  misses: RuleMiss[]
  /** Those that would change, the biggest change first; then those that stay. */
  rows: RuleTryRow[]
  /** More fit than are listed. */
  more: number
  /** Other rules that are on and work on the same campaigns. */
  others: Array<{ id: string; name: string; campaigns: number }>
  /** Chosen campaigns with a budget schedule that is on. */
  schedules: number
  /** Share rules: the week of Amazon for each market, and the markets left out. */
  weeks: Array<{ market: string; from: string | null; to: string | null; used: boolean; why: 'ok' | 'tooOld' | 'notFull' }>
  /** A check whose number has no source: the rule can find nothing until it has one. */
  noSource: string | null
}
/** The test could not run: `metrics` are checks the engine has no number for. */
export interface RuleTryRefused { ok: false; error: string; metrics?: string[] }
