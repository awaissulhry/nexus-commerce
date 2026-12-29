/** What a sale of some products leaves for ads: each alone, and all of them under one goal. For the makers of campaigns. */
import { goalTogether, taxPair, type LimitForAds } from '@nexus/shared/ads-limit'
import type { AdsLosing, AdsTaxPair } from '@nexus/shared/ads-places'
import { breakevenByProduct } from '../ads-target-acos.service.js'

/** Three digits of a part of 1: the one digit of the percent that every page has. */
const part = (x: number): number => Math.round(x * 1000) / 1000
export interface Earns { /** The number in force, 0 to 1. */ earns: number; earnsTax?: AdsTaxPair; soldCents: number }
const said = (limit: LimitForAds, soldCents: number): Earns => { const earnsTax = taxPair(limit, part); return { earns: part(limit.inForce), ...(earnsTax ? { earnsTax } : {}), soldCents } }
/**
 * 90 days of some products in one market. `items`: each alone; one whose cost is not really known is not in it. `all`: what a goal for all
 * of them is counted from, and which of them lose money; not there when none is known.
 */
export async function earnsOf(ids: readonly string[], market: string): Promise<{ items: Record<string, Earns>; all?: Earns & { losing: AdsLosing[] } }> {
  const found = await breakevenByProduct(ids, [market], 90), { limit, losing } = goalTogether([...found.values()].map((x) => x.sold))
  return {
    items: Object.fromEntries([...found].map(([id, x]) => [id, said(x.limit, x.grossRevenueCents)])),
    ...(limit ? { all: { ...said(limit, [...found.values()].reduce((n, x) => n + x.grossRevenueCents, 0)), losing } } : {}),
  }
}
