/**
 * The person's own limits that a new AI goal starts inside of. The write gate holds every later change of a bid to them
 * (`effectiveBidBounds`), but it can only ask about a campaign that is there. A goal has none yet, so its first bids are
 * held here, by its market, its portfolio and its products: the same rows, the same order, the stricter one wins.
 *
 * A limit holds the campaigns of its own product and no other. A goal with a budget for each product makes campaigns for each
 * product, so the limits are asked for each of them with exactly the products that it will advertise. A goal with one budget
 * for all makes shared campaigns: there the limits of all their products hold together, the strictest one wins.
 */
import prisma from '../../db.js'
import { clampBid, limitsOf, strategyMarket, type StrategyLimit } from './ads-strategy/bids.js'
import { openStrategy, type EffectiveStrategy } from './ads-strategy/effective.js'
import { pickBidPolicy, type BidPolicyRow } from './ads-write-gate.js'

/** Where a limit was written. `goal`: in the goal itself. */
export type StartLimitPlace = 'market' | 'portfolio' | 'line' | 'category' | 'product' | 'goal'
export interface StartLimit { cents: number; place: StartLimitPlace; label: string }
export interface StartBand { max: StartLimit | null; min: StartLimit | null }
/** What a limit did to first bids: the bid that was furthest outside, and where it went. */
export interface StartHeld { side: 'max' | 'min'; fromCents: number; toCents: number; place: StartLimitPlace; label: string }

const GRAIN: Record<string, StartLimitPlace> = { MARKET: 'market', PORTFOLIO: 'portfolio', LINE: 'line' }
const LEVEL: Record<StrategyLimit['source']['level'], StartLimitPlace> = { market: 'market', category: 'category', product: 'product' }

/** The lower highest bid and the higher lowest bid; on a tie the first one keeps its words. Pure. */
export function stricter(a: StartBand, b: StartBand): StartBand {
  return {
    max: !a.max || (b.max && b.max.cents < a.max.cents) ? b.max : a.max,
    min: !a.min || (b.min && b.min.cents > a.min.cents) ? b.min : a.min,
  }
}

/**
 * The older limits (AdBidPolicy) of campaigns that advertise products of these lines; null: a product without a line. A line's
 * limit takes the place of the market's for its own products only, so each line is asked alone and the strictest holds. Pure.
 */
export function policyBand(rows: readonly BidPolicyRow[], lines: readonly (string | null)[]): StartBand {
  const one = (line: string | null): StartBand => {
    const p = pickBidPolicy(rows, new Set(line ? [line] : [])), named = (side: { cents: number; label: string } | null, key: 'minBidCents' | 'maxBidCents'): StartLimit | null => {
      const row = side && rows.find((r) => r.label === side.label && r[key] === side.cents && (r.grain !== 'LINE' || r.scopeId === line))
      return side && row ? { cents: side.cents, place: GRAIN[row.grain] ?? 'market', label: side.label } : null
    }
    return { max: named(p.max, 'maxBidCents'), min: named(p.min, 'minBidCents') }
  }
  return (lines.length ? [...new Set(lines)] : [null]).map(one).reduce(stricter)
}

/** The limits of each of these sets of products, in their order: a set is what one campaign advertises. A product that Nexus does not know (null) has the limits of the market. */
export async function goalStartBands(place: { marketplace: string | null | undefined; portfolioId?: string | null; sets: ReadonlyArray<ReadonlyArray<string | null>> }): Promise<StartBand[]> {
  const market = strategyMarket(place.marketplace)
  if (!market) return place.sets.map(() => ({ max: null, min: null }))
  const ids = [...new Set(place.sets.flat().filter((id): id is string => !!id))]
  const [rows, view] = await Promise.all([
    prisma.adBidPolicy.findMany({
      where: { enabled: true, OR: [{ grain: 'MARKET', scopeId: market }, { grain: 'LINE' }, ...(place.portfolioId ? [{ grain: 'PORTFOLIO', scopeId: place.portfolioId }] : [])] },
      select: { grain: true, scopeId: true, label: true, minBidCents: true, maxBidCents: true },
    }),
    openStrategy(market),
  ])
  const lineOf = new Map(ids.length && rows.some((r) => r.grain === 'LINE') ? (await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } })).map((p) => [p.id, p.parentId]) : [])
  const each = view.empty || !ids.length ? new Map<string, EffectiveStrategy>() : await view.forEachProduct(ids) // one read of the catalog for all sets
  const own = (l: StrategyLimit | null | undefined): StartLimit | null => (l ? { cents: l.value, place: LEVEL[l.source.level], label: l.source.label } : null)
  return Promise.all(place.sets.map(async (set) => {
    const known = [...new Set(set.filter((id): id is string => !!id && each.has(id)))], strange = !set.length || set.some((id) => !id || !each.has(id))
    const asked = view.empty ? [] : [...(known.length ? [known.length === 1 ? each.get(known[0]!)! : await view.forProducts(known)] : []), ...(strange ? [view.forMarket()] : [])].map(limitsOf)
    // As the strategy itself does with several products (`safer` of both bids: the lower one). It leaves out a product that it does not know: here that one has the market's.
    const lower = (key: 'maxBidCents' | 'minBidCents') => own(asked.map((l) => l[key]).filter((l) => l !== null).sort((a, b) => a.value - b.value)[0])
    return stricter(policyBand(rows, set.map((id) => (id ? lineOf.get(id) ?? null : null))), { max: lower('maxBidCents'), min: lower('minBidCents') })
  }))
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
