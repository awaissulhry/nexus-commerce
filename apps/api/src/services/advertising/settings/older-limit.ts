/**
 * Ads settings › Limits, "Take it over": the older lowest and highest bid of a whole market (`AdBidPolicy`, grain MARKET) goes into the ads
 * strategy. The two do not hold in the same way (`effectiveBidBounds`, ads-write-gate.ts), so the same number can move something:
 *
 *   the older one     gives way to a campaign, a product line and a portfolio with a limit of its own; and it also held a category or a
 *                     product whose own number in the strategy is less strict
 *   in the strategy   it never gives way to the first three, and it does to a category or a product
 *
 * Here stands what moves, by the gate's own two functions, before anything is saved; and the older one goes away only for somebody who saw it
 * and may let bids go higher. The gate stays as it is.
 */
import type { AdsBidSide, AdsOlderBy, AdsOlderLook, AdsOlderMove } from '@nexus/shared/ads-settings'
import prisma from '../../../db.js'
import { deleteBidPolicy, setBidPolicy, type BidPolicyInput } from '../ads-guardrail.service.js'
import { limitsOf, type StrategyBidLimits } from '../ads-strategy/bids.js'
import { MARKET_SCOPE } from '../ads-strategy/fields.js'
import { liveScopes, loadAdGroups, loadCatalog, loadStrategyRows, STRATEGY_ROW_SELECT } from '../ads-strategy/load.js'
import { indexStrategy, resolveMarket, resolveProducts, valuesOf, type ResolvedStrategy, type StrategyRow } from '../ads-strategy/resolve.js'
import { resolveBidPolicy, withStrategyBand, type BidBound } from '../ads-write-gate.js'
import { isRefused } from '../../automation/service-outcome.js'

const MOST = 200, SIDES = ['min', 'max'] as const
export type Bounds = Record<AdsBidSide, number | null>
const bound = (value: number | null): BidBound | null => (value === null ? null : { value, source: '' })
const band = (b: Bounds, strategy: StrategyBidLimits) => withStrategyBand({ min: bound(b.min), max: bound(b.max) }, strategy)
const read = (resolved: ResolvedStrategy) => limitsOf({ resolved, values: valuesOf(resolved) })
/** A highest bid that rises or goes, a lowest bid that comes or rises: bids can go higher. Pure. */
export const goesUp = (side: AdsBidSide, from: number | null, to: number | null): boolean => (side === 'max' ? from !== null && (to === null || to > from) : to !== null && (from === null || to > from))
const named = (label: string) => label.replace(/\s\([A-Z]{2,3}\)$/, '')

