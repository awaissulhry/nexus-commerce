/**
 * B-W2b-05 (COL-077, the W2a follow-up "one live bus per browser tab"): ONE connection to the live stream per browser
 * tab (`GET /live` through this app's `/api`, server-sent events), shared by the bell, the badges and every screen that
 * listens — before this, the bell and each page opened their own EventSource (B-W2a-40 note).
 *
 * The stream sends a small "record changed" hint per event the viewer may see (`event: change`, `data: {type, subject,
 * companyId, siteId, occurredAt, act, fields}`), a `ready` when the subscription is live, and pings. A hint is never data: a
 * screen reads the part again. Nothing is replayed, so after a break every listener is told to read everything again
 * (`resync`), and while the stream stays down the bus keeps ONE fallback poll for the whole tab: every `pollMs` it tells
 * every listener to read again (design 00 §1.6: "No page polls; the shell keeps one fallback poll while the channel is
 * down"). The connection opens with the first listener and closes with the last; the Office shell holds one listener for
 * as long as it is mounted, so an Office tab keeps exactly one stream.
 *
 * The state in words is the frame's (design shell.frame h.status): `connecting`, `live`, `offline`.
 *
 * gh-b-2 (glitch hunt 12-07, BASE B1 + B8): a server with no server-sent events (the own server's quick tunnel buffers the
 * stream, so `ready` never comes) or a stream the browser gave up on must still keep the screens fresh:
 *   - the fallback poll runs whenever the stream is down, whether or not it was ever `ready` (before: only after a first
 *     `ready`, so on the tunnel nothing read again until a reload);
 *   - the state is honest (lead 43): `offline` only when the API itself does not answer — the bus asks it (`probe`, the
 *     public `GET /health`) when the stream goes down and at every poll. The stream down and the API answering is
 *     `connecting` (the browser tries the stream again; the poll reads every 30 s): nothing is paused and nothing is held.
 *     Every reader of `offline` (the frame's "Updates paused", the portal's "No connection", the actions held offline)
 *     is then right as it is;
 *   - a stream that says nothing for `connectTimeoutMs` (10 s) starts the poll; if it never even connected (readyState 0:
 *     no answer at all, as through the quick tunnel) it is closed and a new stream is tried later
 *     (`reopenMs`, doubling up to 8×, so a dead channel costs one short try every few minutes and holds no connection of
 *     the server's for ever);
 *   - a stream the browser closed for good (an HTTP error answer, e.g. the web's 502 while the API restarts: EventSource
 *     never retries those) is opened again after `reopenMs`; its `ready` tells every listener to read again.
 *
 * A hint about what this page did itself says so (`own`): a page never tells a person that somebody else changed what they changed. While an answer of this page is
 * awaited the hints wait for it, in their order (lib/api/own-acts.ts); a call for help never waits.
 *
 * Where a browser has few lines (plain HTTP/1.1: six for all tabs together) at most four hold one, and always one of the office (places.ts); the others poll.
 */

import { forgetAsked } from '../../lib/api/asked-once'
import { isOwn, onceAnswered, ownSince } from '../../lib/api/own-acts'
import { openLine, staffKind } from './places'

/** What a listener receives: one hint. `companyId` and `siteId` are the record's, when it has them. */
export interface LiveChange {
  type: string
  fields: Record<string, unknown>
  companyId?: string | null
  siteId?: string | null
  /** This page did it itself, or may have done it. A page that warns of a change by somebody else asks this first. */
  own?: boolean
  /** When this page heard the answer of the act the hint is about (its own clock); none when that is not sure. A list counts it as news only when it was not read since (use-updates.ts). */
  ownSince?: number
}

export type LiveState = 'connecting' | 'live' | 'offline'

export interface LiveListener {
  onChange?: (change: LiveChange) => void
  /** Read everything again: the stream came back after a break, or the fallback poll while it is down. */
  onResync?: () => void
}

/** The parts of the browser's EventSource the bus uses (a test passes its own). */
export interface LiveSource {
  readonly readyState: number
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void
  removeEventListener(type: string, listener: (event: MessageEvent<string>) => void): void
  close(): void
}

