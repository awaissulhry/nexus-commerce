import { FLOOR_IDLE_ISSUE, idleSlideEveryMs } from '@nexus/factory-domain/auth/floor/session'
import type { ApiClient, BytesOptions, HttpMethod, RequestOptions } from '../lib/api/client'
import { isApiError, issuePath } from '../lib/api/errors'

/**
 * Fix round 21 Dec (FR-8, R3 #10 and F4): the floor screen and the server agree on a site's idle sign-out.
 *
 * The screen counts touches (packages/ui `useIdleSignOut`), the server counts requests (apps/factory-api floor authenticator).
 * A person who reads a basket page and taps only on the screen sends no request, so the server's idle end did not move and
 * a 1-minute site's server could end the session before the screen warned. Now:
 *   - a touch sends one GET /floor/me when the screen has had no answer for half an idle step (factory-domain auth/floor/session.ts
 *     `idleStepMs`: min(60 s, idle / 4)); the server's idle end is the last move + idle + one step, so it falls after the
 *     screen's own sign-out. An ask that brings no answer (no network, an outage, or none within half of that half step) counts
 *     for nothing: the next touch asks again, and a touch made while an ask is out asks again when it ends, if it is still due;
 *   - "I am here" asks at once: the server's end moves, or the 401 says at once that it already ended;
 *   - with the network down nothing is sent: no request, no offline line, nothing in the queue (the queue's own sends and the
 *     browser's online state say that);
 *   - a screen that slept through its own sign-out (the page was frozen: the screen's timer would start a fresh 30-second
 *     warning on waking) signs out at once when it wakes or is touched, before any other listener of that event runs, so no
 *     catch-up read, "I am here", touch or the click that follows it renews the session first (`lapsed`, `listenForTouches`).
 *     A whole idle time counts as passed only when the monotonic clock agrees, or when the page was hidden since the last touch
 *     (a sleeping device may stop that clock): a wall clock set forward while someone works signs nobody out (FR-8b, R1);
 *   - the answer carries the site's idle minutes: when the office lowered them, the screen takes them (`minutes`); a raise
 *     counts from the next sign-in, so the screen never holds longer than the server (FR-8b, R3);
 *   - after an ask that brought no answer, the next one waits a short time (`RETRY_AFTER_MS`): a server that fails at once
 *     gets one ask every few seconds, not two per tap; a touch made in that wait asks once when it ends (FR-8b, R4);
 *   - a 401 that says the session ran out by idle time (`session/IDLE`) makes the sign-in screen say the idle words, not
 *     "shift end, or the office" (`watchSignedOut`, FloorApp `sessionEnded`).
 * The screen's own timer and its words stay as they are (packages/ui is not touched: a change there would redeploy Commerce).
 * While a floor page is open its own re-reads move the server's end too: the screen is the guard, the server a backstop
 * (factory-domain session.ts `idleStepMs`).
 */

/** The touches the screen's idle timer counts (packages/ui floor/IdleOverlay.tsx `ACTIVITY`): a tap, a key or a scan. */
export const TOUCHES = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/** FR-8 (review S2): the events of a page that wakes: shown again, back from the browser's page cache, focused, unfrozen. */
export const WAKES = ['visibilitychange', 'pageshow', 'focus', 'resume'] as const

/** FR-8b (review R1): the events of a page that goes to sleep: left, frozen (and a `visibilitychange` while hidden). */
export const SLEEPS = ['pagehide', 'freeze'] as const

/**
 * FR-8b (review R2): what a tap or a key sets off on the page after the touch itself. Never counted (the screen's timer does
 * not count them); on a lapsed session stopped and cancelled, so no button or form acts while the sign-out is on its way.
 */
export const FOLLOWS = ['click', 'submit'] as const

/**
 * FR-8b (review R4): after an ask that brought no answer, the next waits this long from that ask's send. Below the 1-minute
 * site's give-up time (3.75 s): an ask that timed out is followed at once, as before; one that failed at once is not.
 */
export const RETRY_AFTER_MS = 3_000

