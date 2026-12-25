/** Quick: four campaigns for one product, without a word from the person. What it keeps and what it sends. Pure. */
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { fourName, fourPlans, goalStops, launchBody, planStops, renamed, ruleRow, noRules, startGoal, FOUR, type BidGoal, type Plan, type Product, type Rules, type Stop } from '../_makers/plans'
import { placeStops } from '../_makers/common'

export interface FourRules { /** What sells becomes an exact word. */ up: boolean; /** Then it is blocked where it was found. */ apart: boolean; /** Bids towards the target. */ bids: boolean; /** Clicks without a sale are blocked. */ block: boolean }
export interface QuickForm { market: string; group: string; portfolio: string; products: Product[]; goal: BidGoal; bid: string; day: string; plans: Plan[]; rules: FourRules; startAt: AdsStartAt }
export const quickStart = (): QuickForm => ({ market: '', group: '', portfolio: '', products: [], goal: startGoal(), bid: '', day: '', plans: fourPlans('', '', ''), rules: { up: true, apart: true, bids: true, block: true }, startAt: 'low' })

export const named = (group: string, plans: readonly Plan[]): Plan[] => renamed(plans, (p) => fourName(group, FOUR.find((f) => f.id === p.id)?.role ?? p.id))
/** One bid or budget for all four; a line of its own changes after it. */
export const withNumbers = (f: QuickForm, n: { bid?: string; day?: string }): Partial<QuickForm> => ({ ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { day: n.day } : {}), plans: f.plans.map((p) => ({ ...p, ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { budget: n.day } : {}) })) })

const FROM = ['q-auto', 'q-research'] as const
export function quickRules(r: FourRules): Rules {
  const at = noRules()
  return {
    harvest: { ...at.harvest, on: r.up || r.apart, rows: Object.fromEntries(FROM.map((id) => [id, ruleRow({ st: true, tE: r.up, tBox: r.up && id === 'q-auto', nE: r.apart })])) },
    block: { ...at.block, on: r.block, rows: Object.fromEntries(FROM.map((id) => [id, ruleRow({ st: true, nE: true })])) },
  }
}
export const quickBody = (f: QuickForm) => launchBody({ maker: 'quick', market: f.market, group: f.group, portfolioId: f.portfolio, products: f.products, plans: f.plans, rules: quickRules(f.rules), goal: { ...f.goal, ask: f.goal.ask && f.rules.bids }, startAt: f.startAt })
export const quickStops = (f: QuickForm, currency: string): Stop[] => [...placeStops(f, 'who'), ...goalStops({ ...f.goal, ask: f.goal.ask && f.rules.bids }, currency, 'goal'), ...planStops(f.plans, currency, 'build')]
