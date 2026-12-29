/** A new password from the link in our mail (`?token=`). Public: the link is the key, so it is never sent on to another site. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { NewPassword } from './NewPassword'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].reset.title} · Nexus`, referrer: 'no-referrer', robots: { index: false, follow: false } } }
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const [{ token }, lang] = await Promise.all([searchParams, readTeamLang()])
  return <NewPassword lang={lang} token={typeof token === 'string' ? token : ''} />
}
