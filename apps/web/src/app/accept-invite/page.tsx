/** The older address of an invitation. With business profiles on it is the same page; off, it is an invitation to the whole installation. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { Invitation } from '../accept-workspace-invite/Invitation'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].invite.titleNobody} · Nexus`, referrer: 'no-referrer', robots: { index: false, follow: false } } }
export default async function AcceptInvitePage() { return <Invitation lang={await readTeamLang()} kind={process.env.NEXT_PUBLIC_WORKSPACES_ENABLED === '1' ? 'business' : 'login'} /> }
