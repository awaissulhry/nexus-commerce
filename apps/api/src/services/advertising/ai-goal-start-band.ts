/**
 * The person's own limits that a new AI goal starts inside of. The write gate holds every later change of a bid to them
 * (`effectiveBidBounds`), but it can only ask about a campaign that is there. A goal has none yet, so its first bids are
 * held here, by its market, its portfolio and its products: the same rows, the same order, the stricter one wins.
 */
import prisma from '../../db.js'
import { clampBid, limitsOf, strategyMarket, type StrategyLimit } from './ads-strategy/bids.js'
import { openStrategy } from './ads-strategy/effective.js'
import { pickBidPolicy, type BidPolicyRow } from './ads-write-gate.js'

/** Where a limit was written. `goal`: in the goal itself. */
export type StartLimitPlace = 'market' | 'portfolio' | 'line' | 'category' | 'product' | 'goal'
export interface StartLimit { cents: number; place: StartLimitPlace; label: string }
export interface StartBand { max: StartLimit | null; min: StartLimit | null }
/** What the limit did to the first bids: the bid that was furthest outside, and where it went. */
export interface StartHeld { side: 'max' | 'min'; fromCents: number; toCents: number; place: StartLimitPlace; label: string }

const GRAIN: Record<string, StartLimitPlace> = { MARKET: 'market', PORTFOLIO: 'portfolio', LINE: 'line' }
const LEVEL: Record<string, StartLimitPlace> = { MARKET: 'market', CATEGORY: 'category', PRODUCT: 'product' }

/** The lower highest bid and the higher lowest bid; on a tie the first one keeps its words. Pure. */
export function stricter(a: StartBand, b: StartBand): StartBand {
  return {
    max: !a.max || (b.max && b.max.cents < a.max.cents) ? b.max : a.max,
    min: !a.min || (b.min && b.min.cents > a.min.cents) ? b.min : a.min,
  }
}

/** The older limits (AdBidPolicy) of the goal's place. With products of several lines: the stricter line. Pure. */
export function policyBand(rows: readonly BidPolicyRow[], parents: readonly string[]): StartBand {
  const one = (line: string | null): StartBand => {
    const p = pickBidPolicy(rows, new Set(line ? [line] : [])), named = (side: { cents: number; label: string } | null, key: 'minBidCents' | 'maxBidCents'): StartLimit | null => {
      const row = side && rows.find((r) => r.label === side.label && r[key] === side.cents && (r.grain !== 'LINE' || r.scopeId === line))
      return side && row ? { cents: side.cents, place: GRAIN[row.grain] ?? 'market', label: side.label } : null
    }
    return { max: named(p.max, 'maxBidCents'), min: named(p.min, 'minBidCents') }
  }
  return (parents.length ? parents : [null]).map(one).reduce(stricter)
}

export async function goalStartBand(place: { marketplace: string | null | undefined; portfolioId?: string | null; productIds?: readonly string[] }): Promise<StartBand> {
  const market = strategyMarket(place.marketplace)
  if (!market) return { max: null, min: null }
  const ids = [...new Set((place.productIds ?? []).filter(Boolean))]
  const [rows, view] = await Promise.all([
    prisma.adBidPolicy.findMany({
      where: { enabled: true, OR: [{ grain: 'MARKET', scopeId: market }, { grain: 'LINE' }, ...(place.portfolioId ? [{ grain: 'PORTFOLIO', scopeId: place.portfolioId }] : [])] },
      select: { grain: true, scopeId: true, label: true, minBidCents: true, maxBidCents: true },
    }),
    openStrategy(market),
  ])
  const parents = ids.length && rows.some((r) => r.grain === 'LINE') ? (await prisma.product.findMany({ where: { id: { in: ids } }, select: { parentId: true } })).flatMap((p) => (p.parentId ? [p.parentId] : [])) : []
  const s = view.empty ? null : limitsOf(ids.length ? await view.forProducts(ids) : view.forMarket())
  const own = (l: StrategyLimit | null | undefined): StartLimit | null => (l ? { cents: l.value, place: LEVEL[l.source.level] ?? 'market', label: l.source.label } : null)
  return stricter(policyBand(rows, [...new Set(parents)]), { max: own(s?.maxBidCents), min: own(s?.minBidCents) })
}

/** One first bid inside the band; `note` keeps what moved. The highest bid wins where the two sides cross. */
export function startInside(cents: number, band: StartBand, note: StartHeld[]): number {
  const { cents: to, held } = clampBid(cents, { max: band.max && { ...band.max, value: band.max.cents }, min: band.min && { ...band.min, value: band.min.cents } })
  if (held) {
    const was = note.find((n) => n.side === held.side), further = !was || (held.side === 'max' ? cents > was.fromCents : cents < was.fromCents)
    if (!was) note.push({ side: held.side, fromCents: cents, toCents: to, place: held.limit.place, label: held.limit.label }); else if (further) was.fromCents = cents
  }
  return to
}
