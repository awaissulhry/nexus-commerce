/**
 * The one connection of this tab (`connection.ts`), its question to the server, and the word to every page when it is back.
 * `install-fetch.ts` tells it about every call; `AuthProvider` reads the session again when it is back; `NoAnswerBar` and
 * `_outside/NoAnswer` show it.
 */
import { useSyncExternalStore } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { createConnection, type ConnectionState } from './connection'
import { answerKind, SESSION_TIMEOUT_MS } from './session-read'

/** On `window`, when Nexus answers again. The session is read first; then the pages are asked to read again. */
export const ANSWERS_AGAIN = 'nexus:answers-again'

/** `/auth/me` without its words: the answer only says that the server is there (401 too: it answered). */
async function probe(): Promise<'answers' | 'none'> {
  try {
    const response = await fetch(`${getBackendUrl()}/api/auth/me`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(SESSION_TIMEOUT_MS) })
    const json = /\bjson\b/i.test(response.headers.get('content-type') ?? '')
    // Read to the end, though nobody needs the words: an answer that is not read keeps the call open (seen: 10 seconds).
    await response.text()
    return answerKind(response) === 'good' && json && response.status !== 500 && response.status !== 429 ? 'answers' : 'none'
  } catch {
    return 'none'
  }
}

export const nexusAnswers = createConnection({
  probe,
  offline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
  onBack: () => { window.dispatchEvent(new Event(ANSWERS_AGAIN)) },
})

let watching = false
/** The device is online again, or the person is back at this tab: no need to wait for the countdown. Once for the tab. */
export function watchConnection(): void {
  if (watching || typeof window === 'undefined' || typeof document === 'undefined') return
  watching = true
  window.addEventListener('online', () => nexusAnswers.tryNow())
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') nexusAnswers.tryNow() })
}

const QUIET: ConnectionState = { lost: null, backAt: null }
export const useNexusAnswers = (): ConnectionState => useSyncExternalStore(nexusAnswers.subscribe, nexusAnswers.state, () => QUIET)
