/**
 * The address of a parcel's page (`/track/<number>`), as our own mails carry it: the business, the language of the buyer and
 * the proof that the mail made it. Only with that proof the page shows the goods; a number typed by hand shows the towns and
 * the times.
 */
import { scopePublicToken } from '../../lib/workspace-public-links.js'
import type { BuyerLanguage } from './buyer-language.js'
import { proofOf, proves } from './public-proof.js'

const same = (trackingNumber: string) => trackingNumber.trim().toUpperCase()

export const parcelProof = (trackingNumber: string): string | null => proofOf('parcel', same(trackingNumber))
export const parcelIsProven = (trackingNumber: string, given: unknown): boolean => proves('parcel', same(trackingNumber), given)

/** Null while this server has no public address for the page (NEXUS_BRANDED_TRACKING_BASE_URL): the mail then links the carrier. */
export function parcelPageUrl(trackingNumber: string | null | undefined, language: BuyerLanguage): string | null {
  const base = (process.env.NEXUS_BRANDED_TRACKING_BASE_URL ?? '').trim().replace(/\/+$/, '')
  if (!base || !trackingNumber) return null
  const proof = parcelProof(trackingNumber)
  const query = new URLSearchParams({ lang: language, ...(proof ? { k: proof } : {}) })
  return `${base}/track/${encodeURIComponent(scopePublicToken(trackingNumber))}?${query}`
}
