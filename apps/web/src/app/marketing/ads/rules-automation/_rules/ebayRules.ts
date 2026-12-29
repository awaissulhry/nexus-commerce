/**
 * The eBay rules that set a rate or a keyword bid, as rows of the same list (GET /api/ebay-ads/automation/rules). Pure.
 *
 * eBay's own words → the four steps: switched off = Off · on and PROPOSE = Ask me · on and AUTOPILOT = Auto. eBay has no
 * Watch. A rule acts no higher than eBay's switch (the state's mode) allows. eBay keeps no numbers of a week per rule, so the
 * row says "not known" there, never 0.
 */
import { ebayMarket as marketOfPlace } from '../../_shared/ebayMarket'
import { monthSpent } from '@nexus/shared/ads-ebay-stop'
import { adsMarketName } from '@nexus/shared/ads-places'
import { MODES, type BidMode, type BidRuleRow, type Hold } from '../bid/rules/bidRulesModel'

export interface EbayCheck { metric: string; windowDays: number; op: string; threshold?: number; benchmark?: string; multiplier?: number }
export interface EbayRule {
  id: string; name: string; enabled: boolean; mode: string; marketplace: string | null
  scope: { campaignIds?: string[] } | null
  trigger: { scope: string; all: EbayCheck[] }
  action: { type: string; deltaPct?: number; factor?: number; minRatePct?: number; bidDeltaPct?: number }
  cooldownHours: number; lastEvaluatedAt: string | null; createdAt?: string
  executions?: Array<{ evaluated: number; matched: number; proposed: number; applied: number; createdAt: string }>
}
export interface EbayState { globalMode?: string; halted?: boolean; haltReason?: string | null; /** The markets (IT) that their month limit holds: a rule of only that market stands still. */ held?: readonly string[] }

export const EBAY_ID = 'ebay:'
/** The page of the eBay rules: there they are changed, tested and deleted. */
export const EBAY_RULES = '/marketing/ads/ebay/automation'
export const isEbay = (row: Pick<BidRuleRow, 'id'>): boolean => row.id.startsWith(EBAY_ID)
export const ebayIdOf = (id: string): string => id.slice(EBAY_ID.length)
/** Rules that remove an ad, pause a keyword or only tell are not about a rate or a bid: they stay on the page of the eBay rules. */
const BID_ACTIONS = new Set(['adjust_ad_rate', 'set_rate_to_breakeven_factor', 'bid_down_keyword'])
export const setsABid = (r: EbayRule): boolean => BID_ACTIONS.has(r.action?.type)

