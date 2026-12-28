/** One goal for all ads: how much of a sale they may cost, as a part of what the products earn; and the ideas of Nexus for it. Pure (`goal.vitest.test.ts`). */
import { ADS_GOAL_PART, adsGoalPct } from '@nexus/shared/ads-goal-part'
import { adsMarketName, type AdsPlacesSummary } from '@nexus/shared/ads-places'
import { euro0 } from '../../_parts/money/format'
import { limitsFrom, type Limits } from '../../_shared/leaves'
import { losingWords } from '../../_shared/ownNumber'
import { serverWords } from '../../_shared/serverWords'

export type GoalId = 'earn' | 'balance' | 'grow'
/** `part`: of what a sale leaves before ads. */
export const GOALS: ReadonlyArray<{ id: GoalId; title: string; text: string; part: number }> = [
  { id: 'earn', title: 'Earn', text: 'Spend less, keep more of each sale.', part: ADS_GOAL_PART.overview.earn }, { id: 'balance', title: 'Balance', text: 'Grow a little, but earn on every order.', part: ADS_GOAL_PART.overview.balance }, { id: 'grow', title: 'Grow', text: 'Sell more. Ads may cost all that an order earns.', part: ADS_GOAL_PART.overview.grow },
]
/** The money with the highest ads cost: the goal is counted there. */
const biggest = (s: AdsPlacesSummary) => [...(s.shop.profit?.sums ?? [])].sort((a, b) => (b.spendCents ?? 0) - (a.spendCents ?? 0))[0]
/** What a sale leaves for ads, both numbers; null: too few product costs are known. The server counts it: all markets added up, each with its own tax. */
export const leavesOf = (s: AdsPlacesSummary): Limits | null => { const p = biggest(s); return limitsFrom(p?.leavesPct, p?.leavesTax, 'market') }
/** The markets that lose money before any ad, in words. */
export const losingOf = (s: AdsPlacesSummary): string[] => { const p = biggest(s); return losingWords(p?.losing ?? [], (id) => adsMarketName(id.replace(/^[^-]*-/, '')), (c) => euro0(c, p?.currency)) }
/** The target of a goal, a whole percent, from the lower number; null: nothing to count it from. */
export const goalTarget = (l: Limits | null, g: GoalId): number | null => (l?.safe ? adsGoalPct(l.safe, GOALS.find((x) => x.id === g)!.part) : null)
export interface IdeasAnswer { leftOut?: { total: number; byReason?: Partial<Record<string, number>> }; recommendations: Array<{ id: string; category: string; title: string; currency: string; /** The bid of now, and the one Nexus proposes. */ change?: { nowCents: number; nextCents: number }; metrics?: { clicks?: number; spendCents?: number; salesCents?: number; acos?: number | null }; apply: { kind: string; payload: unknown } | null }> }
export interface GoalLine { id: string; targetId: string; name: string; match: string; currency: string; nowCents: number; nextCents: number; clicks: number; spendCents: number; salesCents: number; acos: number | null }
const MATCH: Readonly<Record<string, string>> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }
/** The ideas about bids, the most expensive keywords first. One without the two bids is left out, never guessed. */
export function linesOfGoal(a: IdeasAnswer): GoalLine[] {
  return a.recommendations.filter((r) => r.category === 'bid' && r.apply?.kind === 'bid').flatMap((r): GoalLine[] => {
    const c = (r.apply!.payload as { changes?: Array<{ targetId: string; proposedBidCents: number }> }).changes?.[0], name = /“(.*)” \(([^)]*)\)$/.exec(r.title), m = r.metrics ?? {}
    return c && r.change && name ? [{ id: r.id, targetId: c.targetId, name: name[1]!, match: MATCH[name[2]!] ?? 'Automatic', currency: r.currency, nowCents: r.change.nowCents, nextCents: c.proposedBidCents, clicks: m.clicks ?? 0, spendCents: m.spendCents ?? 0, salesCents: m.salesCents ?? 0, acos: m.salesCents ? ((m.spendCents ?? 0) / m.salesCents) * 100 : null }] : []
  }).sort((x, y) => y.spendCents - x.spendCents)
}

/** What is not in the list, with the reason that a person can do something about. '' when nothing is left out. */
export function leftOutWords(a: IdeasAnswer): string {
  const total = a.leftOut?.total ?? 0, { otherAds = 0, atOwnLimit = 0, lately = 0 } = a.leftOut?.byReason ?? {}, rest = total - otherAds - atOwnLimit - lately, are = (n: number) => `${n} ${n === 1 ? 'idea is' : 'ideas are'}`
  return [otherAds > 0 && `${are(otherAds)} for Sponsored Brands or Display: change them at Amazon.`, atOwnLimit > 0 && `${are(atOwnLimit)} at a limit of yours already.`, lately > 0 && `${lately} ${lately === 1 ? 'waits: its bid was' : 'wait: their bids were'} changed in the last 3 days.`, rest > 0 && `${are(rest)} left out.`].filter(Boolean).join(' ')
}

/** A bid that did not change, as the server names it; `why` null: it was that bid already. */
export interface BidStayed { targetId: string; why: string | null }
/** What happened to each line. When fewer went than were sent and the server does not say which, no line claims that it went. */
export function bidsSaid(lines: ReadonlyArray<Pick<GoalLine, 'id' | 'targetId' | 'currency'>>, r: { applied?: number; stayed?: readonly BidStayed[] }, words: string): Record<string, { ok: boolean; words: string }> {
  const stayed = new Map((r.stayed ?? []).map((x) => [x.targetId, x.why])), known = lines.length - stayed.size, unsure = r.applied !== undefined && r.applied < known
  return Object.fromEntries(lines.map((l) => { const why = stayed.get(l.targetId)
    return [l.id, why !== undefined ? { ok: false, words: why === null ? 'It was this bid already' : serverWords(why, { shop: 'Amazon', currency: l.currency }) } : unsure ? { ok: false, words: `Only ${r.applied} of ${lines.length} went. The change log says which` } : { ok: true, words }] }))
}