export interface LiveBusOptions {
  /** Opens the stream; null: no stream in this environment (a server render, an old browser): the bus stays offline. */
  open: (() => LiveSource) | null
  /** The fallback poll while the stream is down (default 30 s). */
  pollMs?: number
  /**
   * How long the connection stays open after its last listener left (default 1 s): a page that replaces another, or
   * React's development double mount, takes it over instead of opening a new one. 0: closes at once.
   */
  graceMs?: number
  /** gh-b-2: how long a new stream may stay silent before the tab counts it as down (default 10 s). */
  connectTimeoutMs?: number
  /** gh-b-2: how long before a new stream is tried after one was closed for good or timed out (default 30 s, doubling to 8×). */
  reopenMs?: number
  /**
   * gh-b-2: whether the API answers at all (the tab's buses: `apiAnswers`). Asked when the stream goes down and at every poll
   * while it is down; `false` → `offline`, `true` → `connecting`. None: the state never says `offline` for a lost stream.
   */
  probe?: () => Promise<boolean>
  /** Timers (a test passes fake ones). */
  setInterval?: (run: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}

export interface LiveBus {
  subscribe(listener: LiveListener): () => void
  state(): LiveState
  /** Called whenever the state changes (React's useSyncExternalStore). */
  watch(onState: () => void): () => void
  /** How many connections this bus opened in all (the live check counts one per tab). */
  opened(): number
  /**
   * owr-b-40: a page's read failed while the page showed what it had read before (a background read: the fallback poll, a
   * reconnect, a live hint). The page stays as it is — the record, the person's typing — and the frame says quietly that it
   * could not refresh. Called from inside a page's state update: the watchers hear of it right after (a microtask). `failure`: one
   * token per failed read — React may run that update again (strict mode, a later render), and the same failure marks only once.
   */
  markStale(failure?: object): void
  /** Whether a read failed since the last read-again that answered (the frame's quiet "Couldn't refresh — Retry"). */
  stale(): boolean
  /** The quiet line's Retry: the mark goes, and every listener reads again now. */
  resync(): void
  /** The mark goes (the person went to another page). */
  clearStale(): void
}

/** A `change` message's data, or null when it is not one. */
export function parseLiveData(text: string): (LiveChange & { readonly act?: string }) | null {
  try {
    const value = JSON.parse(text) as unknown
    if (typeof value !== 'object' || value === null) return null
    const { type, fields, companyId, siteId, act } = value as { type?: unknown; fields?: unknown; companyId?: unknown; siteId?: unknown; act?: unknown }
    if (typeof type !== 'string') return null
    return {
      type,
      fields: typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>) : {},
      companyId: typeof companyId === 'string' ? companyId : null,
      siteId: typeof siteId === 'string' ? siteId : null,
      ...(typeof act === 'string' ? { act } : {}),
    }
  } catch {
    return null
  }
}

export const LIVE_POLL_MS = 30_000
/** gh-b-2: a new stream that says nothing (not even `ready`) this long counts as down. */
export const LIVE_CONNECT_TIMEOUT_MS = 10_000
/** gh-b-2: the first wait before a new stream after one was closed for good or timed out. */
export const LIVE_REOPEN_MS = 30_000
/** gh-b-2: how long the API may take to answer `probe` before it counts as not answering. */
export const LIVE_PROBE_TIMEOUT_MS = 10_000

/**
 * gh-b-2: whether the API answers at all: the public `GET /health` through this app's `/api`. The web says 502 when it
 * cannot reach the API (lib/api/proxy.ts); 503 and 504 are a gateway's. Any other answer (even 401 or 500) is the API's.
 */
export async function apiAnswers(url = '/api/health'): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LIVE_PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
    // gh-b-29 (S2's final sweep: /api/health "in flight" on nearly every page): read the small answer to its end — an unread body
    // keeps the browser's connection busy until it is collected, and on HTTP/1.1 a page has only 6 per site. Still under the timeout.
    await response.arrayBuffer().catch(() => undefined)
    return response.status !== 502 && response.status !== 503 && response.status !== 504
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * owr-b-40: after a read-again (the fallback poll, a reconnect) the "could not refresh" mark waits this long before it goes: a
 * read that fails again keeps it, with no blink every 30 s; reads that answer let it go.
 */
export const STALE_GRACE_MS = 5_000

