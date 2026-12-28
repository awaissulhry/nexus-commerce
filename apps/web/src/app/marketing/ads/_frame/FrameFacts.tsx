'use client'

/**
 * The frame's few reads, in one place, for the menus and the top bar (`frameFacts.ts` says what they mean). They start
 * when the page is quiet and rest while the tab is hidden, so they never compete with the page's own reads: numbers and
 * state every minute. The comparison with Amazon is the one that costs the server something (it checks the whole
 * account), so its answer counts for five minutes in this tab, also over a reload.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useWorkspaceId } from '@/lib/workspaces/useWorkspace'
import { countsOf, type AutomationState, type BarAnswer, type CountAnswer, type TrustAnswer } from './frameFacts'
import type { Counts } from './menu'

interface Facts { counts: Counts; state: AutomationState | null; trust: TrustAnswer | null; /** Read the state again, after a stop or a start. */ readState: () => Promise<void> }
const Ctx = createContext<Facts>({ counts: {}, state: null, trust: null, readState: async () => {} })
export const useFrameFacts = (): Facts => useContext(Ctx)

async function read<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${getBackendUrl()}/api/advertising/${path}`, { signal: AbortSignal.timeout(20_000) })
    return r.ok ? ((await r.json()) as T) : null
  } catch {
    return null
  }
}

const TRUST_KEY = 'nexus.ads.trust', TRUST_MS = 300_000
async function readTrust(workspace: string): Promise<TrustAnswer | null> {
  const key = `${TRUST_KEY}.${workspace}`
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as { at: number; answer: TrustAnswer } | null
    if (kept && Date.now() - kept.at < TRUST_MS - 5_000) return kept.answer
  } catch { /* read it */ }
  const answer = await read<TrustAnswer>('trust')
  try { if (answer) window.sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), answer })) } catch { /* not kept */ }
  return answer
}

/** Runs `work` once the browser is idle, then every `ms` while the tab is seen. Returns the way to stop it. */
function whenQuiet(work: () => void, ms: number): () => void {
  let timer = 0
  const start = () => { work(); timer = window.setInterval(() => { if (!document.hidden) work() }, ms) }
  const idle = typeof window.requestIdleCallback === 'function'
  const first = idle ? window.requestIdleCallback(start, { timeout: 4_000 }) : window.setTimeout(start, 1_500)
  return () => { if (idle) window.cancelIdleCallback(first); else window.clearTimeout(first); window.clearInterval(timer) }
}

export function FrameFactsProvider({ children }: { children: ReactNode }) {
  const { status, has } = useAuth()
  const workspace = useWorkspaceId() ?? ''
  // Somebody who may only edit review automations (a page of this layout) may not read the ads; asking would only be refused.
  const mayRead = status === 'anon' || (status === 'authed' && has('ads.view'))
  const [counts, setCounts] = useState<Counts>({})
  const [state, setState] = useState<AutomationState | null>(null)
  const [trust, setTrust] = useState<TrustAnswer | null>(null)
  const readState = useCallback(async () => setState(await read<AutomationState>('automation/state')), [])
  useEffect(() => {
    if (!mayRead) return
    const stops = [
      whenQuiet(() => { void readState(); void Promise.all([read<CountAnswer>('suggestions/count'), read<BarAnswer>('top-bar')]).then(([a, bar]) => { if (a || bar) setCounts(countsOf(a, bar)) }) }, 60_000),
      whenQuiet(() => { void readTrust(workspace).then(setTrust) }, TRUST_MS),
    ]
    return () => stops.forEach((stop) => stop())
  }, [mayRead, readState, workspace])
  const value = useMemo(() => ({ counts, state, trust, readState }), [counts, state, trust, readState])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
