import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_IDLE_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import { createApiClient } from '../lib/api/client'
import { pingSession } from './api'
import { FloorQueue } from './queue/queue'
import { memoryStorage } from './queue/storage'
import { heartbeatEveryMs, listenForTouches, SessionHeartbeat, TOUCHES, WAKES, type SessionPing } from './session-heartbeat'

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

/** A heartbeat on a made-up clock and network, asking through the real pingSession. */
function beat(answer: () => Response, online = true) {
  const world = office(answer)
  const clock = { at: 0, online }
  const ended = vi.fn()
  const lapsed = vi.fn()
  const heartbeat = new SessionHeartbeat({ ping: (timeoutMs) => pingSession(world.api, timeoutMs), online: () => clock.online, ended, lapsed, now: () => clock.at })
  return { ...world, clock, ended, lapsed, heartbeat }
}

/** A heartbeat whose asks stay out until the test answers them (`answer(i, …)`): an ask still on its way. */
function held() {
  const clock = { at: 0 }
  const asks: { timeoutMs: number; answer: (ping: SessionPing) => void }[] = []
  const ping = vi.fn((timeoutMs: number) => new Promise<SessionPing>((resolve) => asks.push({ timeoutMs, answer: resolve })))
  const ended = vi.fn()
  const lapsed = vi.fn()
  const minutes = vi.fn()
  const heartbeat = new SessionHeartbeat({ ping, online: () => true, ended, lapsed, minutes, now: () => clock.at })
  const answer = async (index: number, value: SessionPing) => {
    asks[index]!.answer(value)
    await flush()
  }
  return { clock, asks, ping, ended, lapsed, minutes, heartbeat, answer }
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

  it('"I am here" pressed while an ask is out is not lost: asked again when that ask fails', async () => {
    const { heartbeat, clock, ping, answer, ended } = held()
    heartbeat.start(1)
    heartbeat.touch()
    clock.at = 1_000
    heartbeat.stay()
    expect(ping).toHaveBeenCalledTimes(1)
    await answer(0, NONE)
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

  it('a failed ask does not block the next touch for half a step: the next touch asks again at once', async () => {
    const { heartbeat, clock, ping, answer } = held()
    heartbeat.start(1)
    heartbeat.touch()
    await answer(0, NONE)
    clock.at = 100
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(2)
    await answer(1, LIVE)
    clock.at = 200
    heartbeat.touch()
    expect(ping).toHaveBeenCalledTimes(2)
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

describe('FR-8 — the floor app runs it', () => {
  it('while someone is signed in; touches and wakes on the window; "I am here" asks the server, or signs out when too late', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('ping: (timeoutMs) => pingSession(api, timeoutMs),')
    expect(app).toContain('online: () => navigator.onLine,')
    expect(app).toContain('ended: () => void endedNow.current(),')
    expect(app).toContain('lapsed: () => lapseNow.current(),')
    expect(app).toContain('minutes: (minutes) => minutesNow.current(minutes),')
    expect(app).toContain('heartbeat.start(idleMinutes)')
    expect(app).toContain('listenForTouches(heartbeat, { target: window, warning: () => warningNow.current })')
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
