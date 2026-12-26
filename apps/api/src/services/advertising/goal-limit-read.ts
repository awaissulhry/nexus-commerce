/** The reads of goal-limit.ts: the tax of each market of Amazon, and what a sale of some products leaves for ads. */
import { taxInside, taxPair } from '@nexus/shared/ads-limit'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import prisma from '../../db.js'
import { breakevenByProduct } from './ads-target-acos.service.js'
import { goalLimit, taxAt, type TaxAt } from './goal-limit.js'

export const amazonTax = async (): Promise<TaxAt> => taxAt(await prisma.marketplace.findMany({ where: { channel: 'AMAZON' }, select: { code: true, vatRate: true, taxInclusive: true, region: true } }))

export interface Earns { /** With the tax still in the price, 0 to 1. */ earns: number; earnsTax?: AdsTaxPair; soldCents: number }
/** By product, 90 days of one market; a product whose cost is not really known is not in it. */
export async function earnsOf(ids: readonly string[], market: string): Promise<Record<string, Earns>> {
  const [found, tax] = await Promise.all([breakevenByProduct(ids, [market], 90), amazonTax()]), rate = tax(market)
  // Three digits of a part of 1 are the one digit of the percent that Products has.
  return Object.fromEntries([...found].map(([id, x]) => {
    const grossCents = x.grossRevenueCents, earnsTax = taxPair(goalLimit({ grossCents, leftCents: x.breakevenAcos * grossCents, taxCents: taxInside(grossCents, rate) }), (part) => Math.round(part * 1000) / 1000)
    return [id, { earns: x.breakevenAcos, ...(earnsTax ? { earnsTax } : {}), soldCents: grossCents }]
  }))
}
