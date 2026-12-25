/** What stops when an Amazon market goes off, and what comes back when it goes on, in words with the true numbers. Pure. */
import type { MarketLook } from '../_lib/types'
import { dateWords, plural } from '../_lib/words'

/** Since when the orders are read too. More than 30 days back Nexus does not go: then a person looks for the rest. */
export const sinceWords = (look: Pick<MarketLook, 'readsSince'>) => `Orders since ${dateWords(new Date(look.readsSince!))}`
function timeBetween(look: MarketLook): string {
  const too = `${sinceWords(look)} are read too, with the next reading.`
  if (!look.offSince) return `${too} Nexus does not know since when this market is off, so it goes 30 days back.`
  return look.offSince < look.readsSince! ? `${too} It is off since ${dateWords(new Date(look.offSince))}: look for the older ones in Seller Central.` : too
}

export interface MarketStops { warning: { title: string; text: string } | null; lines: Array<[string, string]> }
export function marketStops(look: MarketLook): MarketStops {
  const { name, live, openOrders, openReturns } = look
  if (!look.on) return {
    warning: null,
    lines: [
      ['Orders, returns, money', 'Nexus reads them again, about every 15 minutes.'],
      ['Orders of the time between', timeBetween(look)],
      ['Your stock', 'Each of these orders that you ship yourself takes its pieces from your stock, also when you sent it already. Did you count since then? Then count again.'],
      ['Buyers', 'Nobody gets a review request that comes too late.'],
      ['Products', 'The market stands again in the lists where you fill in, check and publish products.'],
    ],
  }
  const open = [openOrders && plural(openOrders, 'open order'), openReturns && plural(openReturns, 'open return')].filter(Boolean).join(' and ')
  return {
    // The worst case: a buyer pays, and nobody here knows it.
    warning: live ? { title: 'Buyers can still buy there', text: `${plural(live, 'listing')} ${live === 1 ? 'stays' : 'stay'} on sale on ${name}. You will not see ${live === 1 ? 'its' : 'their'} orders here. End the listings first, or look into Seller Central every day.` } : null,
    lines: [
      ['Orders', `New orders of ${name} do not come in.`],
      ['Returns', 'New returns do not come in.'],
      ['Money', 'Payouts and fees of this market are not read. Insights and Tax get no new numbers of it.'],
      ['Open now', open ? `${open} ${openOrders + openReturns === 1 ? 'stays' : 'stay'} in Nexus, but news of ${openOrders + openReturns === 1 ? 'it' : 'them'} does not come any more.` : 'Nothing.'],
      ['Stock and prices', live ? 'They still go to the listings that are on sale.' : 'No listing is on sale there.'],
      ['Products', 'The market leaves the lists where you fill in, check and publish products. What you typed stays.'],
      ['What stays', 'All old orders, returns and numbers. You can switch it on again at any time.'],
    ],
  }
}
