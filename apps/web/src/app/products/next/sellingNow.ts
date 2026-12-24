/**
 * Is it still on sale? Moving a product to Deleted leaves its listings on the channels: buyers can still buy it. The
 * question before a delete says so with the true number (`GET /api/products/selling-now`), and the Deleted view marks such
 * rows with the same count. Pure.
 */
import { channelLabel } from '@/app/listings/_readiness/marketChips'

/** The server's answer: of the named products (a main product with its variations), what sells now. */
export interface SellingNow { products: number; channels: string[]; listings: number }

const count = (n: number, one: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : `${one}s`}`

/** The warning of the question; null when nothing sells. `chosen`: how many products the person deletes. */
export function sellingSentence(now: SellingNow, chosen: number): string | null {
  if (now.listings === 0) return null
  const where = `${count(now.channels.length, 'channel')} (${now.channels.map(channelLabel).join(', ')}: ${count(now.listings, 'listing')})`
  if (chosen === 1) return `This product is live on ${where}. It stays on sale there until you end the listings.`
  return now.products === 1 ? `One of these products is live on ${where}. It stays on sale there until you end the listings.`
    : `${now.products === chosen ? 'These products are' : `${now.products} of these products are`} live on ${where}. They stay on sale there until you end the listings.`
}

/** The red mark of a row in the Deleted view; null when nothing sells. */
export const stillOnSaleWords = (liveListings: number): string | null => (liveListings > 0 ? `Still on sale: ${count(liveListings, 'listing')}` : null)
