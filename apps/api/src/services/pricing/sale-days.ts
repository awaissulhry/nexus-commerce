/**
 * The days of a sale. Both days are in the sale, by the clock of its market: a sale "until 31 January" on Amazon Italy
 * ends at midnight in Rome, one on Amazon UK an hour later. A store that sells everywhere (Shopify, Etsy) has no clock of
 * its own: the clock of the business counts.
 *
 * ONE answer to "does this sale count now?" for the pricing engine, the Prices page, the sales list and the timers.
 */
import { placeOf } from '../messages/thread-rules.js'
import { addDays, dayOf, startOf } from '../numbers/period.js'

const HOME_ZONE = 'Europe/Rome'
export const zoneOfMarket = (marketplace: string, homeZone: string = HOME_ZONE): string => {
  const code = marketplace.toUpperCase()
  return placeOf(code === 'GB' ? 'UK' : code, null)?.timeZone ?? homeZone
}
export const todayIn = (marketplace: string, at: Date = new Date(), homeZone?: string): string => dayOf(at, zoneOfMarket(marketplace, homeZone))

/** NO_DAYS: a sale price without both days. No channel is ever sent one, so no buyer sees it. */
export type SaleWhen = 'RUNNING' | 'PLANNED' | 'ENDED' | 'NO_DAYS'
export function saleWhen(days: { start: string | null; end: string | null }, today: string): SaleWhen {
  if (!days.start || !days.end) return 'NO_DAYS'
  if (today < days.start) return 'PLANNED'
  return today > days.end ? 'ENDED' : 'RUNNING'
}

/** The first moment of the first day, and the first moment after the last one. */
export function saleMoments(days: { start: string; end: string | null }, marketplace: string, homeZone?: string): { from: Date; to: Date | null } {
  const zone = zoneOfMarket(marketplace, homeZone)
  return { from: startOf(days.start, zone), to: days.end ? startOf(addDays(days.end, 1), zone) : null }
}
