/**
 * Does Nexus answer? One small memory for the whole tab (24 December 2026).
 *
 * A server that does not answer is not a person who is signed out: the page stays, its rows stay, what was typed stays, and
 * one calm line says that Nexus tries again by itself. Every call of a page passes `note` (`install-fetch.ts`). One call without
 * an answer is only a doubt (one slow report, one carrier that is down): then `probe` asks the server itself, and only its
 * silence counts. While it is lost, the probe goes again after growing pauses, at a press, when the device is online again and
 * when the person comes back to the tab.
 *
 * No React here, so that every step is a test.
 */
export const RETRY_SECONDS = [3, 5, 10, 15, 30] as const
/**
 * A doubt waits this long before the server is asked. A page that is left breaks off its own open calls: that is no lost server,
 * and a question of a dying page is never answered (seen in the sheet test: a call that stayed open for ever).
 */
export const DOUBT_MS = 400
/** After a doubt that was none: how long the next doubts are not looked at. */
const CALM_MS = 5_000

export interface Lost {
  since: number
  /** When the server answered last: how old the page is. Null = it never did in this tab. */
  lastGood: number | null
  trying: boolean
  /** The time of the next try by itself. */
  nextAt: number
  /** The device says that it has no internet. */
  offline: boolean
}
export interface ConnectionState { lost: Lost | null; /** When it came back last. */ backAt: number | null }
export interface Connection {
  state: () => ConnectionState
  subscribe: (listener: () => void) => () => void
  /** A call of a page: an answer, or none. */
  note: (kind: 'good' | 'doubt') => void
  /** The session could not be read: no doubt left. */
  lose: () => void
  tryNow: () => void
}

export function createConnection(deps: { probe: () => Promise<'answers' | 'none'>; offline: () => boolean; onBack: () => void }): Connection {
  let state: ConnectionState = { lost: null, backAt: null }
  let lastGood: number | null = null
  let step = 0
  let asking = false
  let calmUntil = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let doubt: ReturnType<typeof setTimeout> | null = null
  const noDoubt = () => { if (doubt) clearTimeout(doubt); doubt = null }
  const listeners = new Set<() => void>()
  const set = (next: ConnectionState) => { state = next; for (const listener of [...listeners]) listener() }

  const wait = () => {
    if (timer) clearTimeout(timer)
    const seconds = RETRY_SECONDS[Math.min(step, RETRY_SECONDS.length - 1)]
    step += 1
    timer = setTimeout(() => { timer = null; void ask() }, seconds * 1000)
    set({ ...state, lost: { since: state.lost?.since ?? Date.now(), lastGood, trying: false, nextAt: Date.now() + seconds * 1000, offline: deps.offline() } })
  }
  const ask = async () => {
    noDoubt()
    if (asking) return
    asking = true
    if (state.lost) set({ ...state, lost: { ...state.lost, trying: true } })
    const answer = await deps.probe().catch(() => 'none' as const)
    asking = false
    if (answer === 'none') { wait(); return }
    calmUntil = Date.now() + CALM_MS
    lastGood = Date.now()
    if (timer) clearTimeout(timer)
    timer = null
    step = 0
    if (state.lost) { set({ lost: null, backAt: Date.now() }); deps.onBack() }
  }
  return {
    state: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    note: (kind) => {
      // An answer to any call takes the doubt away: the server is there.
      if (kind === 'good') { noDoubt(); if (state.lost) void ask(); else lastGood = Date.now(); return }
      if (!state.lost && !doubt && Date.now() >= calmUntil) doubt = setTimeout(() => { void ask() }, DOUBT_MS)
    },
    lose: () => { noDoubt(); if (!state.lost) wait() },
    tryNow: () => { if (state.lost) void ask() },
  }
}
