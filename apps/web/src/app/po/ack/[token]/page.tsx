/**
 * The page a supplier opens from our mail. No sign-in and no app frame: the link is the key, and the server finds the order
 * by it (GET /api/po/ack/:token). `?lang=en|it|zh` keeps the language that was picked.
 */
import type { Metadata } from 'next'
import PoAckClient from './PoAckClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'
export const metadata: Metadata = { title: 'Purchase order', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default async function PoAckPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string | string[] }> }) {
  const [{ token }, query] = await Promise.all([params, searchParams])
  return <PoAckClient token={token} lang={typeof query.lang === 'string' ? query.lang : undefined} />
}
