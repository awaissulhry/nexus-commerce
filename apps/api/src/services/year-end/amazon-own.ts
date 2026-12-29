/**
 * Amazon's own numbers of our goods on the last night of the year: what can be sold, what Amazon keeps back (ordered, or moving
 * between its centres), what is damaged, and what is on its way there. Nexus keeps only the first of them as stock, so the
 * accountant would else need a report of Amazon from that evening.
 *
 * One read per country, the same call as the read of the FBA stock every 15 minutes (amazon-inventory.service.ts), through the
 * gateway. It only reads, and no stock number in Nexus comes from here. It asks only where that read is on
 * (NEXUS_ENABLE_AMAZON_INVENTORY_CRON=1); NEXUS_ENABLE_YEAR_END_AMAZON_READ=0 stops this one alone.
 *
 * The same piece can stand under several countries (Pan-EU), so the countries are never added up. `home` is the
 * country whose number Nexus shows as FBA stock.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { AmazonService, type FBAInventoryRow } from '../marketplaces/amazon.service.js'
import type { AmazonOwn, AmazonOwnRow } from './amazon-own-rows.js'

const homeId = () => process.env.AMAZON_MARKETPLACE_ID ?? 'APJ6JRA9NG5V4'
const amazon = new AmazonService()
const row = (r: FBAInventoryRow): AmazonOwnRow => ({
  sku: r.sku, asin: r.asin, fnsku: r.fnsku, canSell: r.fulfillableQuantity, keptBack: r.reservedQuantity, notSellable: r.unfulfillableQuantity,
  planned: r.inboundWorkingQuantity, travelling: r.inboundShippedQuantity, arriving: r.inboundReceivingQuantity, total: r.totalQuantity,
})
const empty = (r: AmazonOwnRow) => !(r.canSell || r.keptBack || r.notSellable || r.planned || r.travelling || r.arriving || r.total)
const tooOften = (words: string) => /QuotaExceeded|\b429\b|throttl|too many/i.test(words)

/** The countries to ask, the home one first. */
async function markets(): Promise<Array<{ code: string; id: string }>> {
  const home = homeId()
  const known = await prisma.marketplace.findMany({ where: { channel: 'AMAZON', marketplaceId: { not: null } }, orderBy: { code: 'asc' }, select: { code: true, marketplaceId: true, isActive: true, isParticipating: true } })
  const code = known.find((m) => m.marketplaceId === home)?.code ?? home
  return [{ code, id: home }, ...known.filter((m) => m.isActive && m.isParticipating && m.marketplaceId !== home).map((m) => ({ code: m.code, id: m.marketplaceId! }))]
}

/** null = nothing to ask: this business has no Amazon account here, or the read is off. Never throws. */
export async function askAmazonOwn(): Promise<AmazonOwn | null> {
  if (process.env.NEXUS_ENABLE_AMAZON_INVENTORY_CRON !== '1' || process.env.NEXUS_ENABLE_YEAR_END_AMAZON_READ === '0') return null
  const out: AmazonOwn = { home: homeId(), markets: [], notRead: [] }
  try {
    if (!(await amazon.isConfigured())) return null
    let stopped: string | null = null
    for (const m of await markets()) {
      if (stopped) { out.notRead.push({ market: m.code, why: stopped }); continue }
      try {
        const rows = await amazon.fetchFBAInventory({ marketplaceId: m.id })
        out.markets.push({ market: m.code, marketplaceId: m.id, readAt: new Date().toISOString(), rows: rows.map(row).filter((r) => !empty(r)).sort((a, b) => a.sku.localeCompare(b.sku)) })
      } catch (error) {
        const words = error instanceof Error ? error.message : String(error)
        logger.warn('year-end: Amazon gave no numbers for a country', { market: m.code, error: words })
        const why = tooOften(words) ? 'Amazon was asked too often' : 'Amazon did not answer'
        if (tooOften(words)) stopped = why
        out.notRead.push({ market: m.code, why })
      }
    }
  } catch (error) {
    logger.warn('year-end: Amazon could not be asked', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
  return out
}
