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
import { NO_LIMITS, stepClamp, strategyBidReader } from '../ads-strategy/bids.js'
import { effectiveBidBounds, withStrategyBand } from '../ads-write-gate.js'
import { clampBidsByCeiling } from '../ads-cpc-ceiling.js'
import { FIXED_DAYS } from './marks.js'

export interface Band { min: number | null; max: number | null }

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
export const leftOut = (other: number, limit: number, lately = 0): Pick<AdsTodayChoice, 'out'> => (other || limit || lately ? { out: { other, limit, lately } } : {})

/** Can a page of Nexus change it? The write gate refuses every other kind of ads. Pure. */
export const isOurs = (c: AdProductSource): boolean => { const p = adProductOf(c); return p === null || p === SPONSORED_PRODUCTS }

/**
 * The bids that went down or up in the last days and stand there still. The numbers are of the days before it, so they would ask for the
 * same step again, and once more after that. One that was stopped or taken back stands at its old value: it is not among them.
 */
export async function movedLately(bids: ReadonlyArray<{ id: string; now: number }>, now = new Date()): Promise<Map<string, 'down' | 'up'>> {
  const rows = bids.length ? await prisma.campaignBidHistory.findMany({ where: { entityType: 'AD_TARGET', field: 'bid', entityId: { in: bids.map((b) => b.id) }, changedAt: { gte: new Date(now.getTime() - FIXED_DAYS * 86_400_000) } }, select: { entityId: true, oldValue: true, newValue: true }, orderBy: { changedAt: 'desc' } }) : []
  const last = new Map<string, (typeof rows)[number]>()
  for (const r of rows) if (!last.has(r.entityId)) last.set(r.entityId, r)
  return new Map(bids.flatMap((b): Array<[string, 'down' | 'up']> => { const r = last.get(b.id), from = Number(r?.oldValue), to = Number(r?.newValue); return r && to === b.now && from !== to && from > 0 ? [[b.id, to < from ? 'down' : 'up']] : [] }))
}

interface Wanted { id: string; adGroupId: string; campaignId: string; now: number; next: number }
/** `next`: the new bid inside every limit of the person; null: none is. `byHand`: the write of a rule would cut it to one step, which is not inside yet, so it goes only as a person's own change. */
export interface Within { next: number | null; byHand: boolean }
/**
 * These bids as they may be asked for: at most the largest change of the campaign or the ads settings, and then inside the lowest and the
 * highest bid. A bid that stands far over its highest one goes to that one at once: the limit wins over the step, as in `stepClamp`.
 */
export async function bidsWithin(keywords: readonly Wanted[]): Promise<Map<string, Within>> {
  if (!keywords.length) return new Map()
  const campaigns = await prisma.campaign.findMany({ where: { id: { in: [...new Set(keywords.map((k) => k.campaignId))] } }, select: { id: true, marketplace: true, portfolioId: true, minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true, dynamicBidding: true } }), of = new Map(campaigns.map((c) => [c.id, c]))
  const [older, strategy, ceiling] = await Promise.all([
    prisma.adBidPolicy.count({ where: { enabled: true } }),
    strategyBidReader().forAdGroups([...new Map(keywords.map((k) => [k.adGroupId, { adGroupId: k.adGroupId, marketplace: of.get(k.campaignId)?.marketplace }])).values()]),
    clampBidsByCeiling(keywords.map((k) => ({ adTargetId: k.id, bidCents: Math.max(k.now, k.next) }))),
  ])
  const bound = (value: number | null) => (value === null ? null : { value, source: '' }), own = new Map(campaigns.map((c) => [c.id, { max: bound(c.maxBidCents), min: bound(c.minBidCents) }])), above = new Map(ceiling.clamps.map((c) => [c.adTargetId, c.to]))
  // The gate asks the database for each campaign, so it is asked only where an older limit exists, some at a time.
  if (older) for (let i = 0; i < campaigns.length; i += 10) await Promise.all(campaigns.slice(i, i + 10).map(async (c) => { const { max, min } = await effectiveBidBounds({ campaignId: c.id, campaign: c, strategy: NO_LIMITS }); own.set(c.id, { max, min }) }))
  return new Map(keywords.map((k) => {
    const limits = strategy.get(k.adGroupId)?.limits ?? NO_LIMITS, step = (to: number) => stepClamp(k.now, to, of.get(k.campaignId)?.dynamicBidding, limits).cents
    const { max, min } = withStrategyBand(own.get(k.campaignId) ?? { max: null, min: null }, limits), top = [max?.value, above.get(k.id)].filter((v): v is number => v != null)
    const next = nextWithin(k.now, step(k.next), { min: min?.value ?? null, max: top.length ? Math.min(...top) : null })
    return [k.id, { next, byHand: next !== null && step(next) !== next }]
  }))
}
