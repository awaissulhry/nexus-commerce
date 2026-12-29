import { plural } from '../_lib/words'

/** What `GET /api/accounts/:id/blast-radius` answers: the numbers stand under `counts`. Read one level too high, the window said "No listing" for 1,004 of them. */
export interface RadiusAnswer { counts: Radius }
export interface Radius { listings: number; variantListings: number; memberships: number; orders: number; policies: number; campaigns: number }

/** The numbers, or null when the answer has none: then the window says that it does not know, never "none". */
export function radiusOf(answer: RadiusAnswer | null): Radius | null {
  const counts = answer?.counts
  return counts && typeof counts.listings === 'number' && typeof counts.orders === 'number' ? counts : null
}

/** `live`: what is on sale there now, the number of the card. */
export function listingsStop(radius: Radius, live: number | null, channel: string): string {
  const onSale = live ?? radius.listings
  if (onSale) return `${plural(onSale, 'listing')} ${onSale === 1 ? 'stays' : 'stay'} online on ${channel}, but ${onSale === 1 ? 'gets' : 'get'} no new stock and prices. You can sell too much.`
  return radius.listings ? `${plural(radius.listings, 'listing')} ${radius.listings === 1 ? 'stands' : 'stand'} on this account in Nexus. None is on sale there now.` : 'No listing stands on this account.'
}
