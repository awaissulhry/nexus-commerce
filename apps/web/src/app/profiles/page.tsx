/** Choose a business. `?next=` is the page that was asked for without one; `?create=1` opens the window for a new one. */
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { readTeamLang } from '../_outside/server'
import { TEAM } from '../_outside/teamWords'
import { ChooseBusiness } from './ChooseBusiness'

export const dynamic = 'force-dynamic'
export async function generateMetadata(): Promise<Metadata> { return { title: `${TEAM[await readTeamLang()].choose.title} · Nexus` } }
export default async function ProfilesPage() { return <Suspense><ChooseBusiness lang={await readTeamLang()} /></Suspense> }
