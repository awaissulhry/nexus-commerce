import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_IDLE_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import { createApiClient } from '../lib/api/client'
import { pingSession } from './api'
import { FloorQueue } from './queue/queue'
import { memoryStorage } from './queue/storage'
import { FOLLOWS, heartbeatEveryMs, listenForTouches, RETRY_AFTER_MS, SessionHeartbeat, SLEEPS, TOUCHES, WAKES, type SessionPing } from './session-heartbeat'

/**
 * Fix round 21 Dec (FR-8, research R3 #10; plan P2 § 2 (5); review S1, S2, N1, N3): the floor screen's touches reach the server's
 * idle end. A touched screen asks GET /floor/me when it has had no answer for half an idle step (min(60 s, idle / 4) / 2: 7.5 s on a
 * 1-minute site); "I am here" asks at once; a 401 ends the session on the screen. An ask that brings no answer counts for nothing,
 * and one still out never swallows a touch. A screen that slept through its own sign-out signs out as it wakes, before any other
 * listener runs and without a request. With the network down nothing is sent: no request, no offline line (the frame reads the
 * browser's online state and the QUEUE's last send), nothing in the queue. Made-up data; no browser, a made-up clock.
 */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A made-up API: each call answered by `answer` (a Response, or a thrown error = no network), every call kept. */
function office(answer: () => Response) {
  const calls: { url: string; method: string }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET' })
    return answer()
  })
  return { api: createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' }), calls }
}
const ME = { worker: { id: 'w1' }, session: { idleMinutes: 1 } }
const noNetwork = (): Response => {
  throw new TypeError('Failed to fetch')
}
/** Lets the answers already given run their course (promise callbacks), on a real macrotask. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * A made-up clock: `at` is the time that really passed (the monotonic clock, performance.now); the wall clock (Date.now) is
 * `at + skew` — FR-8b (R1): a skew is the tablet's clock set forward or back. `later` keeps the heartbeat's one-shot waits (R4):
 * `fire()` runs those that were not undone.
 */
function madeUpClock(online = true) {
  const clock = { at: 0, skew: 0, online }
  const waits: { ms: number; run: () => void; undone: boolean }[] = []
  const later = (run: () => void, ms: number) => {
    const wait = { ms, run, undone: false }
    waits.push(wait)
    return () => {
      wait.undone = true
    }
  }
  const fire = async () => {
    for (const wait of waits.splice(0)) if (!wait.undone) wait.run()
    await flush()
  }
  const armed = () => waits.filter((wait) => !wait.undone)
  return { clock, later, fire, armed, times: { now: () => clock.at + clock.skew, monotonic: () => clock.at, later } }
}

/** A heartbeat on a made-up clock and network, asking through the real pingSession. */
function beat(answer: () => Response, online = true) {
  const world = office(answer)
  const { clock, fire, armed, times } = madeUpClock(online)
  const ended = vi.fn()
  const lapsed = vi.fn()
  const heartbeat = new SessionHeartbeat({ ping: (timeoutMs) => pingSession(world.api, timeoutMs), online: () => clock.online, ended, lapsed, ...times })
  return { ...world, clock, fire, armed, ended, lapsed, heartbeat }
}

/** A heartbeat whose asks stay out until the test answers them (`answer(i, …)`): an ask still on its way. */
function held() {
  const { clock, fire, armed, times } = madeUpClock()
  const asks: { timeoutMs: number; answer: (ping: SessionPing) => void }[] = []
  const ping = vi.fn((timeoutMs: number) => new Promise<SessionPing>((resolve) => asks.push({ timeoutMs, answer: resolve })))
  const ended = vi.fn()
  const lapsed = vi.fn()
  const minutes = vi.fn()
  const heartbeat = new SessionHeartbeat({ ping, online: () => true, ended, lapsed, minutes, ...times })
  const answer = async (index: number, value: SessionPing) => {
    asks[index]!.answer(value)
    await flush()
  }
  return { clock, fire, armed, asks, ping, ended, lapsed, minutes, heartbeat, answer }
}
const LIVE: SessionPing = { status: 'live', idleMinutes: 1 }
const NONE: SessionPing = { status: 'unreachable' }

