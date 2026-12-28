/** The reads of goal-limit.ts: the tax of each market of Amazon, and what a sale of some products leaves for ads. */
import { taxInside, taxPair, type LimitForAds } from '@nexus/shared/ads-limit'
import type { AdsLosing, AdsTaxPair } from '@nexus/shared/ads-places'
import prisma from '../../db.js'
import { breakevenByProduct } from './ads-target-acos.service.js'
import { goalLimit, goalTogether, taxAt, type TaxAt } from './goal-limit.js'

export const amazonTax = async (): Promise<TaxAt> => taxAt(await prisma.marketplace.findMany({ where: { channel: 'AMAZON' }, select: { code: true, vatRate: true, taxInclusive: true, region: true } }))

/** Three digits of a part of 1: the one digit of the percent that Products has. */
const part = (x: number): number => Math.round(x * 1000) / 1000
export interface Earns { /** With the tax still in the price, 0 to 1. */ earns: number; earnsTax?: AdsTaxPair; soldCents: number }
const said = (limit: LimitForAds, soldCents: number): Earns => { const earnsTax = taxPair(limit, part); return { earns: part(limit.today), ...(earnsTax ? { earnsTax } : {}), soldCents } }
/**
 * 90 days of some products in one market. `items`: each alone; one whose cost is not really known is not in it. `all`: what a goal for all
 * of them is counted from, and which of them lose money; not there when none is known.
 */
export async function earnsOf(ids: readonly string[], market: string): Promise<{ items: Record<string, Earns>; all?: Earns & { losing: AdsLosing[] } }> {
  const [found, tax] = await Promise.all([breakevenByProduct(ids, [market], 90), amazonTax()]), rate = tax(market)
  const parts = [...found].map(([id, x]) => ({ id, grossCents: x.grossRevenueCents, leftCents: x.leftCents, taxCents: taxInside(x.grossRevenueCents, rate) })), { limit, losing } = goalTogether(parts)
  return {
    items: Object.fromEntries(parts.flatMap((p) => { const l = goalLimit(p); return l ? [[p.id, said(l, p.grossCents)]] : [] })),
    ...(limit ? { all: { ...said(limit, parts.reduce((n, p) => n + p.grossCents, 0)), losing } } : {}),
  }
}
