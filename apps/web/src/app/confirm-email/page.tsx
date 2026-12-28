/** The link in the mail to a new login address (`?token=`). Public: the link is the key, so it is never sent on to another site. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { ConfirmEmail } from './ConfirmEmail'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].address.title} · Nexus`, referrer: 'no-referrer', robots: { index: false, follow: false } } }
export default async function ConfirmEmailPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const [{ token }, lang] = await Promise.all([searchParams, readTeamLang()])
  return <ConfirmEmail lang={lang} token={typeof token === 'string' ? token : ''} />
}