/** How often a touched screen asks the server at most: half the site's idle step (7.5 s for 1 minute, 30 s from 4 minutes). */
export const heartbeatEveryMs = (idleMinutes: number): number => idleSlideEveryMs(minutesOr10(idleMinutes))

const minutesOr10 = (idleMinutes: number): number => (Number.isFinite(idleMinutes) && idleMinutes > 0 ? idleMinutes : 10)

/** Why the server ended a floor session, as the sign-in screen says it: `idle` when its 401 says so, else `ended`. */
export function endedWhyOf(error: unknown): 'idle' | 'ended' {
  return isApiError(error) && error.kind === 'signed_out' && error.issues.some((issue) => issuePath(issue) === FLOOR_IDLE_ISSUE) ? 'idle' : 'ended'
}

/**
 * The calls that prove a PIN or a badge: their 401 is a wrong PIN or badge while the session goes on, never its end — unless
 * it says the session ran out by idle time (review N5).
 */
const PROVING = new Set(['/floor/sign-in', '/floor/first-pin', '/floor/switch', '/floor/pin', '/floor/step-up', '/floor/crew/join', '/floor/crew/switch'])

/**
 * The floor's API client, watched: every 401 that ends the session tells `seen` why, before the caller hears of it (the caller
 * then runs FloorApp's `sessionEnded`, which reads the last reason). Nothing else changes: same calls, same answers.
 */
export function watchSignedOut(api: ApiClient, seen: (why: 'idle' | 'ended') => void): ApiClient {
  const watch = <T>(path: string, call: Promise<T>): Promise<T> =>
    call.catch((error: unknown) => {
      if (isApiError(error) && error.kind === 'signed_out') {
        const why = endedWhyOf(error)
        if (why === 'idle' || !PROVING.has(path)) seen(why)
      }
      throw error
    })
  return {
    request<T>(method: HttpMethod, path: string, options?: RequestOptions<T>) {
      return watch(path, api.request(method, path, options))
    },
    get<T>(path: string, options?: RequestOptions<T>) {
      return watch(path, api.get(path, options))
    },
    post<T>(path: string, options?: RequestOptions<T>) {
      return watch(path, api.post(path, options))
    },
    bytes(path: string, options?: BytesOptions) {
      return watch(path, api.bytes(path, options))
    },
  }
}

/** What GET /floor/me said (floor/api.ts `pingSession`). `live` carries the site's idle minutes now (null: not in the answer). */
export type SessionPing = { readonly status: 'live'; readonly idleMinutes: number | null } | { readonly status: 'ended' } | { readonly status: 'unreachable' }

export interface HeartbeatOptions {
  /** GET /floor/me, given up after `timeoutMs` (floor/api.ts `pingSession`). */
  readonly ping: (timeoutMs: number) => Promise<SessionPing>
  /** The browser says the network is there (navigator.onLine). */
  readonly online: () => boolean
  /** The server ended the session (a 401): FloorApp's `sessionEnded`. */
  readonly ended: () => void
  /** The screen slept through its own sign-out: sign out now (FloorApp: the idle sign-out, once per session). */
  readonly lapsed: () => void
  /** The server's answer carries fewer idle minutes than this session's (the office lowered them): the screen takes them. */
  readonly minutes?: (idleMinutes: number) => void
  /** The wall clock (Date.now). */
  readonly now?: () => number
  /** FR-8b (R1): a clock nobody can set (performance.now); it may stop while the device sleeps. */
  readonly monotonic?: () => number
  /** FR-8b (R4): runs `run` once after `ms` (setTimeout); returns the undo. */
  readonly later?: (run: () => void, ms: number) => () => void
}

