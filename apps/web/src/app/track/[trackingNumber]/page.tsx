/**
 * The buyer's parcel page, opened from the link in our mail: `/track/<number>?lang=de&k=<proof>`. No sign-in. Read on the server,
 * so the first picture is the page and not a wheel that turns. Amazon and eBay show their own; this is for an own shop's buyers.
 */
import { cache } from 'react'
import type { Metadata } from 'next'
import { sellerOf } from '@/lib/public-seller'
import { BUYER } from '../../_outside/buyerWords'
import { buyerLang } from '../../_outside/languages'
import { plainToken, readAcceptLanguage, readPublic } from '../../_outside/server'
import { Parcel } from './Parcel'
import type { ParcelPage } from './parcelSays'

export const dynamic = 'force-dynamic'
// The proof in the address stays between the buyer and us.
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ trackingNumber }, query, accept] = await Promise.all([params, searchParams, readAcceptLanguage()])
  const answer = await readParcel(plainToken(trackingNumber), query.k)
  return { title: BUYER[buyerLang(query.lang, 'body' in answer ? answer.body.page?.language : undefined, accept)].parcel.path, robots: { index: false, follow: false }, referrer: 'no-referrer' }
}

interface Props { params: Promise<{ trackingNumber: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
interface Answer { trackingNumber: string; page?: ParcelPage; seller?: unknown }
const MARK = /^w\.[a-zA-Z0-9_-]{8,100}\./
/** One read for the page and for the name in the tab, which speaks the same language. */
const readParcel = cache((token: string, k: string | string[] | undefined) => readPublic<Answer>(`/public/track/${encodeURIComponent(token)}${typeof k === 'string' ? `?k=${encodeURIComponent(k)}` : ''}`))

export default async function TrackingPage({ params, searchParams }: Props) {
  const [{ trackingNumber }, query, accept] = await Promise.all([params, searchParams, readAcceptLanguage()])
  const token = plainToken(trackingNumber)
  const mark = MARK.exec(token)?.[0] ?? ''
  const answer = await readParcel(token, query.k)
  const found = 'body' in answer ? answer.body : null
  // Not found: the page still says whose shop the link was from, so the buyer can write to somebody.
  const seller = found ? found.seller : await readPublic<{ seller?: unknown }>(`/public/seller/${encodeURIComponent(`${mark}seller`)}`).then((read) => ('body' in read ? read.body.seller : null))
  return (
    <Parcel
      lang={buyerLang(query.lang, found?.page?.language, accept)} seller={sellerOf(seller)} mark={mark} number={found?.trackingNumber ?? token.replace(MARK, '')}
      page={found?.page ?? null} fail={'fail' in answer ? answer.fail : found?.page ? null : 'down'} now={Date.now()}
    />
  )
}
