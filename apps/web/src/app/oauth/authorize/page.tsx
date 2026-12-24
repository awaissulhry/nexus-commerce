/** Where Claude sends a person who wants to connect it (OAuth 2.1): Consent.tsx reads the request from the address and asks the API. */
import type { Metadata } from 'next'
import { readTeamLang } from '../../_outside/server'
import { Consent } from './Consent'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Connect · Nexus', robots: { index: false, follow: false } }
export default async function AuthorizePage() { return <Consent lang={await readTeamLang()} /> }
