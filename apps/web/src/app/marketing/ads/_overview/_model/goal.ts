/** One goal for all ads: how much of a sale they may cost, as a part of what the products earn; and the ideas of Nexus for it. Pure (`goal.vitest.test.ts`). */
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { ADS_PROFIT_MIN_KNOWN_PCT } from '@nexus/shared/ads-places'

export type GoalId = 'earn' | 'balance' | 'grow'
/** `part`: of what a sale leaves before ads. */
export const GOALS: ReadonlyArray<{ id: GoalId; title: string; text: string; part: number }> = [
  { id: 'earn', title: 'Earn', text: 'Spend less, keep more of each sale.', part: 0.7 }, { id: 'balance', title: 'Balance', text: 'Grow a little, but earn on every order.', part: 0.85 }, { id: 'grow', title: 'Grow', text: 'Sell more. Ads may cost all that an order earns.', part: 1 },
]
/** What a sale leaves before ads, in percent; null: too few product costs are known. */
export function earnsOf(s: AdsPlacesSummary): number | null {
  const p = [...s.shop.profit.sums].sort((a, b) => b.spendCents - a.spendCents)[0], gross = s.shop.sums.find((x) => x.currency === p?.currency)?.grossRevenueCents
  if (!p || !gross || p.costKnownPct < ADS_PROFIT_MIN_KNOWN_PCT) return null
  const known = (gross * p.costKnownPct) / 100, v = (p.profitBeforeAdsCents / known) * 100
  return v > 0 && v < 100 ? v : null
}
export interface IdeasAnswer { leftOut?: { total: number }; recommendations: Array<{ id: string; category: string; title: string; detail: string; metrics?: { clicks?: number; spendCents?: number; salesCents?: number; acos?: number | null }; apply: { kind: string; payload: unknown } | null }> }
export interface GoalLine { id: string; targetId: string; name: string; match: string; now: string; next: string; nowCents: number; nextCents: number; clicks: number; spendCents: number; salesCents: number; acos: number | null }
const MATCH: Readonly<Record<string, string>> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }, cents = (t: string) => Math.round(Number(t) * 100)
/** The ideas about bids, the most expensive keywords first. An idea whose bid cannot be read is left out, never guessed. */
export function linesOfGoal(a: IdeasAnswer): GoalLine[] {
  return a.recommendations.filter((r) => r.category === 'bid' && r.apply?.kind === 'bid').flatMap((r): GoalLine[] => {
    const c = (r.apply!.payload as { changes?: Array<{ targetId: string; proposedBidCents: number }> }).changes?.[0], bids = /([^\d\s.,]+)(\d+(?:\.\d+)?) → [^\d\s.,]+(\d+(?:\.\d+)?)\.?$/.exec(r.detail.trim()), name = /“(.*)” \(([^)]*)\)$/.exec(r.title), m = r.metrics ?? {}
    return c && bids && name ? [{ id: r.id, targetId: c.targetId, name: name[1]!, match: MATCH[name[2]!] ?? 'Automatic', now: `${bids[1]}${bids[2]}`, next: `${bids[1]}${bids[3]}`, nowCents: cents(bids[2]!), nextCents: c.proposedBidCents, clicks: m.clicks ?? 0, spendCents: m.spendCents ?? 0, salesCents: m.salesCents ?? 0, acos: m.salesCents ? ((m.spendCents ?? 0) / m.salesCents) * 100 : null }] : []
  }).sort((x, y) => y.spendCents - x.spendCents)
}
