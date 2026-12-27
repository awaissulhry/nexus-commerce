/** An invitation to a business. The link's token stands behind `#`, so it never reaches a server's log. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { Invitation } from './Invitation'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].invite.titleNobody} · Nexus`, referrer: 'no-referrer', robots: { index: false, follow: false } } }
export default async function AcceptWorkspaceInvitationPage() { return <Invitation lang={await readTeamLang()} kind="business" /> }