export function createLiveBus(options: LiveBusOptions): LiveBus {
  const listeners = new Set<LiveListener>()
  const watchers = new Set<() => void>()
  const every = options.setInterval ?? ((run, ms) => globalThis.setInterval(run, ms))
  const stop = options.clearInterval ?? ((handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>))
  const pollMs = options.pollMs ?? LIVE_POLL_MS
  const graceMs = options.graceMs ?? 1000
  const connectTimeoutMs = options.connectTimeoutMs ?? LIVE_CONNECT_TIMEOUT_MS
  const reopenMs = options.reopenMs ?? LIVE_REOPEN_MS
  let connectTimer: ReturnType<typeof setTimeout> | null = null
  let reopenTimer: ReturnType<typeof setTimeout> | null = null
  let reopenTries = 0
  /** gh-b-2: a `probe` is under way; `session` grows when the last listener leaves, so a late answer changes nothing. */
  let checking = false
  let session = 0
  const startPoll = () => {
    if (poll === null && listeners.size > 0) poll = every(pollTick, pollMs)
  }
  /** gh-b-2: does the API answer? No → `offline`; yes → `connecting` (unless the stream came back meanwhile). */
  const check = () => {
    if (!options.probe || checking || listeners.size === 0) return
    checking = true
    const run = session
    void options
      .probe()
      .then(
        (answers) => answers,
        () => false,
      )
      .then((answers) => {
        if (run !== session) return
        checking = false
        if (current === 'live' || listeners.size === 0) return
        setState(answers ? 'connecting' : 'offline')
        if (answers && readsWhenItAnswers) readAgain()
      })
  }
  /** gh-b-2: the stream is not live: the poll keeps the screens fresh, and the API is asked whether it answers. */
  const down = () => {
    const wasLive = current === 'live'
    if (wasLive) setState('connecting')
    const first = poll === null
    startPoll()
    // the poll asks again every pollMs; a stream that errors every few seconds (the browser's own retries) asks no more often
    if (wasLive || first) check()
  }
  let source: LiveSource | null = null
  let closing: ReturnType<typeof setTimeout> | null = null
  let current: LiveState = options.open ? 'connecting' : 'offline'
  let readyOnce = false
  let poll: unknown = null
  let opened = 0
  let staleNow = false
  /** The poll's turn came: the pages read again as soon as the API answers. */
  let readsWhenItAnswers = false
  let staleClear: ReturnType<typeof setTimeout> | null = null
  const marked = new WeakSet<object>()

  const notify = () => {
    for (const watcher of [...watchers]) watcher()
  }
  const setStale = (next: boolean) => {
    if (staleClear !== null) {
      clearTimeout(staleClear)
      staleClear = null
    }
    if (next === staleNow) return
    staleNow = next
    // owr-b-40: the mark is set from inside a page's state update; the frame (a watcher) hears of it right after.
    queueMicrotask(notify)
  }
  const setState = (next: LiveState) => {
    if (next === current) return
    current = next
    // Down: one fallback poll for the tab; live again: the poll stops (the `ready` itself resyncs).
    if (next === 'live' && poll !== null) {
      stop(poll)
      poll = null
    } else if (next !== 'live') {
      startPoll()
    }
    notify()
  }
  const resyncAll = () => {
    forgetAsked() // what was asked before the break says nothing about now
    for (const listener of [...listeners]) listener.onResync?.()
  }
  // owr-b-40: an automatic read-again (the fallback poll, a reconnect) lets the mark go after STALE_GRACE_MS, unless a read fails again.
  const readAgain = () => {
    readsWhenItAnswers = false
    if (staleNow && staleClear === null) {
      staleClear = setTimeout(() => {
        staleClear = null
        setStale(false)
      }, STALE_GRACE_MS)
    }
    resyncAll()
  }
  // gh-b-2: the poll asks the API whether it answers, and then every page reads again. While it does not answer nobody is told to read: a page would only
  // lose what stands there, with what somebody types in it. (On a way so weak that this small question gets no answer in ten seconds, "updates paused"
  // stands there, and that is true.)
  const pollTick = () => {
    if (!options.probe) return readAgain()
    readsWhenItAnswers = true
    check()
  }
  const onReady = () => {
    clearConnectTimer()
    reopenTries = 0
    // Also a first `ready` that came late: the poll read meanwhile, and what happened since its last turn is not said again.
    const again = readyOnce || poll !== null
    readyOnce = true
    setState('live')
    if (again) readAgain()
  }
  const held: NonNullable<ReturnType<typeof parseLiveData>>[] = []
  const tell = ({ act, ...change }: (typeof held)[number]) => {
    forgetAsked() // the listeners' questions are about after this change
    const since = ownSince(act)
    const said = isOwn(act) ? { ...change, own: true, ...(since === null ? {} : { ownSince: since }) } : change
    for (const listener of [...listeners]) listener.onChange?.(said)
  }
  /** Each on its own, as when each came as an event of its own: a page that falls over takes nobody else's hint with it, and its fault is still seen. */
  const tellHeld = () => {
    for (const change of held.splice(0)) {
      try {
        tell(change)
      } catch (error) {
        setTimeout(() => {
          throw error
        }, 0)
      }
    }
  }
  const onChange = (event: MessageEvent<string>) => {
    const change = parseLiveData(event.data)
    if (!change) return
    if (change.type.startsWith('help_call.')) return tell(change)
    held.push(change)
    // The first of them waits for all: they are told in their order.
    if (held.length === 1) onceAnswered(tellHeld)
  }
  // The browser reconnects by itself (`retry: 5000`); until `ready` comes again the fallback poll keeps the screens fresh.
  const onError = () => {
    clearConnectTimer()
    // gh-b-2: down — `offline` only if the API does not answer (lost after it was live or never came up alike).
    down()
    // gh-b-2: closed for good (readyState 2: an HTTP error answer): the browser never retries it — a new one, later.
    if (source && source.readyState === 2) dropAndReopen()
  }
  const clearConnectTimer = () => {
    if (connectTimer !== null) clearTimeout(connectTimer)
    connectTimer = null
  }
  const detach = () => {
    if (!source) return
    source.removeEventListener('ready', onReady)
    source.removeEventListener('change', onChange)
    source.removeEventListener('error', onError)
    source.close()
    source = null
  }
  /** gh-b-2: let this stream go and try a new one after the back-off (the poll keeps the screens fresh meanwhile). */
  const dropAndReopen = () => {
    detach()
    if (reopenTimer !== null || listeners.size === 0) return
    const wait = reopenMs * 2 ** Math.min(reopenTries, 3)
    reopenTries += 1
    reopenTimer = setTimeout(() => {
      reopenTimer = null
      if (listeners.size === 0 || source) return
      connect()
      readyOnce = true // its `ready` comes after a break: every listener reads again
    }, wait)
  }

  const connect = () => {
    if (source || !options.open) return
    try {
      source = options.open()
    } catch {
      source = null
      down()
      return
    }
    opened += 1
    readyOnce = false
    // gh-b-2: a new try leaves the state as it was: `offline` stays until the API answers or the stream says `ready`.
    source.addEventListener('ready', onReady)
    source.addEventListener('change', onChange)
    source.addEventListener('error', onError)
    // gh-b-2: a stream that never speaks (a quick tunnel buffers it) is down: the poll, the API asked, a new try later.
    clearConnectTimer()
    if (connectTimeoutMs > 0) {
      connectTimer = setTimeout(() => {
        connectTimer = null
        if (current === 'live' || !source) return
        down()
        // only a stream that never even connected (no answer at all: a quick tunnel holds it) is let go; an open, quiet
        // one stays (its `ready` may still come, and a page may take it over)
        if (source.readyState === 0) dropAndReopen()
      }, connectTimeoutMs)
    }
  }
  const disconnect = () => {
    if (poll !== null) {
      stop(poll)
      poll = null
    }
    clearConnectTimer()
    if (reopenTimer !== null) clearTimeout(reopenTimer)
    reopenTimer = null
    reopenTries = 0
    checking = readsWhenItAnswers = false
    session += 1
    // gh-b-2: also when the stream was already let go (a new try was waiting): the tab starts afresh next time.
    if (!source && current === (options.open ? 'connecting' : 'offline') && !staleNow) return
    detach()
    readyOnce = false
    current = options.open ? 'connecting' : 'offline'
    // owr-b-40: no listener reads any more: the mark goes too.
    if (staleClear !== null) clearTimeout(staleClear)
    staleClear = null
    staleNow = false
    notify()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      if (closing) {
        clearTimeout(closing)
        closing = null
      }
      connect()
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        if (graceMs <= 0) return disconnect()
        if (closing) clearTimeout(closing)
        closing = setTimeout(() => {
          closing = null
          if (listeners.size === 0) disconnect()
        }, graceMs)
      }
    },
    state: () => current,
    watch(onState) {
      watchers.add(onState)
      return () => watchers.delete(onState)
    },
    opened: () => opened,
    markStale(failure) {
      if (failure) {
        if (marked.has(failure)) return
        marked.add(failure)
      }
      setStale(true)
    },
    stale: () => staleNow,
    resync() {
      setStale(false)
      resyncAll()
    },
    clearStale: () => setStale(false),
  }
}