const NAME: Record<string, string> = { ad_fees_cents: 'spend', sales_cents: 'sales', clicks: 'clicks', impressions: 'views', sold_qty: 'orders', acos_pct: 'ACoS', ctr_pct: 'CTR', fee_pct_of_sales: 'ads cost out of sales', rate_minus_breakeven: 'rate over what the listing earns' }
const HOW: Record<string, string> = { gt: 'over', gte: 'at least', lt: 'under', lte: 'at most' }
const BENCH: Record<string, string> = { account_avg: 'the middle of the account', campaign_avg: 'the middle of the campaign', break_even: 'break-even' }
function check(c: EbayCheck): string {
  const how = HOW[c.op] ?? c.op, name = NAME[c.metric] ?? c.metric.replace(/_/g, ' ')
  if (c.benchmark) return `${name} ${how} ${c.multiplier && c.multiplier !== 1 ? `${c.multiplier} times ` : ''}${BENCH[c.benchmark] ?? c.benchmark}`
  const t = c.threshold ?? 0
  if (c.metric === 'rate_minus_breakeven' && t === 0) return name
  if (c.metric === 'clicks' && c.op === 'gte') return `${t} clicks`
  if (c.metric === 'sold_qty' && (t === 0 || (c.op === 'lt' && t === 1))) return 'no order'
  return `${name} ${how} ${/cents$/.test(c.metric) ? `€${(t / 100).toFixed(2)}` : /pct|breakeven/.test(c.metric) ? `${t}%` : t}`
}
function does(a: EbayRule['action']): string {
  const pct = (v: number) => `${Math.abs(v)}%`
  if (a.type === 'adjust_ad_rate') { const d = a.deltaPct ?? -10; return `${d < 0 ? 'lower' : 'raise'} the rate by ${pct(d)}` }
  if (a.type === 'set_rate_to_breakeven_factor') { const f = a.factor ?? 0.8; return f === 1 ? 'set the rate to break-even' : `set the rate to ${Math.round(f * 100)}% of break-even` }
  return `lower the keyword bid by ${pct(a.bidDeltaPct ?? -20)}`
}
export function ebaySays(r: EbayRule): string {
  const checks = r.trigger.all.map(check).join(' and '), days = Math.max(0, ...r.trigger.all.map((c) => c.windowDays || 0))
  const s = `${checks || 'Every line'}${days ? ` in ${days} ${days === 1 ? 'day' : 'days'}` : ''}: ${does(r.action)}`
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export const setMode = (r: Pick<EbayRule, 'enabled' | 'mode'>): BidMode => (!r.enabled ? 'OFF' : r.mode === 'AUTOPILOT' ? 'AUTO' : 'ASK')
/** What the route takes to put a rule on a step (POST /ebay-ads/automation/rules/:id). */
export const ebayModeBody = (m: BidMode): { enabled: boolean; mode?: 'PROPOSE' | 'AUTOPILOT' } => (m === 'OFF' ? { enabled: false } : { enabled: true, mode: m === 'AUTO' ? 'AUTOPILOT' : 'PROPOSE' })
export const NO_WATCH = 'eBay rules have no Watch: pick Ask me'

function holdOf(s: EbayState | null, market: string | null): { top: BidMode; hold: Hold | null } {
  if (!s) return { top: 'AUTO', hold: { kind: 'unread', label: 'eBay switch not read', reason: 'Nexus could not read the eBay switch, so it may do less than what is set.' } }
  if (s.halted) return { top: 'OFF', hold: { kind: 'stopped', label: 'eBay stopped', reason: `The eBay rules are stopped${s.haltReason ? `: ${monthSpent(s.haltReason) ?? s.haltReason}` : ''}.` } }
  if (market && s.held?.includes(market)) return { top: 'OFF', hold: { kind: 'stopped', label: `${adsMarketName(market)} stopped`, reason: `The month limit of ${adsMarketName(market)} is used up. The rule starts again by itself on the 1st, or when you raise the limit.` } }
  if (s.globalMode === 'OFF') return { top: 'OFF', hold: { kind: 'dial', label: 'eBay: Off', reason: 'The switch of the eBay rules is Off, so no eBay rule runs.' } }
  if (s.globalMode === 'SUGGEST') return { top: 'ASK', hold: { kind: 'dial', label: 'eBay: Ask me', reason: 'The switch of the eBay rules is on Ask me, so every change waits for you.' } }
  return { top: 'AUTO', hold: null }
}
/** "EBAY_DE" is DE; eBay writes GB where Nexus says UK. */
export const ebayMarket = (m: string | null | undefined): string | null => (m ? marketOfPlace(m) || null : null)
const NO_REFS = { portfolios: [], campaigns: [], adGroups: [] }

export function ebayRow(r: EbayRule, waiting: number, state: EbayState | null): BidRuleRow {
  const set = setMode(r), market = ebayMarket(r.marketplace), { top, hold } = holdOf(state, market)
  const acts = MODES.indexOf(set) > MODES.indexOf(top) ? top : set
  const camps = r.scope?.campaignIds?.length ?? 0
  return {
    id: `${EBAY_ID}${r.id}`, kind: 'rule', name: r.name, sentence: ebaySays(r), words: null, priority: null, madeAt: r.createdAt ?? null, madeBy: null, autoWay: null, market,
    mode: { set, acts, heldBy: acts !== set || !state ? hold : null, also: [], autoLocked: null },
    scope: { ...NO_REFS, all: camps === 0, product: null, counts: { portfolios: 0, campaigns: camps, adGroups: 0 } },
    changed7d: { ...NO_REFS, bids: 0, keywords: 0 }, last7d: { runs: 0, asks: 0, applied: 0, written: 0, brainInputs: 0, refused: 0 },
    waiting, lastRunAt: r.lastEvaluatedAt, nextRunAt: null, schedule: null, effect: null, archived: false,
  }
}

/** One question of an eBay rule (GET /ebay-ads/automation/proposals). */
export interface EbayProposal {
  id: string; kind: string; status: string; ruleId?: string | null
  /** What it is about, in one word: it goes back with a yes. */
  stamp?: string
  entityRef: { campaignId?: string; campaignName?: string; listingId?: string; keywordId?: string; keywordText?: string; marketplace?: string }
  /** The name of the listing it is about; null: it is about something else, or no listing has this number any more. */
  title?: string | null
  proposedAction: { from?: unknown; to?: unknown }
  reasoning?: { facts?: { clicks?: number; soldQty?: number; adFeesCents?: number; salesCents?: number }; windowDays?: number; clampNote?: string | null } | null
  createdAt: string; expiresAt?: string | null
}
