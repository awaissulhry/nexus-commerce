/**
 * The places of the advertising pages: one channel in one market ("Amazon Italy", "eBay Germany"), as the API lists them.
 * There is no list of channels or markets in the web: a new market or a new channel shows up here when the API names it.
 * The contract and its sum rules are `@nexus/shared/ads-places`.
 */
import type { AdsChannelCard, AdsPlace, AdsPlacesAnswer } from '@nexus/shared/ads-places'
import { getBackendUrl } from '@/lib/backend-url'

export type { AdsPlace, AdsPlacesAnswer }
/** The part of a channel's card the bar needs. */
export type AdsChannel = Pick<AdsChannelCard, 'channel' | 'label'>

/** Every place of the business, with what its ads cost in the last 30 finished days. Throws a sentence a person can read. */
export async function readPlaces(signal?: AbortSignal): Promise<AdsPlacesAnswer> {
  const r = await fetch(`${getBackendUrl()}/api/advertising/places`, { cache: 'no-store', signal })
  if (!r.ok) throw new Error(r.status === 403 ? 'You may not see the ads of this business.' : `The channels and markets could not be read (${r.status}).`)
  const body = (await r.json()) as Partial<AdsPlacesAnswer> | null
  if (!body || !Array.isArray(body.places) || !Array.isArray(body.channels) || !body.window) throw new Error('The answer about channels and markets could not be understood.')
  return body as AdsPlacesAnswer
}
