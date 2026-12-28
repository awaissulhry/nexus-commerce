/**
 * Where the unsubscribe link of our review mails leads after the server recorded it (`GET /api/email/unsubscribe`). It speaks the
 * language of the mail (`lang`) and names the business of the mail (`from`); `t` names the one record, so a mistake can be taken
 * back. A business that is not known is not named: never another one's name or address.
 */
import type { Metadata } from 'next'
import { sellerOf } from '@/lib/public-seller'
import { BUYER } from '../_outside/buyerWords'
import { buyerLang } from '../_outside/languages'
import { readAcceptLanguage, readPublic } from '../_outside/server'
import { NoMails } from './NoMails'

export const dynamic = 'force-dynamic'
interface Props { searchParams: Promise<Record<string, string | string[] | undefined>> }
const langOf = async (query: Record<string, string | string[] | undefined>) => buyerLang(query.lang, undefined, await readAcceptLanguage())
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const query = await searchParams
  const words = BUYER[await langOf(query)].mails
  return { title: query.failed === '1' ? words.offTitle : words.title, robots: { index: false, follow: false }, referrer: 'no-referrer' }
}

export default async function UnsubscribedPage({ searchParams }: Props) {
  const query = await searchParams
  const one = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : null)
  const [ticket, from] = [one('t'), one('from')]
  const [mails, shop] = await Promise.all([
    ticket ? readPublic<{ address: string | null; off: boolean; seller?: unknown }>(`/r/mails/${encodeURIComponent(ticket)}`) : null,
    // Asked from the server by the link's business: a name or an address in the page's own address could be anybody's.
    from ? readPublic<{ seller?: unknown }>(`/public/seller/${encodeURIComponent(from)}`) : null,
  ])
  const known = mails && 'body' in mails ? mails.body : null
  return <NoMails lang={await langOf(query)} seller={sellerOf(known?.seller ?? (shop && 'body' in shop ? shop.body.seller : null))} failed={one('failed') === '1'} ticket={known ? ticket : null} address={known?.address ?? null} off={known?.off ?? true} />
}
