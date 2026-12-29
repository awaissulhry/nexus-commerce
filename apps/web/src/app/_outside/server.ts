import 'server-only'
/** What the server knows before a page outside is drawn: the language, so nothing changes under the reader's eyes, and the API's answer. */
import { cookies, headers } from 'next/headers'
import { getBackendUrl } from '@/lib/backend-url'
import { teamLang, type TeamLang } from './languages'

/** The language of a page of the team: picked before on this device (the app's own language cookie), else the browser's. */
export async function readTeamLang(): Promise<TeamLang> {
  const [jar, incoming] = await Promise.all([cookies(), headers()])
  return teamLang(jar.get('nexus:locale')?.value, incoming.get('accept-language'))
}
export const readAcceptLanguage = async (): Promise<string | null> => (await headers()).get('accept-language')

/** The key in an address of ours. A broken % sign (a mail program that cut the link) is looked for as it is: "this link does not work". */
export const plainToken = (raw: string): string => { try { return decodeURIComponent(raw) } catch { return raw } }

/**
 * One read of the API for a page without a sign-in. `body`: the answer; `missing`: this link names nothing; `down`: no answer now.
 * The visitor's address goes along, so the API's limits count the visitor and not our web server.
 */
export async function readPublic<Body>(path: string): Promise<{ body: Body } | { fail: 'missing' | 'down' }> {
  const incoming = await headers()
  try {
    const answer = await fetch(`${(process.env.NEXUS_API_PROXY_TARGET ?? getBackendUrl()).replace(/\/+$/, '')}/api${path}`, {
      cache: 'no-store', headers: { 'x-forwarded-for': incoming.get('x-forwarded-for') ?? '', 'user-agent': incoming.get('user-agent') ?? '' }, signal: AbortSignal.timeout(15_000),
    })
    if (answer.ok) return { body: (await answer.json()) as Body }
    return { fail: answer.status === 404 || answer.status === 400 ? 'missing' : 'down' }
  } catch { return { fail: 'down' } }
}