describe('FR-8 — the idle heartbeat', () => {
  it('asks at most every half idle step: 7.5 s on a 1-minute site, 30 s from 4 minutes up', () => {
    expect([1, 2, 4, 10, 120].map(heartbeatEveryMs)).toEqual([7_500, 15_000, 30_000, 30_000, 30_000])
    expect(heartbeatEveryMs(Number.NaN)).toBe(30_000)
    // The screen's own touches (packages/ui useIdleSignOut): a tap, a key, a wheel, a touch; and a page that wakes.
    expect([...TOUCHES]).toEqual(['pointerdown', 'keydown', 'wheel', 'touchstart'])
    expect([...WAKES]).toEqual(['visibilitychange', 'pageshow', 'focus', 'resume'])
  })

  it('a touched screen sends one GET /floor/me per half step; the first touch after a sign-in asks at once', async () => {
    const { heartbeat, calls, clock, ended } = beat(() => json(200, ME))
    heartbeat.touch() // nobody signed in yet: nothing
    expect(calls).toEqual([])
    heartbeat.start(1)
    heartbeat.touch()
    await heartbeat.settled()
    expect(calls).toEqual([{ url: '/api/floor/me', method: 'GET' }])
    for (const at of [1_000, 4_000, 7_499]) {
      clock.at = at
      heartbeat.touch()
      await heartbeat.settled()
    }
    expect(calls).toHaveLength(1)
    clock.at = 7_500
    heartbeat.touch()
    await heartbeat.settled()
    expect(calls).toHaveLength(2)
    expect(ended).not.toHaveBeenCalled()
  })

  it('"I am here" asks at once, also inside the half step; a 401 ends the session on the screen', async () => {
    let status = 200
    const { heartbeat, calls, clock, ended } = beat(() => (status === 200 ? json(200, ME) : json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r1', issues: [{ path: FLOOR_IDLE_ISSUE, message: 'x' }] } })))
    heartbeat.start(1)
    heartbeat.touch()
    await heartbeat.settled()
    clock.at = 1_000
    heartbeat.stay()
    await heartbeat.settled()
    expect(calls).toHaveLength(2)
    expect(ended).not.toHaveBeenCalled()
    status = 401
    clock.at = 2_000
    heartbeat.stay()
    await heartbeat.settled()
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('an answer for a session that is over is dropped (a sign-out while the ask was on its way)', async () => {
    const { heartbeat, ended } = beat(() => json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r1' } }))
    heartbeat.start(10)
    heartbeat.touch()
    heartbeat.stop()
    await heartbeat.settled()
    expect(ended).not.toHaveBeenCalled()
    heartbeat.stay()
    heartbeat.touch()
    await heartbeat.settled()
    expect(ended).not.toHaveBeenCalled()
  })

  it('with the network down it sends nothing, raises no offline line and puts nothing in the queue', async () => {
    const offline = beat(() => json(200, ME), false)
    const queue = new FloorQueue(memoryStorage(), offline.api, { now: () => new Date('2026-12-21T09:00:00.000Z') })
    await queue.start()
    const before = queue.getSnapshot()
    offline.heartbeat.start(1)
    for (const at of [0, 8_000, 16_000, 24_000]) {
      offline.clock.at = at
      offline.heartbeat.touch()
      offline.heartbeat.stay()
      await offline.heartbeat.settled()
    }
    expect(offline.calls).toEqual([])
    expect(offline.ended).not.toHaveBeenCalled()
    // The queue is as it was: no item, no problem (the frame's "office out of reach" line reads `problem`), nothing sent.
    expect(queue.getSnapshot()).toBe(before)
    expect(queue.getSnapshot()).toMatchObject({ items: [], problem: null, sending: false })

    // The browser says online but the network fails: one ask, dropped quietly — the session is not ended, the queue untouched.
    const failing = beat(noNetwork)
    const second = new FloorQueue(memoryStorage(), failing.api, { now: () => new Date('2026-12-21T09:00:00.000Z') })
    await second.start()
    const ready = second.getSnapshot()
    failing.heartbeat.start(1)
    failing.heartbeat.touch()
    await failing.heartbeat.settled()
    expect(failing.calls).toHaveLength(1)
    expect(failing.ended).not.toHaveBeenCalled()
    expect(second.getSnapshot()).toBe(ready)
    expect(await pingSession(failing.api, 1_000)).toEqual({ status: 'unreachable' })
  })

  it('reads GET /floor/me: live with the site\'s idle minutes, ended (401), and unreachable for anything else; it never throws', async () => {
    expect(await pingSession(office(() => json(200, ME)).api, 1_000)).toEqual({ status: 'live', idleMinutes: 1 })
    expect(await pingSession(office(() => json(200, { worker: { id: 'w1' } })).api, 1_000)).toEqual({ status: 'live', idleMinutes: null })
    expect(await pingSession(office(() => json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r1' } })).api, 1_000)).toEqual({ status: 'ended' })
    expect(await pingSession(office(() => json(503, { error: { code: 'not_ready', message: 'x', requestId: 'r1' } })).api, 1_000)).toEqual({ status: 'unreachable' })
    expect(await pingSession(office(() => json(403, { error: { code: 'forbidden', message: 'x', requestId: 'r1' } })).api, 1_000)).toEqual({ status: 'unreachable' })
    expect(await pingSession(office(noNetwork).api, 1_000)).toEqual({ status: 'unreachable' })
  })
})

describe('FR-8 review S1 — an ask still out, or one that failed, never holds the server\'s end back', () => {
  it('gives an ask up after half of the half step (3.75 s on a 1-minute site, 15 s from 4 minutes up): unreachable', async () => {
    const one = held()
    one.heartbeat.start(1)
    one.heartbeat.touch()
    expect(one.ping).toHaveBeenCalledWith(3_750)
    const ten = held()
    ten.heartbeat.start(10)
    ten.heartbeat.touch()
    expect(ten.ping).toHaveBeenCalledWith(15_000)

    // pingSession gives the call a signal that ends it: a server that never answers is "unreachable" (a made-up 20 ms here).
    const hanging = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))))
    const api = createApiClient({ baseUrl: '/api', fetch: hanging as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    expect(await pingSession(api, 20)).toEqual({ status: 'unreachable' })
    expect(hanging.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal)
  })

  it('a touch made while an ask is out asks again as soon as that ask fails', async () => {
    const { heartbeat, clock, ping, answer } = held()
    heartbeat.start(1)
    heartbeat.touch() // 0 s: the first ask, out
    clock.at = 2_000
    heartbeat.touch() // while it is out: remembered, not dropped
    expect(ping).toHaveBeenCalledTimes(1)
    clock.at = 3_750
    await answer(0, NONE) // the first ask failed (no answer in time)
    expect(ping).toHaveBeenCalledTimes(2) // asked again at once
    await answer(1, LIVE)
    clock.at = 4_000
    heartbeat.touch() // the second ask answered 250 ms ago: nothing more
    expect(ping).toHaveBeenCalledTimes(2)
  })

  it('"I am here" pressed while an ask is out is not lost: asked again when that ask fails (after the short wait, FR-8b R4)', async () => {
    const { heartbeat, clock, ping, answer, ended, fire } = held()
    heartbeat.start(1)
    heartbeat.touch()
    clock.at = 1_000
    heartbeat.stay()
    expect(ping).toHaveBeenCalledTimes(1)
    await answer(0, NONE) // failed 1 s after it was sent: the next ask waits until 3 s after that send
    expect(ping).toHaveBeenCalledTimes(1)
    clock.at = RETRY_AFTER_MS
    await fire()
    expect(ping).toHaveBeenCalledTimes(2)
    await answer(1, { status: 'ended' })
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('an ask that answered covers the touches made while it was out (sent before them, less than half a step before)', async () => {
    const { heartbeat, clock, ping, answer } = held()
    heartbeat.start(1)
    heartbeat.touch()
    clock.at = 1_000
    heartbeat.touch()
    heartbeat.stay()
    await answer(0, LIVE)
    expect(ping).toHaveBeenCalledTimes(1)
    clock.at = 7_499
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(1)
    clock.at = 7_500
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(2)
  })

  it('a failed ask does not block the next touch for half a step: the next touch asks once the short wait is over (FR-8b R4)', async () => {
    const { heartbeat, clock, ping, answer, fire } = held()
    heartbeat.start(1)
    heartbeat.touch()
    await answer(0, NONE)
    clock.at = 100
    heartbeat.touch() // inside the 3 s wait: kept, asked when it ends — not half a step later
    expect(ping).toHaveBeenCalledTimes(1)
    clock.at = RETRY_AFTER_MS
    await fire()
    expect(ping).toHaveBeenCalledTimes(2)
    await answer(1, LIVE)
    clock.at = 3_200
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(2)
    // A touch after the wait (none armed): asks at once, as before.
    const late = held()
    late.heartbeat.start(1)
    late.heartbeat.touch()
    await late.answer(0, NONE)
    late.clock.at = RETRY_AFTER_MS
    late.heartbeat.touch()
    expect(late.ping).toHaveBeenCalledTimes(2)
  })

  it('a clock set back (the tablet set its time) asks, never waits out the jump (review N1)', async () => {
    const { heartbeat, clock, ping, answer } = held()
    clock.at = 100_000
    heartbeat.start(1)
    heartbeat.touch()
    await answer(0, LIVE)
    clock.at = 40_000
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(2)
  })

  it('takes the site\'s idle minutes from the answer when the office changed them (review N3)', async () => {
    const { heartbeat, minutes, answer } = held()
    heartbeat.start(10)
    heartbeat.touch()
    await answer(0, LIVE) // the office lowered 10 → 1
    expect(minutes).toHaveBeenCalledWith(1)
    heartbeat.start(1) // FloorApp restarts the screen with them
    heartbeat.touch()
    await answer(1, LIVE)
    expect(minutes).toHaveBeenCalledTimes(1)
  })
})

describe('FR-8 review S2 — a screen that slept through its own sign-out signs out as it wakes, before any request', () => {
  /** The window as FloorApp wires it: the heartbeat's listeners first, then a page's own (a catch-up read, a button). */
  function wired() {
    const world = beat(() => json(200, ME))
    const target = new EventTarget()
    const warning = { now: false }
    const undo = listenForTouches(world.heartbeat, { target, warning: () => warning.now })
    const page = vi.fn(() => void world.api.get('/floor/mywork').catch(() => undefined))
    for (const type of [...WAKES, ...TOUCHES]) target.addEventListener(type, page)
    return { ...world, target, warning, undo, page }
  }

  it('wakes a whole idle time after the last touch: signed out at once, the event goes no further, nothing is sent', async () => {
    const { heartbeat, clock, target, calls, lapsed, page } = wired()
    heartbeat.start(1)
    target.dispatchEvent(new Event('pointerdown')) // 0 s: the last touch (it asks once; the page's own handler reads too)
    await heartbeat.settled()
    await flush()
    expect(calls.filter((call) => call.url === '/api/floor/me')).toHaveLength(1)
    const before = calls.length
    page.mockClear()
    clock.at = 60_000 // the page was frozen through the warning: it wakes a minute later
    for (const type of WAKES) target.dispatchEvent(new Event(type))
    expect(lapsed).toHaveBeenCalledTimes(1) // signed out once, whatever wakes it
    expect(page).not.toHaveBeenCalled() // no catch-up read, no queue send
    // A touch and "I am here" before the sign-in screen is up: they go no further and ask nothing either.
    target.dispatchEvent(new Event('pointerdown'))
    heartbeat.stay()
    await heartbeat.settled()
    await flush()
    expect(page).not.toHaveBeenCalled()
    expect(calls).toHaveLength(before) // not one request after the wake
    expect(lapsed).toHaveBeenCalledTimes(1)
  })

  it('a touch is the first sign of waking: the same — signed out, the touch goes no further, nothing is sent', async () => {
    const { heartbeat, clock, target, calls, lapsed, page } = wired()
    heartbeat.start(1)
    clock.at = 75_000
    target.dispatchEvent(new Event('touchstart'))
    await flush()
    expect(lapsed).toHaveBeenCalledTimes(1)
    expect(page).not.toHaveBeenCalled()
    expect(calls).toEqual([])
  })

  it('wakes inside the idle time: nothing happens, the page hears it (and the touch counts)', async () => {
    const { heartbeat, clock, target, calls, lapsed, page } = wired()
    heartbeat.start(1)
    clock.at = 59_999
    target.dispatchEvent(new Event('visibilitychange'))
    expect(page).toHaveBeenCalledTimes(1)
    target.dispatchEvent(new Event('pointerdown'))
    await heartbeat.settled()
    await flush()
    expect(lapsed).not.toHaveBeenCalled()
    expect(calls.filter((call) => call.url === '/api/floor/me')).toHaveLength(1)
  })

  it('touches while the warning shows do not push the lapse back (only "I am here" does)', () => {
    const { heartbeat, clock, target, warning, lapsed } = wired()
    heartbeat.start(1)
    clock.at = 30_000
    warning.now = true
    for (const at of [31_000, 45_000, 59_000]) {
      clock.at = at
      target.dispatchEvent(new Event('pointerdown'))
    }
    expect(lapsed).not.toHaveBeenCalled()
    clock.at = 60_000
    target.dispatchEvent(new Event('pointerdown'))
    expect(lapsed).toHaveBeenCalledTimes(1)
  })

  it('an answer still on its way when the session lapses is dropped: no second end', async () => {
    const { heartbeat, clock, ended, lapsed, answer } = held()
    heartbeat.start(1)
    heartbeat.touch()
    clock.at = 60_000
    expect(heartbeat.lapsed()).toBe(true)
    await answer(0, { status: 'ended' })
    expect(lapsed).toHaveBeenCalledTimes(1)
    expect(ended).not.toHaveBeenCalled()
    heartbeat.stop() // signed out: the screen is back to sign-in, nothing lapses any more
    expect(heartbeat.lapsed()).toBe(false)
  })

  it('stops listening when the session ends', () => {
    const { heartbeat, clock, target, undo, lapsed } = wired()
    heartbeat.start(1)
    undo()
    clock.at = 120_000
    target.dispatchEvent(new Event('visibilitychange'))
    expect(lapsed).not.toHaveBeenCalled()
  })
})

/**
 * FR-8b (review of #3362, R1–R4): a wall clock set forward while someone works signs nobody out (R1); on a lapsed session the
 * click and submit after a stopped tap never reach the page (R2); minutes the office raised wait for the next sign-in (R3); while
 * the server fails at once a tap sends one ask, not two, and taps in the next 3 s wait for one more (R4). Made-up clock and data.
 */
describe('FR-8b — the last four points of the review (R1–R4)', () => {
  /** The window as FloorApp wires it, the page's own listeners after the heartbeat's (a catch-up read, a button, a form). */
  function wired(answer: () => Response = () => json(200, ME)) {
    const world = beat(answer)
    const target = new EventTarget()
    const state = { warning: false, hidden: false }
    const undo = listenForTouches(world.heartbeat, { target, warning: () => state.warning, hidden: () => state.hidden })
    const page = vi.fn()
    for (const type of [...WAKES, ...TOUCHES, ...FOLLOWS]) target.addEventListener(type, page)
    const meCalls = () => world.calls.filter((call) => call.url === '/api/floor/me').length
    return { ...world, target, state, undo, page, meCalls }
  }
  /** One tap as a tablet's browser sends it: pointerdown, touchstart, then the click. Returns the three events. */
  const tap = (target: EventTarget): Event[] => {
    const events = [new Event('pointerdown'), new Event('touchstart'), new Event('click', { cancelable: true })]
    for (const event of events) target.dispatchEvent(event)
    return events
  }

  it('R1: the tablet\'s clock jumps forward (a time sync) while someone works: the next tap counts, nobody is signed out', async () => {
    const { heartbeat, clock, target, lapsed, page, meCalls } = wired()
    heartbeat.start(1)
    clock.at = 10_000
    tap(target)
    await heartbeat.settled()
    clock.at = 20_000 // 10 s really passed …
    clock.skew = 5 * 60_000 // … but the wall clock now says 5 minutes more
    const [, , click] = tap(target)
    await heartbeat.settled()
    await flush()
    expect(lapsed).not.toHaveBeenCalled()
    expect(page).toHaveBeenCalledTimes(6) // both taps reached the page: pointerdown, touchstart and click, twice
    expect(click!.defaultPrevented).toBe(false)
    expect(meCalls()).toBe(2)
    // The tap counted from the new time: a whole idle time after it on both clocks, the session lapses as before.
    clock.at = 79_999
    expect(heartbeat.lapsed()).toBe(false)
    clock.at = 80_000
    expect(heartbeat.lapsed()).toBe(true)
    expect(lapsed).toHaveBeenCalledTimes(1)
  })

  it('R1: the screen went off and the device slept (its monotonic clock stood still): signed out as it wakes, by the wall clock', async () => {
    const { heartbeat, clock, target, state, lapsed, page, meCalls } = wired()
    heartbeat.start(1)
    tap(target)
    await heartbeat.settled()
    clock.at = 5_000
    state.hidden = true
    target.dispatchEvent(new Event('visibilitychange')) // the screen goes off
    clock.skew = 90_000 // 90 s asleep: the wall clock moved on, performance.now did not (clock.at stays)
    state.hidden = false
    page.mockClear()
    target.dispatchEvent(new Event('visibilitychange')) // the screen comes on
    expect(lapsed).toHaveBeenCalledTimes(1)
    expect(page).not.toHaveBeenCalled() // no catch-up read
    await flush()
    expect(meCalls()).toBe(1) // nothing asked after the wake
  })

  it('R1: a page left or frozen counts as asleep too; a touch after the page is shown again clears it', async () => {
    for (const sleep of SLEEPS) {
      const { heartbeat, clock, target, lapsed } = wired()
      heartbeat.start(1)
      tap(target)
      target.dispatchEvent(new Event(sleep))
      clock.skew = 61_000
      target.dispatchEvent(new Event('pageshow'))
      expect(lapsed, sleep).toHaveBeenCalledTimes(1)
    }
    const { heartbeat, clock, target, state, lapsed } = wired()
    heartbeat.start(1)
    state.hidden = true
    target.dispatchEvent(new Event('visibilitychange'))
    state.hidden = false
    target.dispatchEvent(new Event('visibilitychange'))
    clock.at = 10_000
    tap(target) // hidden a moment, then touched: this touch counts from here, on both clocks
    clock.at = 20_000
    clock.skew = 2 * 60_000
    tap(target)
    expect(lapsed).not.toHaveBeenCalled()
    await heartbeat.settled()
  })

  it('R2: on a lapsed session the click and a form\'s submit after the stopped tap never reach the page, and are cancelled', async () => {
    const { heartbeat, clock, target, lapsed, page, calls } = wired()
    heartbeat.start(1)
    clock.at = 75_000 // the tap is the first sign of waking: no wake event before it
    const [, , click] = tap(target)
    const submit = new Event('submit', { cancelable: true })
    target.dispatchEvent(submit)
    await flush()
    expect(lapsed).toHaveBeenCalledTimes(1)
    expect(page).not.toHaveBeenCalled() // no onClick, no onSubmit while the sign-out is on its way
    expect(click!.defaultPrevented).toBe(true) // a link or a form's button does not act either
    expect(submit.defaultPrevented).toBe(true)
    expect(calls).toEqual([])
  })

  it('R2: on a live session a click and a submit pass untouched, and they are not counted as touches', () => {
    const { heartbeat, clock, target, page, meCalls, lapsed } = wired()
    heartbeat.start(1)
    clock.at = 30_000
    const click = new Event('click', { cancelable: true })
    target.dispatchEvent(click)
    target.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(page).toHaveBeenCalledTimes(2)
    expect(click.defaultPrevented).toBe(false)
    expect(meCalls()).toBe(0) // the tap's pointerdown is the touch, not its click
    clock.at = 60_000 // only clicks since the start: a whole idle time later the session lapses
    target.dispatchEvent(new Event('click', { cancelable: true }))
    expect(lapsed).toHaveBeenCalledTimes(1)
    expect([...FOLLOWS]).toEqual(['click', 'submit'])
    expect([...SLEEPS]).toEqual(['pagehide', 'freeze'])
  })

  it('R3: the office raised the minutes during a session: the screen keeps its own until the next sign-in; fewer it takes', async () => {
    const { heartbeat, clock, minutes, answer, ping } = held()
    heartbeat.start(1)
    heartbeat.touch()
    await answer(0, { status: 'live', idleMinutes: 10 }) // raised 1 → 10
    expect(minutes).not.toHaveBeenCalled()
    clock.at = 7_500
    heartbeat.touch() // still a 1-minute screen: asks every 7.5 s
    expect(ping).toHaveBeenCalledTimes(2)
    await answer(1, { status: 'live', idleMinutes: 10 })
    expect(minutes).not.toHaveBeenCalled()
    clock.at = 67_500 // and signs out a minute after its last touch, never later than the server
    expect(heartbeat.lapsed()).toBe(true)
    // The next sign-in brings 10 (FloorApp: the sign-in's own minutes); fewer minutes after that are taken at once.
    heartbeat.start(10)
    clock.at = 70_000
    heartbeat.touch()
    await answer(2, { status: 'live', idleMinutes: 5 })
    expect(minutes).toHaveBeenCalledTimes(1)
    expect(minutes).toHaveBeenCalledWith(5)
  })

  it('R4: while the server fails at once, a tap sends one GET /floor/me; taps in the next 3 s send one more when the wait ends', async () => {
    const { heartbeat, clock, target, meCalls, fire, armed, ended } = wired(() => json(502, { error: { code: 'bad_gateway', message: 'x', requestId: 'r1' } }))
    heartbeat.start(1)
    tap(target) // pointerdown asks; touchstart comes while that ask is out
    await heartbeat.settled()
    expect(meCalls()).toBe(1) // before FR-8b: 2 (the failed ask let the touchstart ask again at once)
    for (const at of [500, 1_000, 2_000, 2_900]) {
      clock.at = at
      tap(target)
      await heartbeat.settled()
    }
    expect(meCalls()).toBe(1)
    expect(armed()).toHaveLength(1) // one wait, however many taps
    clock.at = RETRY_AFTER_MS
    await fire()
    await heartbeat.settled()
    expect(meCalls()).toBe(2) // the taps made in the wait: one ask, when it ends
    // Nobody taps any more: nothing more is sent (no loop).
    await fire()
    expect(meCalls()).toBe(2)
    expect(armed()).toHaveLength(0)
    expect(ended).not.toHaveBeenCalled()
  })

  it('R4: "I am here" still asks at once inside the wait (and covers a touch kept for it); a stop undoes the wait', async () => {
    const { heartbeat, clock, ping, answer, armed, fire } = held()
    heartbeat.start(1)
    heartbeat.touch()
    await answer(0, NONE)
    clock.at = 500
    heartbeat.touch()
    expect(armed()).toHaveLength(1)
    clock.at = 1_000
    heartbeat.stay()
    expect(ping).toHaveBeenCalledTimes(2)
    expect(armed()).toHaveLength(0)
    await answer(1, NONE)
    clock.at = 1_500
    heartbeat.touch()
    expect(armed()).toHaveLength(1)
    heartbeat.stop()
    expect(armed()).toHaveLength(0)
    await fire()
    expect(ping).toHaveBeenCalledTimes(2)
  })
})

describe('FR-8 — the floor app runs it', () => {
  it('while someone is signed in; touches and wakes on the window; "I am here" asks the server, or signs out when too late', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('ping: (timeoutMs) => pingSession(api, timeoutMs, rightsHeard),')
    expect(app).toContain('online: () => navigator.onLine,')
    expect(app).toContain('ended: () => void endedNow.current(),')
    expect(app).toContain('lapsed: () => lapseNow.current(),')
    expect(app).toContain('minutes: (minutes) => minutesNow.current(minutes),')
    expect(app).toContain('heartbeat.start(idleMinutes)')
    expect(app).toContain("listenForTouches(heartbeat, { target: window, warning: () => warningNow.current, hidden: () => document.visibilityState === 'hidden' })")
    expect(app).toMatch(/case 'stay':[\s\S]*?if \(heartbeat\.lapsed\(\)\) return\s*idle\.stay\(\)\s*return heartbeat\.stay\(\)/)
    // S2: one idle sign-out per session, the screen's countdown or the wake check, whichever comes first.
    expect(app).toMatch(/const idleOut = useCallback\(\(\) => \{\s*if \(sessionKey === null \|\| idleOutOf\.current === sessionKey\) return\s*idleOutOf\.current = sessionKey\s*void signOut\('idle'\)/)
    expect(app).toContain('onSignOut: idleOut,')
    expect(app).toContain('lapseNow.current = idleOut')
    // N3: the screen's timer and the heartbeat take the minutes the server last said for this session.
    expect(app).toContain('idleMs: idleWarnAfterMs(idleMinutes ?? 10),')
    expect(app).toMatch(/const idleMinutes = me \? \(minutesSaid !== null && minutesSaid\.key === sessionKey \? minutesSaid\.minutes : me\.session\.idleMinutes\) : null/)
    // It never reaches the queue: the heartbeat's file names no queue.
    const file = readFileSync(new URL('./session-heartbeat.ts', import.meta.url), 'utf8')
    expect(file).not.toMatch(/queue\/|FloorQueue|enqueue/)
  })
})
