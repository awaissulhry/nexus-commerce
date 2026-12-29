/**
 * ER3.2 — rule DSL mirrors (API: ebay-ads-automation.service.ts) + the label
 * maps and sentence renderer that make rules glass-box on the hub (C8: UI
 * speaks Amazon-style metric names; payloads keep server ids).
 */
import { money } from '../../../campaigns/_grid/format'
import { roseWords } from '@nexus/shared/ads-ebay-stop'
import { adsMarketName } from '@nexus/shared/ads-places'
import { currencyOf } from '../../../rules-automation/bid/_shared/format'
import { ebayMarket } from '../../../_shared/ebayMarket'

export type RuleMetric = 'ad_fees_cents' | 'sales_cents' | 'clicks' | 'impressions' | 'sold_qty' | 'acos_pct' | 'ctr_pct' | 'fee_pct_of_sales' | 'rate_minus_breakeven'
export type RuleOp = 'gt' | 'gte' | 'lt' | 'lte'
export type RuleBenchmark = 'account_avg' | 'campaign_avg' | 'break_even'
export interface RuleCondition {
  metric: RuleMetric; windowDays: number; op: RuleOp; threshold?: number
  benchmark?: RuleBenchmark; multiplier?: number; excludeRecentDays?: number
}
export interface RuleTrigger { scope: 'CPS_AD' | 'CPC_KEYWORD'; all: RuleCondition[] }
export interface RuleActionDef {
  type: 'adjust_ad_rate' | 'set_rate_to_breakeven_factor' | 'pause_ad' | 'reactivate_ad' | 'pause_keyword' | 'bid_down_keyword' | 'alert'
  deltaPct?: number; factor?: number; minRatePct?: number; bidDeltaPct?: number
}
export interface AutomationRule {
  id: string; name: string; enabled: boolean; mode: string; marketplace: string | null
  scope: { campaignIds?: string[] } | null
  trigger: RuleTrigger; action: RuleActionDef; guardrails: Record<string, unknown> | null
  cooldownHours: number; lastEvaluatedAt: string | null; updatedAt?: string
  version?: number // ER5 — current config version
  executions?: Array<{ id?: string; status: string; evaluated: number; matched: number; proposed: number; applied: number; createdAt: string; ruleVersion?: number | null }>
}

/** ER5 — one immutable config snapshot (GET /automation/rules/:id/versions) */
export interface RuleVersionRow {
  id: string; version: number; name: string; marketplace: string | null
  scope: { campaignIds?: string[] } | null
  trigger: RuleTrigger; action: RuleActionDef; guardrails: Record<string, unknown> | null
  cooldownHours: number; changedBy: string | null; note: string | null; createdAt: string
}
export interface RuleTemplate { name: string; trigger: RuleTrigger; action: RuleActionDef; guardrails: object; cooldownHours: number }

export const METRIC_LABELS: Record<RuleMetric, string> = {
  ad_fees_cents: 'Ad fees', sales_cents: 'Sales from ads', clicks: 'Clicks', impressions: 'Views',
  sold_qty: 'Pieces sold', acos_pct: 'ACoS', ctr_pct: 'Clicks of 100 views', fee_pct_of_sales: 'Ad fees of all sales',
  rate_minus_breakeven: 'Rate over what a sale earns',
}
export const OP_LABELS: Record<RuleOp, string> = { gt: 'more than', gte: 'at least', lt: 'less than', lte: 'at most' }
export const BENCH_LABELS: Record<RuleBenchmark, string> = { account_avg: 'the average of the account', campaign_avg: 'the average of the campaign', break_even: 'what a sale earns' }
/** cents-denominated metrics take € in the editor, cents on the wire */
export const CENTS_METRICS: RuleMetric[] = ['ad_fees_cents', 'sales_cents']
export const PCT_METRICS: RuleMetric[] = ['acos_pct', 'ctr_pct', 'fee_pct_of_sales']

export const ACTIONS_FOR_SCOPE: Record<RuleTrigger['scope'], RuleActionDef['type'][]> = {
  CPS_AD: ['adjust_ad_rate', 'set_rate_to_breakeven_factor', 'pause_ad', 'reactivate_ad', 'alert'],
  CPC_KEYWORD: ['pause_keyword', 'bid_down_keyword', 'alert'],
}
export const ACTION_LABELS: Record<RuleActionDef['type'], string> = {
  adjust_ad_rate: 'Change the rate', set_rate_to_breakeven_factor: 'Set the rate to a part of what a sale earns',
  pause_ad: 'Take the listing out of its campaign', reactivate_ad: 'Put the listing back in the ads',
  pause_keyword: 'Pause the keyword', bid_down_keyword: 'Lower the keyword bid', alert: 'Only tell me',
}

