/** One question to an owner: "may this person open this page?" The address names the business and the question; the server decides who may read it. */
import type { Metadata } from 'next'
import { readTeamLang } from '../../../../_outside/server'
import { Answer } from './Answer'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Nexus', robots: { index: false, follow: false } }
export default async function AskPage({ params }: { params: Promise<{ business: string; request: string }> }) {
  const [{ business, request }, lang] = await Promise.all([params, readTeamLang()])
  return <Answer lang={lang} business={business} request={request} />
}