/** The tab's one bus: the browser's EventSource on `/api/live` (none during a server render). */
let tabBus: LiveBus | null = null
export function liveBus(): LiveBus {
  if (!tabBus) {
    tabBus = createLiveBus({
      open: typeof window !== 'undefined' && typeof EventSource !== 'undefined' ? () => openLine(staffKind(window.location.pathname), '/api/live') : null,
      probe: () => apiAnswers(),
    })
    // Development builds only: the live check counts the tab's connections (never in a production build).
    if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') (window as unknown as { __nexusLiveBus?: LiveBus }).__nexusLiveBus = tabBus
  }
  return tabBus
}

/**
 * owr-b-40: a read that failed, as a state update. While the page shows what it read before (`shown`), the page stays as it is —
 * the record, the list, the person's typing — and the frame says quietly that it could not refresh (with Retry); with nothing
 * shown yet the update is `failed` (the page's error view, as before). Each call is ONE failure with its own token: React may run
 * the update again (strict mode, a later render after Retry), and that marks nothing new. A model's `failedAgain` uses it.
 */
export function keptOnFailure<R>(failed: R, shown: (current: R) => boolean): (current: R) => R {
  const failure = {}
  return (current) => {
    if (!shown(current)) return failed
    liveBus().markStale(failure)
    return current
  }
}