/** The money of the market a rule works in: its amounts are counted in that. All markets: euro. */
export const ruleCurrency = (marketplace: string | null | undefined): string => currencyOf(marketplace ? ebayMarket(marketplace) : null)

export function conditionValueLabel(c: RuleCondition, currency = 'EUR'): string {
  if (c.benchmark) {
    const m = c.multiplier ?? 1
    return m === 1 ? BENCH_LABELS[c.benchmark] : `${m} times ${BENCH_LABELS[c.benchmark]}`
  }
  const t = c.threshold ?? 0
  if (CENTS_METRICS.includes(c.metric)) return money(t, currency) // AM-30 — €1,234.56, the console's one money rendering
  if (PCT_METRICS.includes(c.metric)) return `${t}%`
  if (c.metric === 'rate_minus_breakeven') return `${t} points`
  return String(t)
}

const days = (n: number): string => (n === 1 ? '1 day' : `${n} days`)
export function conditionSentence(c: RuleCondition, currency = 'EUR'): string {
  return `${METRIC_LABELS[c.metric]} in ${days(c.windowDays)}${c.excludeRecentDays ? ` (without the last ${days(c.excludeRecentDays)})` : ''}: ${OP_LABELS[c.op]} ${conditionValueLabel(c, currency)}`
}

/** Was something taken out of this rule for a person who may not see money: the step of its bid, or an amount in its name? A save would write the rule without it. */
export const ruleHides = (r: { name: string; action: RuleActionDef }, seesMoney: boolean): boolean => !seesMoney && ((r.action.type === 'bid_down_keyword' && r.action.bidDeltaPct === undefined) || r.name.includes('…'))

export function actionSentence(a: RuleActionDef): string {
  switch (a.type) {
    case 'adjust_ad_rate': return `${(a.deltaPct ?? -10) > 0 ? 'raise' : 'lower'} the rate by ${Math.abs(a.deltaPct ?? -10)}% of it (never under ${a.minRatePct ?? 2}%, never over what a sale earns)`
    case 'set_rate_to_breakeven_factor': return `set the rate to ${Math.round((a.factor ?? 0.8) * 100)}% of what a sale earns (never under ${a.minRatePct ?? 2}%)`
    case 'pause_ad': return 'take the listing out of its campaign'
    case 'reactivate_ad': return 'put the listing back in the ads (only when it is for sale and in stock)'
    case 'pause_keyword': return 'pause the keyword'
    case 'bid_down_keyword': return `lower the keyword bid by ${a.bidDeltaPct == null ? 'its own step, or 20% when it has none' : `${Math.abs(a.bidDeltaPct)}%`} (never under 0.02, or the lowest bid of the campaign)`
    case 'alert': return 'tell you, and change nothing'
  }
}

export function scopeLabel(r: Pick<AutomationRule, 'marketplace' | 'scope' | 'trigger'>): string {
  const n = r.scope?.campaignIds?.length ?? 0
  if (n > 0) return `${n} campaign${n === 1 ? '' : 's'}`
  return `All campaigns, ${r.marketplace ? adsMarketName(ebayMarket(r.marketplace)) : 'all eBay markets'}`
}

export const KIND_LABELS: Record<string, string> = {
  adjust_ad_rate: 'Rate', pause_ad: 'Listing out of the ads', reactivate_ad: 'Listing back in the ads',
  pause_keyword: 'Keyword paused', bid_down_keyword: 'Bid down', add_negative: 'Blocked search',
  alert: 'Alert', rate_discovery_step: 'Rate test', enroll_catch_all: 'Listing into the ads',
}
export const kindLabel = (k: string): string => KIND_LABELS[k] ?? k.replace(/_/g, ' ')

/** ER3.2 — the Why payload written by the evaluator (conditionResults since ER3.2). */
export interface WhyReasoning {
  rule?: string; windowDays?: number; ratePct?: number | null; breakEven?: number | null
  clampNote?: string | null
  facts?: { impressions: number; clicks: number; adFeesCents: number; salesCents: number; soldQty: number }
  conditions?: RuleCondition[]
  conditionResults?: Array<RuleCondition & { value: number | null; cmp: number | null; pass: boolean | null }>
}

/** Why everything stands still, in words; the server writes short codes. */
export function haltWords(reason: string | null | undefined): string {
  const spent = /^spend ceiling breached for (EBAY_\w+)/.exec(reason ?? '')
  if (spent) return `The month limit of ${adsMarketName(ebayMarket(spent[1]!))} is spent.${roseWords(reason)}`
  return !reason ? 'Nobody wrote why.' : /^operator kill switch$/i.test(reason) ? 'Somebody pressed “Stop”.' : reason
}
