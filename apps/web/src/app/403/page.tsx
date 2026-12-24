/** "You cannot open this page". The server sends here (lib/workspaces/server.ts) and says which page and which business. */
import type { Metadata } from 'next'
import { NoRight } from '../_outside/NoRight'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].right.titlePlain} · Nexus` } }

export default async function ForbiddenPage({ searchParams }: { searchParams: Promise<{ page?: string | string[]; w?: string | string[] }> }) {
  const [query, lang] = await Promise.all([searchParams, readTeamLang()])
  // An address of ours and an id of ours, or nothing: this page never names or opens anything else.
  const page = typeof query.page === 'string' && /^\/(?![/\\])[\w\-./[\]]{0,200}$/.test(query.page) ? query.page : null
  const business = typeof query.w === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(query.w) ? query.w : null
  return <NoRight lang={lang} business={business} page={page} />
}
