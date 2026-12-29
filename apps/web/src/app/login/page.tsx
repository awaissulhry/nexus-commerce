/** Sign in. Public; `?next=` is the page that was asked for, `?reset=1` says that a new password was saved. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { SignIn } from './SignIn'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].in.title} · Nexus`, referrer: 'no-referrer' } }

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null)
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, lang] = await Promise.all([searchParams, readTeamLang()])
  return <SignIn lang={lang} next={one(query.next)} newPassword={one(query.reset) === '1'} />
}
