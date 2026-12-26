/**
 * What a repair of an alert, or an idea on a page, may ask for. Its numbers are Nexus' own proposal, so they never go past a limit that the person set
 * (a question "send it past your own limits?" would then be about a wish nobody had), and they stand only at ads that a page of
 * Nexus can change: Sponsored Products. What is left out is counted, and the page says it.
 *
 * The limits are the ones of the write gate (`effectiveBidBounds`), read once for all lines of all alerts.
 */
import type { AdsTodayChoice } from '@nexus/shared/ads-today'
import { adProductOf, SPONSORED_PRODUCTS, type AdProductSource } from '@nexus/shared/ads-ad-product'
import prisma from '../../../db.js'
import { NO_LIMITS, strategyBidReader } from '../ads-strategy/bids.js'
import { effectiveBidBounds, withStrategyBand } from '../ads-write-gate.js'
import { clampBidsByCeiling } from '../ads-cpc-ceiling.js'

export interface Band { min: number | null; max: number | null }
export const FREE: Band = { min: null, max: null }

/** A lower value, inside the limits; null: it cannot go lower there. Pure. */
export function lowerWithin(now: number, next: number, { min, max }: Band): number | null {
  const at = Math.max(max === null ? next : Math.min(next, max), min ?? 0)
  // Limits that cross each other leave no value that is right for both.
  return at < now && (max === null || at <= max) ? at : null
}
/** A higher value, inside the limits; null: it cannot go higher there. Pure. */
export function higherWithin(now: number, next: number, { max }: Band): number | null {
  const at = max === null ? next : Math.min(next, max)
  return at > now ? at : null
}
/** One of the two, by its own direction. Pure. */
export const nextWithin = (now: number, next: number, band: Band): number | null => (next < now ? lowerWithin(now, next, band) : higherWithin(now, next, band))
/** The lines that stay, and how many of the others are at a limit of the person already. Pure. */
export function inLimits<L>(lines: readonly L[], next: (l: L) => number | null): { lines: Array<{ l: L; next: number }>; limit: number } {
  const kept = lines.flatMap((l) => { const n = next(l); return n === null ? [] : [{ l, next: n }] })
  return { lines: kept, limit: lines.length - kept.length }
}
export const leftOut = (other: number, limit: number): Pick<AdsTodayChoice, 'out'> => (other || limit ? { out: { other, limit } } : {})

/** Can a page of Nexus change it? The write gate refuses every other kind of ads. Pure. */
export const isOurs = (c: AdProductSource): boolean => { const p = adProductOf(c); return p === null || p === SPONSORED_PRODUCTS }

/** The lowest and the highest bid that hold for each of these keywords, with the ceiling of its price for a click. */
export async function bidBands(keywords: ReadonlyArray<{ id: string; adGroupId: string; campaignId: string; next: number }>): Promise<Map<string, Band>> {
  if (!keywords.length) return new Map()
  const campaigns = await prisma.campaign.findMany({ where: { id: { in: [...new Set(keywords.map((k) => k.campaignId))] } }, select: { id: true, marketplace: true, portfolioId: true, minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true } }), of = new Map(campaigns.map((c) => [c.id, c]))
  const [older, strategy, ceiling] = await Promise.all([
    prisma.adBidPolicy.count({ where: { enabled: true } }),
    strategyBidReader().forAdGroups([...new Map(keywords.map((k) => [k.adGroupId, { adGroupId: k.adGroupId, marketplace: of.get(k.campaignId)?.marketplace }])).values()]),
    clampBidsByCeiling(keywords.map((k) => ({ adTargetId: k.id, bidCents: k.next }))),
  ])
  const bound = (value: number | null) => (value === null ? null : { value, source: '' }), own = new Map(campaigns.map((c) => [c.id, { max: bound(c.maxBidCents), min: bound(c.minBidCents) }])), above = new Map(ceiling.clamps.map((c) => [c.adTargetId, c.to]))
  // The gate asks the database for each campaign, so it is asked only where an older limit exists, some at a time.
  if (older) for (let i = 0; i < campaigns.length; i += 10) await Promise.all(campaigns.slice(i, i + 10).map(async (c) => { const { max, min } = await effectiveBidBounds({ campaignId: c.id, campaign: c, strategy: NO_LIMITS }); own.set(c.id, { max, min }) }))
  return new Map(keywords.map((k) => {
    const { max, min } = withStrategyBand(own.get(k.campaignId) ?? { max: null, min: null }, strategy.get(k.adGroupId)?.limits ?? NO_LIMITS), top = [max?.value, above.get(k.id)].filter((v): v is number => v != null)
    return [k.id, { min: min?.value ?? null, max: top.length ? Math.min(...top) : null }]
  }))
}
