/**
 * The clock of the sales (`services/pricing/sales/sale-write.ts` `tickSales`), every 5 minutes: Shopify knows no sale dates,
 * so the lower price goes in on the first day and the old one back after the last; an Amazon sale that waited for another
 * one goes out; what the channels ended by themselves is written down.
 *
 * It does only what a person asked for with "Send" in Pricing › Sales and offers, so it is on by default: switched off, a
 * sale on Shopify would never end. NEXUS_ENABLE_PRICE_SALES=0 stops it. Running it twice does nothing twice.
 */
import cron from '../lib/cron/clustered.js'
import { tickSales } from '../services/pricing/sales/sale-write.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'

let task: ReturnType<typeof cron.schedule> | null = null
const off = () => process.env.NEXUS_ENABLE_PRICE_SALES === '0'

export function startPriceSalesCron(): void {
  if (task || off()) return
  task = cron.schedule('*/5 * * * *', async () => {
    if (off()) return
    await recordCronRun('price-sales', async () => {
      const r = await tickSales()
      return `begun=${r.begun} ended=${r.ended} notBack=${r.notBack}`
    }).catch((error) => logger.error('price-sales cron failed', { error: error instanceof Error ? error.message : String(error) }))
  })
}
export function stopPriceSalesCron(): void { task?.stop(); task = null }
