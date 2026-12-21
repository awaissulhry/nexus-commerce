import { FLOOR_IDLE_ISSUE, idleSlideEveryMs } from '@nexus/factory-domain/auth/floor/session'
import type { ApiClient, BytesOptions, HttpMethod, RequestOptions } from '../lib/api/client'
import { isApiError, issuePath } from '../lib/api/errors'

/**
 * Fix round 21 Dec (FR-8, R3 #10 and F4): the floor screen and the server agree on a site's idle sign-out.
 *
 * The screen counts touches (packages/ui `useIdleSignOut`), the server counts requests (apps/factory-api floor authenticator).
 * A person who reads a basket page and taps only on the screen sends no request, so the server's idle end did not move and
 * a 1-minute site's server could end the session before the screen warned. Now:
 *   - a touch sends one GET /floor/me when the screen has not asked for half an idle step (factory-domain auth/floor/session.ts
 *     `idleStepMs`: min(60 s, idle / 4)); the server's idle end is the last move + idle + one step, so it always falls after the
 *     screen's own sign-out;
 *   - "I am here" asks at once: the server's end moves, or the 401 says at once that it already ended;
 *   - with the network down nothing is sent: no request, no offline line, nothing in the queue (the queue's own sends and the
 *     browser's online state say that); a failed ask is dropped;
 *   - a 401 that says the session ran out by idle time (`session/IDLE`) makes the sign-in screen say the idle words, not
 *     "shift end, or the office" (`watchSignedOut`, FloorApp `sessionEnded`).
 * The screen's own timer and its words stay as they are (packages/ui is not touched: a change there would redeploy Commerce).
 */

/** The touches the screen's idle timer counts (packages/ui floor/IdleOverlay.tsx `ACTIVITY`): a tap, a key or a scan. */
export const TOUCHES = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/** How often a touched screen asks the server at most: half the site's idle step (7.5 s for 1 minute, 30 s from 4 minutes). */
export const heartbeatEveryMs = (idleMinutes: number): number => idleSlideEveryMs(Number.isFinite(idleMinutes) && idleMinutes > 0 ? idleMinutes : 10)

/** Why the server ended a floor session, as the sign-in screen says it: `idle` when its 401 says so, else `ended`. */
export function endedWhyOf(error: unknown): 'idle' | 'ended' {
  return isApiError(error) && error.kind === 'signed_out' && error.issues.some((issue) => issuePath(issue) === FLOOR_IDLE_ISSUE) ? 'idle' : 'ended'
}

/**
 * The floor's API client, watched: every 401 it gets tells `seen` why the session ended, before the caller hears of it (the
 * caller then runs FloorApp's `sessionEnded`, which reads the last reason). Nothing else changes: same calls, same answers.
 */
export function watchSignedOut(api: ApiClient, seen: (why: 'idle' | 'ended') => void): ApiClient {
  const watch = <T>(call: Promise<T>): Promise<T> =>
    call.catch((error: unknown) => {
      if (isApiError(error) && error.kind === 'signed_out') seen(endedWhyOf(error))
      throw error
    })
  return {
    request<T>(method: HttpMethod, path: string, options?: RequestOptions<T>) {
      return watch(api.request(method, path, options))
    },
    get<T>(path: string, options?: RequestOptions<T>) {
      return watch(api.get(path, options))
    },
    post<T>(path: string, options?: RequestOptions<T>) {
      return watch(api.post(path, options))
    },
    bytes(path: string, options?: BytesOptions) {
      return watch(api.bytes(path, options))
    },
  }
}

export interface HeartbeatOptions {
  /** GET /floor/me (floor/api.ts `pingSession`). */
  readonly ping: () => Promise<'live' | 'ended' | 'unreachable'>
  /** The browser says the network is there (navigator.onLine). */
  readonly online: () => boolean
  /** The server ended the session (a 401): FloorApp's `sessionEnded`. */
  readonly ended: () => void
  readonly now?: () => number
}

/** The heartbeat of one signed-in session (see the file's comment). Pure: the clock, the network and the call come in. */
export class SessionHeartbeat {
  /** Null: nobody signed in (no asks). */
  private everyMs: number | null = null
  private last = Number.NEGATIVE_INFINITY
  private flight: Promise<void> | null = null
  /** Bumped at each start and stop: an answer for a session that is over is dropped. */
  private generation = 0
  private readonly now: () => number

  constructor(private readonly options: HeartbeatOptions) {
    this.now = options.now ?? Date.now
  }

  /** A session is on (signed in, or its idle minutes changed): the first touch asks at once. */
  start(everyMs: number): void {
    this.generation += 1
    this.everyMs = everyMs
    this.last = Number.NEGATIVE_INFINITY
  }

  /** Nobody is signed in: no more asks; an answer still on its way is dropped. */
  stop(): void {
    this.generation += 1
    this.everyMs = null
  }

  /** A touch, key or scan: asks when the screen has not asked for `everyMs` (at most once per `everyMs`). */
  touch(): void {
    if (this.everyMs === null || this.now() - this.last < this.everyMs) return
    this.ask()
  }

  /** "I am here": asks now (the server's end moves, or the 401 says it already ended). */
  stay(): void {
    if (this.everyMs === null) return
    this.ask()
  }

  private ask(): void {
    if (this.flight !== null || !this.options.online()) return
    this.last = this.now()
    const generation = this.generation
    this.flight = this.options
      .ping()
      .then((answer) => {
        if (answer === 'ended' && generation === this.generation) this.options.ended()
      })
      .catch(() => undefined)
      .finally(() => {
        this.flight = null
      })
  }

  /** For the tests: the ask on its way, if any. */
  settled(): Promise<void> {
    return this.flight ?? Promise.resolve()
  }
}
