/** Ask for a new password. Public. */
import type { Metadata } from 'next'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { Forgot } from './Forgot'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].forgot.title} · Nexus` } }
export default async function ForgotPasswordPage() { return <Forgot lang={await readTeamLang()} /> }
