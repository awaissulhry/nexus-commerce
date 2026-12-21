import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_IDLE_ISSUE } from '@nexus/factory-domain/auth/floor/session'
import { createApiClient } from '../lib/api/client'
import { pingSession } from './api'
import { FloorQueue } from './queue/queue'
import { memoryStorage } from './queue/storage'
import { heartbeatEveryMs, SessionHeartbeat, TOUCHES } from './session-heartbeat'

/**
 * Fix round 21 Dec (FR-8, research R3 #10; plan P2 § 2 (5)): the floor screen's touches reach the server's idle end. A touched screen
 * asks GET /floor/me at most every half idle step (min(60 s, idle / 4) / 2: 7.5 s on a 1-minute site); "I am here" asks at once; a
 * 401 ends the session on the screen. With the network down nothing is sent: no request, no offline line (the frame reads the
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
const ME = { worker: { id: 'w1' } }
const noNetwork = (): Response => {
  throw new TypeError('Failed to fetch')
}

/** A heartbeat on a made-up clock and network. */
function beat(answer: () => Response, online = true) {
  const world = office(answer)
  const clock = { at: 0, online }
  const ended = vi.fn()
  const heartbeat = new SessionHeartbeat({ ping: () => pingSession(world.api), online: () => clock.online, ended, now: () => clock.at })
  return { ...world, clock, ended, heartbeat }
}

describe('FR-8 — the idle heartbeat', () => {
  it('asks at most every half idle step: 7.5 s on a 1-minute site, 30 s from 4 minutes up', () => {
    expect([1, 2, 4, 10, 120].map(heartbeatEveryMs)).toEqual([7_500, 15_000, 30_000, 30_000, 30_000])
    expect(heartbeatEveryMs(Number.NaN)).toBe(30_000)
    // The screen's own touches (packages/ui useIdleSignOut): a tap, a key, a wheel, a touch.
    expect([...TOUCHES]).toEqual(['pointerdown', 'keydown', 'wheel', 'touchstart'])
  })

  it('a touched screen sends one GET /floor/me per half step; the first touch after a sign-in asks at once', async () => {
    const { heartbeat, calls, clock, ended } = beat(() => json(200, ME))
    heartbeat.touch() // nobody signed in yet: nothing
    expect(calls).toEqual([])
    heartbeat.start(heartbeatEveryMs(1))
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
    heartbeat.start(heartbeatEveryMs(1))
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
    heartbeat.start(heartbeatEveryMs(10))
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
    offline.heartbeat.start(heartbeatEveryMs(1))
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
    failing.heartbeat.start(heartbeatEveryMs(1))
    failing.heartbeat.touch()
    await failing.heartbeat.settled()
    expect(failing.calls).toHaveLength(1)
    expect(failing.ended).not.toHaveBeenCalled()
    expect(second.getSnapshot()).toBe(ready)
    expect(await pingSession(failing.api)).toBe('unreachable')
  })

  it('reads GET /floor/me: live, ended (401), and unreachable for anything else; it never throws', async () => {
    expect(await pingSession(office(() => json(200, ME)).api)).toBe('live')
    expect(await pingSession(office(() => json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r1' } })).api)).toBe('ended')
    expect(await pingSession(office(() => json(503, { error: { code: 'not_ready', message: 'x', requestId: 'r1' } })).api)).toBe('unreachable')
    expect(await pingSession(office(() => json(403, { error: { code: 'forbidden', message: 'x', requestId: 'r1' } })).api)).toBe('unreachable')
    expect(await pingSession(office(noNetwork).api)).toBe('unreachable')
  })

  it('the floor app runs it while someone is signed in, skips touches during the warning, and "I am here" asks the server', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('new SessionHeartbeat({ ping: () => pingSession(api), online: () => navigator.onLine, ended: () => void endedNow.current() })')
    expect(app).toContain('heartbeat.start(heartbeatEveryMs(idleMinutes))')
    expect(app).toMatch(/const touched = \(\) => \{\s*if \(!warningNow\.current\) heartbeat\.touch\(\)\s*\}/)
    expect(app).toMatch(/case 'stay':\s*idle\.stay\(\)\s*return heartbeat\.stay\(\)/)
    // It never reaches the queue: the heartbeat's file names no queue.
    const file = readFileSync(new URL('./session-heartbeat.ts', import.meta.url), 'utf8')
    expect(file).not.toMatch(/queue\/|FloorQueue|enqueue/)
  })
})
