/**
 * A tax rate that changes in a market whose ads count without the tax: a person sets another one on the Tax tab of Insights, or the
 * first day of one that they set comes. The limits follow, and the log says why (`tax_rate_moved`, read by ads-control-changes.service.ts).
 *
 * Until this has run, the market counts with the rate of before (market-tax.ts `rate`). The new rate and its line are written together,
 * so no limit moves without a line. It runs before each look of the rules (tax-switch.service.ts `followTaxRates`) and before eBay's
 * limits are written (ebay-margin.ts). A rate that nobody says any more is no other rate: the one of before goes on counting.
 */
import { Prisma } from '@prisma/client'
import { adsMarketName } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import type { TaxedShop } from './left-for-ads.js'
import { countedRates, openTax, taxPct } from './market-tax.js'

export interface TaxRateMove { market: string; from: number; to: number }
/** Nobody is known who changed it: it came with the market itself. */
const NOBODY = 'system:tax-rate'

export async function moveTaxRates(shop: TaxedShop): Promise<TaxRateMove[]> {
  const tax = await openTax(shop)
  if (!tax.on) return []
  const select = { id: true, taxOutMarkets: true, taxOutRates: true } as const
  // Its real key: `singleton` is another key in each business, and only a read of one row translates it.
  const state = shop === 'AMAZON'
    ? await prisma.adsAutomationState.findUniqueOrThrow({ where: { id: 'singleton' }, select })
    : await prisma.marketingAutomationState.findFirstOrThrow({ where: { channel: shop }, select })
  const counted = countedRates(state.taxOutRates), next = { ...counted }, moves: TaxRateMove[] = []
  for (const market of state.taxOutMarkets) {
    const known = tax.known(market), to = known === null ? null : taxPct(known), was = counted[market]?.pct
    if (to === null || to === was) continue
    // `was` is the highest rate of before, so the lowest limit: two moves before a rule has looked (22 % → 1 % → 0 %) are still one way up in steps.
    next[market] = { pct: to, ...(was === undefined ? {} : { was: Math.max(was, counted[market]?.was ?? 0) }) }
    if (was !== undefined) moves.push({ market, from: was, to })
  }
  if (Object.entries(next).every(([m, r]) => counted[m] === r)) return []
  const setBy = new Map((moves.length ? await prisma.vatRate.findMany({ where: { country: { in: moves.map((m) => m.market) }, area: '', fromDay: { lte: new Date(`${tax.day}T00:00:00Z`) } }, orderBy: { fromDay: 'asc' }, select: { country: true, setBy: true, fromDay: true } }) : []).map((r) => [r.country, r]))
  const moved = await prisma.$transaction(async (tx) => {
    // Two may look at once: only the first one finds the rates of before, and only it writes the lines.
    const where = { id: state.id, taxOutAt: { not: null }, taxOutRates: { equals: state.taxOutRates === null ? Prisma.DbNull : (state.taxOutRates as Prisma.InputJsonValue) } }, data = { taxOutRates: next as Prisma.InputJsonValue }
    const { count } = shop === 'AMAZON' ? await tx.adsAutomationState.updateMany({ where, data }) : await tx.marketingAutomationState.updateMany({ where, data })
    if (!count) return false
    for (const { market, from, to } of moves) {
      const set = setBy.get(market), said = set && tax.saidBy(market) === 'SET' ? set : null
      await tx.advertisingActionLog.create({
        data: {
          userId: said?.setBy ? `user:${said.setBy}` : NOBODY, actionType: 'tax_rate_moved', entityType: 'TAX_SWITCH', entityId: shop,
          payloadBefore: { market, pct: from }, payloadAfter: { market, pct: to, ...(said ? { fromDay: said.fromDay.toISOString().slice(0, 10) } : {}) }, amazonResponseStatus: 'SUCCESS',
          evidence: { metric: 'operator_autonomy', note: `The tax rate of ${adsMarketName(market)} went from ${from}% to ${to}%: what a sale leaves for ads on ${channelLabel(shop)} follows` },
        },
      })
    }
    return true
  })
  return moved ? moves : []
}