/** The heartbeat of one signed-in session (see the file's comment). Pure: the clock, the network and the call come in. */
export class SessionHeartbeat {
  /** Null: nobody signed in (no asks, no lapse). */
  private everyMs: number | null = null
  private idleMs = 0
  private idleMinutes = 0
  /** When the last ask that brought an answer (live or ended) was sent: the server moved its end at or after it. */
  private last = Number.NEGATIVE_INFINITY
  /** The last touch the screen counted (and "I am here"), on the wall clock and on the monotonic one (FR-8b, R1). */
  private touched = 0
  private touchedMono = 0
  /** FR-8b (R1): the page was hidden since the last counted touch (the screen went off; the device may have slept). */
  private slept = false
  private flight: Promise<void> | null = null
  /** A touch or "I am here" came while an ask was out: try again when it ends. */
  private pending = false
  /** FR-8b (R4): no ask from a touch before this (wall clock): the last ask brought no answer. */
  private retryAt = Number.NEGATIVE_INFINITY
  /** FR-8b (R4): the undo of the one ask waiting for `retryAt`, if any. */
  private retry: (() => void) | null = null
  private gone = false
  /** Bumped at each start, stop and lapse: an answer for a session that is over is dropped. */
  private generation = 0
  private readonly now: () => number
  private readonly monotonic: () => number
  private readonly later: (run: () => void, ms: number) => () => void

  constructor(private readonly options: HeartbeatOptions) {
    this.now = options.now ?? Date.now
    this.monotonic = options.monotonic ?? (() => performance.now())
    this.later =
      options.later ??
      ((run, ms) => {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      })
  }

  /**
   * A session is on (signed in, its idle minutes lowered, another crew member): the screen's count starts now; the first touch
   * asks at once.
   */
  start(idleMinutes: number): void {
    this.generation += 1
    this.idleMinutes = minutesOr10(idleMinutes)
    this.idleMs = this.idleMinutes * 60_000
    this.everyMs = heartbeatEveryMs(this.idleMinutes)
    this.last = Number.NEGATIVE_INFINITY
    this.counted()
    this.pending = false
    this.retryAt = Number.NEGATIVE_INFINITY
    this.cancelRetry()
    this.gone = false
  }

  /** Nobody is signed in: no more asks; an answer still on its way is dropped. */
  stop(): void {
    this.generation += 1
    this.everyMs = null
    this.pending = false
    this.cancelRetry()
  }

  /** FR-8b (R1): the page is hidden, left or frozen (the screen went off): from now the monotonic clock may stop. */
  hid(): void {
    if (this.everyMs !== null) this.slept = true
  }

  /**
   * Review S2: whether the session lapsed — the last touch the screen counted is a whole idle time ago (the page was frozen,
   * and the screen's own countdown never ran). The first time it says so it signs out (`lapsed`) and drops any answer on its
   * way; it asks the server nothing. It stays true until the next `start` or `stop`.
   */
  lapsed(): boolean {
    if (this.everyMs === null) return false
    if (this.gone) return true
    if (!this.idlePassed()) return false
    this.gone = true
    this.generation += 1
    this.pending = false
    this.cancelRetry()
    this.options.lapsed()
    return true
  }

  /** A touch, key or scan the screen counts: asks when the screen has had no answer for `everyMs`. */
  touch(): void {
    if (this.everyMs === null || this.lapsed()) return
    this.counted()
    this.due()
  }

  /** "I am here": asks now (the server's end moves, or the 401 says it already ended). */
  stay(): void {
    if (this.everyMs === null || this.lapsed()) return
    this.counted()
    this.ask()
  }

  private counted(): void {
    this.touched = this.now()
    this.touchedMono = this.monotonic()
    this.slept = false
  }

  /**
   * FR-8b (review R1): a whole idle time passed since the last counted touch — on the wall clock, and on the monotonic clock
   * too unless the page was hidden since (a sleeping device may stop the monotonic clock, never the wall clock). A wall clock
   * set forward while someone works (a time sync, a hand change) is no idle time; one set back only delays the lapse.
   */
  private idlePassed(): boolean {
    if (this.now() - this.touched < this.idleMs) return false
    return this.slept || this.monotonic() - this.touchedMono >= this.idleMs
  }

  /**
   * Asks when half a step passed since the last answered ask; a clock set back (a gap below 0) asks too (review N1). In the
   * short wait after an ask that brought no answer (R4), the ask goes when that wait ends instead: once, however many touches.
   */
  private due(): void {
    if (this.everyMs === null) return
    const now = this.now()
    const gap = now - this.last
    if (gap < this.everyMs && gap >= 0) return
    const wait = this.retryAt - now
    // A wait longer than RETRY_AFTER_MS: the clock was set back since that ask; ask now.
    if (wait > 0 && wait <= RETRY_AFTER_MS) return this.askAfter(wait)
    this.ask()
  }