/** What moves when the older limit of this market goes and `next` stands in the strategy of the market. Null: no older limit holds there. */
export async function olderLimitLook(market: string, next: Bounds): Promise<AdsOlderLook | null> {
  const older = await prisma.adBidPolicy.findFirst({ where: { enabled: true, grain: 'MARKET', scopeId: market }, select: { minBidCents: true, maxBidCents: true } })
  if (!older || (older.minBidCents === null && older.maxBidCents === null)) return null
  const [rows, narrower, campaigns] = await Promise.all([
    loadStrategyRows(market), prisma.adBidPolicy.findMany({ where: { enabled: true, grain: { in: ['LINE', 'PORTFOLIO'] } }, select: { grain: true, label: true } }),
    prisma.campaign.findMany({ where: { marketplace: market, status: { not: 'ARCHIVED' } }, select: { id: true, name: true, portfolioId: true, minBidCents: true, maxBidCents: true, adGroups: { select: { id: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
  ])
  const none = { ...Object.fromEntries(Object.keys(STRATEGY_ROW_SELECT).map((k) => [k, null])), id: 'new', channel: 'AMAZON', market, level: 'MARKET', scopeId: MARKET_SCOPE, label: market, version: 0 } as unknown as StrategyRow
  const own = rows.find((r) => r.level === 'MARKET') ?? none, live = await liveScopes(rows), index = (all: readonly StrategyRow[]) => indexStrategy(market, all, live).index
  const now = index(rows), then = index([{ ...own, minBidCents: next.min, maxBidCents: next.max }, ...rows.filter((r) => r !== own)]), nowPlain = read(resolveMarket(now)), thenPlain = read(resolveMarket(then))
  const was: Bounds = { min: older.minBidCents, max: older.maxBidCents }, free: Bounds = { min: null, max: null }, plainFrom = band(was, nowPlain), plainTo = band(free, thenPlain)
  const plain = SIDES.map((side) => ({ side, fromCents: plainFrom[side]?.value ?? null, toCents: plainTo[side]?.value ?? null, up: goesUp(side, plainFrom[side]?.value ?? null, plainTo[side]?.value ?? null) }))

  // A category or a product with its own number: then each ad group has its own answer.
  const each = new Map<string, [StrategyBidLimits, StrategyBidLimits]>()
  if (rows.some((r) => r.level !== 'MARKET')) {
    const groups = await loadAdGroups(campaigns.flatMap((c) => c.adGroups.map((g) => g.id))), { catalog } = await loadCatalog([...groups.values()].flatMap((g) => g.productIds))
    for (const g of groups.values()) { const known = g.productIds.map((id) => catalog.products.get(id)).filter((p): p is NonNullable<typeof p> => !!p), unknown = g.unknownAds + g.productIds.length - known.length; each.set(g.id, [read(resolveProducts(now, known, catalog, unknown)), read(resolveProducts(then, known, catalog, unknown))]) }
  }
  // The gate's own walk without the market: what a product line or a portfolio says. Some at a time: it asks the database for each campaign.
  const running = campaigns.filter((c) => c.adGroups.length), walked = new Map<string, Awaited<ReturnType<typeof resolveBidPolicy>>>()
  if (narrower.length) for (let i = 0; i < running.length; i += 10) await Promise.all(running.slice(i, i + 10).map(async (c) => { walked.set(c.id, await resolveBidPolicy(c.id, c.portfolioId, null)) }))
  const moves: AdsOlderMove[] = []
  for (const c of running) {
    const mine = walked.get(c.id) ?? { min: null, max: null }, column: Bounds = { min: c.minBidCents, max: c.maxBidCents }
    const kept: Bounds = { min: column.min ?? mine.min?.cents ?? null, max: column.max ?? mine.max?.cents ?? null }, held: Bounds = { min: kept.min ?? was.min, max: kept.max ?? was.max }
    for (const side of SIDES) {
      const found: AdsOlderMove[] = c.adGroups.flatMap((g): AdsOlderMove[] => {
        const [a, b] = each.get(g.id) ?? [nowPlain, thenPlain], from = band(held, a)[side], to = band(kept, b)[side], fromCents = from?.value ?? null, toCents = to?.value ?? null, usual = plain.find((p) => p.side === side)!
        if (fromCents === toCents || (fromCents === usual.fromCents && toCents === usual.toCents)) return []
        const strategy = [to?.strategy, from?.strategy].find((s) => s && s.source.level !== 'market')?.source, policy = mine[side]
        const [by, name]: [AdsOlderBy, string | null] = column[side] !== null ? ['campaign', null] : policy ? [narrower.find((n) => n.label === policy.label)?.grain === 'LINE' ? 'line' : 'portfolio', policy.label] : strategy ? [strategy.level as AdsOlderBy, named(strategy.label)] : ['market', null]
        return [{ campaignId: c.id, campaign: c.name, side, fromCents, toCents, up: goesUp(side, fromCents, toCents), by, name }]
      })
      // Several ad groups of one campaign: the one that can go highest speaks for it.
      const top = found.sort((x, y) => Number(y.up) - Number(x.up) || (y.toCents ?? Infinity) - (x.toCents ?? Infinity))[0]
      if (top) moves.push(top)
    }
  }
  moves.sort((x, y) => Number(y.up) - Number(x.up))
  return { plain: plain.filter((p) => was[p.side] !== null || p.fromCents !== p.toCents), moves: moves.slice(0, MOST), total: moves.length, up: moves.filter((m) => m.up).length }
}

/** Does anything go higher? Pure. */
export const looksUp = (look: AdsOlderLook): boolean => look.up > 0 || look.plain.some((p) => p.up)
type Refused = { status: 403 | 404 | 409; error: string }
type Dropped = { status: 200; ok: true; /** False: it was gone already, so there is nothing to put back. */ went: boolean } | Refused
/** Takes the older limit away, with what stands in the strategy now. Gone already: that is what was asked for. */
export async function dropOlderLimit(market: string, may: { /** The person saw what goes higher, and ticked it. */ understood: boolean; mayRaise: boolean }, actor: string): Promise<Dropped> {
  const own = await prisma.adsStrategy.findFirst({ where: { channel: 'AMAZON', market, level: 'MARKET', scopeId: MARKET_SCOPE }, select: { minBidCents: true, maxBidCents: true } })
  const look = await olderLimitLook(market, { min: own?.minBidCents ?? null, max: own?.maxBidCents ?? null })
  if (!look) return { status: 200, ok: true, went: false }
  if (looksUp(look) && !may.mayRaise) return { status: 403, error: 'Some bids could go higher without the older limit. That needs the permission for security settings. The older limit holds as before.' }
  if (looksUp(look) && !may.understood) return { status: 409, error: 'Some bids could go higher without the older limit. Look at them first. The older limit holds as before.' }
  const out = await deleteBidPolicy({ grain: 'MARKET', scopeId: market }, actor)
  // Somebody else took it away a moment ago: 404, and that is what was asked for.
  return isRefused(out) && out.status !== 404 ? { status: 409, error: String(out.body.error ?? 'The older limit could not be taken away') } : { status: 200, ok: true, went: !isRefused(out) }
}

const DAY = 86_400_000
/**
 * "Take back": the very limit that was taken away stands there again. Its numbers come from the log of Nexus, never from the page, so nobody can
 * write a higher one this way. A limit that stands there by now stays: somebody wrote it after that.
 */
export async function putBackOlderLimit(market: string, actor: string, now = new Date()): Promise<{ status: 200; ok: true } | Refused> {
  const at = { grain: 'MARKET', scopeId: market }, [there, last] = await Promise.all([
    prisma.adBidPolicy.findFirst({ where: at }),
    prisma.advertisingActionLog.findFirst({ where: { actionType: 'delete_bid_policy', entityType: 'BID_POLICY', createdAt: { gte: new Date(now.getTime() - DAY) }, AND: [{ payloadBefore: { path: ['grain'], equals: at.grain } }, { payloadBefore: { path: ['scopeId'], equals: market } }] }, orderBy: { createdAt: 'desc' }, select: { payloadBefore: true } }),
  ])
  const was = last?.payloadBefore as BidPolicyInput | undefined
  // It stands there and nothing went in the last day: it was never taken away.
  if (there) return !was || ((there.minBidCents ?? null) === (was.minBidCents ?? null) && (there.maxBidCents ?? null) === (was.maxBidCents ?? null)) ? { status: 200, ok: true } : { status: 409, error: 'Somebody wrote another older limit for this market meanwhile. It stays.' }
  if (!was) return { status: 404, error: 'Nexus has no record of an older limit that went away in the last day.' }
  const out = await setBidPolicy({ ...at, label: was.label, minBidCents: was.minBidCents ?? null, maxBidCents: was.maxBidCents ?? null, enabled: was.enabled ?? true, note: was.note ?? null }, actor)
  return isRefused(out) ? { status: 409, error: String(out.body.error ?? 'It could not be written') } : { status: 200, ok: true }
}
