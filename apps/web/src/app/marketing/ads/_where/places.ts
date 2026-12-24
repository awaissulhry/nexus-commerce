/**
 * The places of the advertising pages: one channel in one market ("Amazon Italy", "eBay Germany"), as the API lists them.
 * There is no list of channels or markets in the web: a new market or a new channel shows up here when the API names it.
 *
 * ONE reader, `readPlaces` (`GET /api/advertising/places`). The types below are the part of that answer the bar uses; the
 * full contract is `@nexus/shared/ads-places`, whose types can take their place without another change.
 */
import { getBackendUrl } from '@/lib/backend-url'

/** An amount in the smallest unit of its currency. Without the right to see ads money the API leaves `spendCents` out. */
export interface PlaceCost { currency: string; spendCents?: number }

export interface AdsPlace {
  /** `amazon-IT`; a channel that does not say its market has its name alone: `google`. */
  id: string
  /** AMAZON, EBAY, … */
  channel: string
  /** Two letters; null when the channel's numbers have no market. */
  market: string | null
  /** "Amazon Italy". */
  name: string
  /** false: the business sells there, but has no ads there. */
  hasAds: boolean
  /** What the ads cost in the window: one amount per currency, empty while no day of it was read. */
  numbers: { cost: PlaceCost[] }
}

export interface AdsChannel { channel: string; label: string }

export interface PlacesAnswer {
  window: { from: string; to: string; days: number }
  /** Largest ads cost first; places without ads last. */
  places: AdsPlace[]
  channels: AdsChannel[]
}

/** Every place of the business, with what its ads cost in the last 30 finished days. Throws a sentence a person can read. */
export async function readPlaces(signal?: AbortSignal): Promise<PlacesAnswer> {
  const r = await fetch(`${getBackendUrl()}/api/advertising/places`, { cache: 'no-store', signal })
  if (!r.ok) throw new Error(r.status === 403 ? 'You may not see the ads of this business.' : `The channels and markets could not be read (${r.status}).`)
  const body = (await r.json()) as Partial<PlacesAnswer> | null
  if (!body || !Array.isArray(body.places) || !Array.isArray(body.channels) || !body.window) throw new Error('The answer about channels and markets could not be understood.')
  return body as PlacesAnswer
}