  private askAfter(ms: number): void {
    if (this.retry !== null) return
    const generation = this.generation
    this.retry = this.later(() => {
      this.retry = null
      if (generation === this.generation) this.due()
    }, ms)
  }

  private cancelRetry(): void {
    this.retry?.()
    this.retry = null
  }

  private ask(): void {
    const every = this.everyMs
    if (every === null || !this.options.online()) return
    if (this.flight !== null) {
      this.pending = true
      return
    }
    this.cancelRetry()
    const sent = this.now()
    const generation = this.generation
    const running = this.idleMinutes
    this.flight = this.options
      // Given up after half of the half step: an answered ask then still moved the end past every touch made while it was out.
      .ping(every / 2)
      .catch((): SessionPing => ({ status: 'unreachable' }))
      .then((answer) => {
        if (generation !== this.generation) return
        if (answer.status === 'unreachable') {
          this.retryAt = sent + RETRY_AFTER_MS // R4
          return
        }
        this.last = sent
        this.retryAt = Number.NEGATIVE_INFINITY
        if (answer.status === 'ended') return this.options.ended()
        // R3: during a session only fewer minutes are taken. A raise counts from the next sign-in: the screen never holds
        // longer than the server, whose end still has the old minutes until its next move.
        if (answer.idleMinutes !== null && answer.idleMinutes < running) this.options.minutes?.(answer.idleMinutes)
      })
      .catch(() => undefined)
      .finally(() => {
        this.flight = null
        // A touch made while it was out (start, stop and a lapse clear it: it is always this session's).
        if (!this.pending) return
        this.pending = false
        this.due()
      })
  }

  /** For the tests: the ask on its way (and the one it started when it ended), if any. */
  async settled(): Promise<void> {
    while (this.flight !== null) await this.flight
  }
}

/**
 * FloorApp: the heartbeat hears the window's touches and wakes, in the capture phase, so it runs before the page's own
 * listeners of the same event (theirs are on the document, or later on the window). A lapsed session (S2): the event goes
 * no further — no catch-up read, no queue send, no page handler — and the screen signs out; the click or submit that follows
 * a tap is stopped and cancelled too (R2), so no button or form acts while the sign-out is on its way. Otherwise a touch
 * counts (not while the warning shows: only "I am here" counts then, as for the screen's own timer). A page that is hidden
 * (`hidden`: the page is hidden now), left or frozen is noted for the lapse (R1). Returns the undo.
 */
export function listenForTouches(
  heartbeat: SessionHeartbeat,
  on: { readonly target: EventTarget; readonly warning: () => boolean; readonly hidden?: () => boolean },
): () => void {
  const hidden = () => on.hidden?.() === true
  const touched = (event: Event) => {
    if (heartbeat.lapsed()) return event.stopImmediatePropagation()
    if (!on.warning()) heartbeat.touch()
  }
  const followed = (event: Event) => {
    if (!heartbeat.lapsed()) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const woke = (event: Event) => {
    if (hidden()) return heartbeat.hid()
    if (heartbeat.lapsed()) event.stopImmediatePropagation()
  }
  const slept = () => heartbeat.hid()
  if (hidden()) heartbeat.hid()
  for (const type of TOUCHES) on.target.addEventListener(type, touched, { capture: true, passive: true })
  for (const type of FOLLOWS) on.target.addEventListener(type, followed, { capture: true })
  for (const type of WAKES) on.target.addEventListener(type, woke, { capture: true })
  for (const type of SLEEPS) on.target.addEventListener(type, slept, { capture: true })
  return () => {
    for (const type of TOUCHES) on.target.removeEventListener(type, touched, { capture: true })
    for (const type of FOLLOWS) on.target.removeEventListener(type, followed, { capture: true })
    for (const type of WAKES) on.target.removeEventListener(type, woke, { capture: true })
    for (const type of SLEEPS) on.target.removeEventListener(type, slept, { capture: true })
  }
}
