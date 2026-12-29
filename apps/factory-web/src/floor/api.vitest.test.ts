import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApiClient } from '../lib/api/client'
import { ApiError } from '../lib/api/errors'
import { acknowledgeNotice, enrolDevice, fetchDevice, fetchFloorState, fetchMe, leaveCrew, lookupHide, lookupLocation, lookupWorkOrder, problemOf, signIn, signOut, SIGN_OUT_GIVE_UP_MS } from './api'
import { floorIconSvg, floorManifest } from './install'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const error = (status: number, issues: unknown[] = []) => json(status, { error: { code: `http_${status}`, message: 'API words', requestId: 'r1', issues } })

type Route = (url: string, init: RequestInit) => Response
function api(route: Route) {
  const calls: { url: string; method: string; body: unknown; headers: Headers }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init.headers) })
    return route(url, init)
  })
  return { client: createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' }), calls }
}

const station = { id: '0190f0e2-0000-7000-8000-00000000000a', code: 'CUT-01', name: 'Cutting table 1', workCentreKind: 'CUTTING' }
const device = {
  device: { id: '0190f0e2-0000-7000-8000-00000000000b', name: 'Tablet', kind: 'TABLET', station },
  site: { id: '0190f0e2-0000-7000-8000-00000000000c', code: 'A1', name: 'Plant' },
  defaultLocale: 'it',
  signIn: { badgeOnly: true },
  operatorSignedIn: false,
  roster: [],
}
const gate = { noticeId: null, label: null, acknowledged: false, due: false, blocksScans: false }
const session = { startedAt: '2026-10-29T08:00:00.000Z', idleExpiresAt: '2026-10-29T08:10:00.000Z', endsAt: '2026-10-29T13:00:00.000Z', idleMinutes: 10, stepUpUntil: null }
const me = {
  worker: { id: '0190f0e2-0000-7000-8000-00000000000d', displayName: 'Ada Demo', locale: 'it' },
  device: { id: device.device.id, name: 'Tablet', station },
  site: device.site,
  scanTag: '7K',
  session,
  pinMustChange: false,
  notice: gate,
  permissions: ['floor.work'],
}

describe('the floor app\'s calls', () => {
  it('reads "not enrolled" and "nobody signed in" from a 401, never as an outage', async () => {
    expect(await fetchDevice(api(() => error(401)).client)).toEqual({ ok: true, value: null })
    expect(await fetchMe(api(() => error(401)).client)).toEqual({ ok: true, value: null })
    expect((await fetchDevice(api(() => error(503)).client)).ok).toBe(false)
    expect(await fetchDevice(api(() => json(200, device)).client)).toEqual({ ok: true, value: device })
  })

  // owb-fl-f1b (S5 fl7's ask, pick J): both answers carry the site's floor languages and the app keeps them (FloorApp's siteLocales):
  // Urdu turns on by itself for a tablet or a person only where the site lists it.
  it('keeps the site\'s floor languages from GET /floor/device and GET /floor/me', async () => {
    const site = { ...device.site, floorLocales: ['it', 'en', 'ur'] }
    const both = api((url) => (url.endsWith('/floor/device') ? json(200, { ...device, site, operatorSignedIn: true }) : json(200, { ...me, site })))
    expect(await fetchFloorState(both.client)).toMatchObject({ ok: true, value: { device: { site: { floorLocales: ['it', 'en', 'ur'] } }, me: { site: { floorLocales: ['it', 'en', 'ur'] } } } })
    expect(both.calls.map((call) => call.url)).toEqual(['/api/floor/device', '/api/floor/me'])
  })

  // B-W2b-F56: a browser with no device token at all is told so (200), so nothing is logged before anyone has done anything.
  it('reads "not a floor device yet" from the device\'s own 200 answer', async () => {
    expect(await fetchDevice(api(() => json(200, { device: null, words: 'This browser is not a floor device yet.' })).client)).toEqual({ ok: true, value: null })
  })

  it('asks for the operator only when the device says someone is signed in on it', async () => {
    const nobody = api((url) => (url.endsWith('/floor/device') ? json(200, device) : error(401)))
    expect(await fetchFloorState(nobody.client)).toEqual({ ok: true, value: { device, me: null } })
    expect(nobody.calls.map((call) => call.url)).toEqual(['/api/floor/device'])
    const none = api(() => json(200, { device: null, words: 'Not a floor device yet.' }))
    expect(await fetchFloorState(none.client)).toEqual({ ok: true, value: { device: null, me: null } })
    expect(none.calls.map((call) => call.url)).toEqual(['/api/floor/device'])
    const signed = api((url) => (url.endsWith('/floor/device') ? json(200, { ...device, operatorSignedIn: true }) : json(200, me)))
    expect(await fetchFloorState(signed.client)).toEqual({ ok: true, value: { device: { ...device, operatorSignedIn: true }, me } })
    expect(signed.calls.map((call) => call.url)).toEqual(['/api/floor/device', '/api/floor/me'])
  })

  it('signs in with a badge alone (no PIN in the body), or switches person on /floor/switch', async () => {
    const { client, calls } = api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : url.endsWith('/floor/me') ? json(200, me) : json(200, { status: 'signed_in', worker: me.worker, session, pinMustChange: false, notice: gate })))
    expect(await signIn(client, { badgeCode: 'B' })).toEqual({ ok: true, value: me })
    const post = calls.find((call) => call.method === 'POST')!
    expect(post.url).toBe('/api/floor/sign-in')
    expect(post.body).toEqual({ badgeCode: 'B' })
    expect(post.headers.get('x-csrf-token')).toBe('csrf-1')
    await signIn(client, { badgeCode: 'C', pin: '482913' }, 'switch')
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.url)).toEqual(['/api/floor/sign-in', '/api/floor/switch'])
  })

  it('a change of person that finds nobody signed in any more (its own answer was lost) signs in; a wrong PIN stays a wrong PIN', async () => {
    const answers = (somebody: boolean) => {
      let inside = somebody
      return (url: string) => {
        if (url.endsWith('/auth/csrf')) return json(200, {})
        if (url.endsWith('/floor/me')) return inside ? json(200, me) : error(401)
        if (!url.endsWith('/floor/sign-in')) return error(401)
        inside = true
        return json(200, { status: 'signed_in', worker: me.worker, session, pinMustChange: false, notice: gate })
      }
    }
    for (const mode of ['switch', 'crew-switch'] as const) {
      const { client, calls } = api(answers(false))
      expect(await signIn(client, { badgeCode: 'C', pin: '482913' }, mode)).toEqual({ ok: true, value: me })
      const posts = calls.filter((call) => call.method === 'POST')
      expect(posts.at(-1)).toMatchObject({ url: '/api/floor/sign-in', body: { badgeCode: 'C', pin: '482913' } })
    }
    const wrong = api(answers(true))
    expect(await signIn(wrong.client, { badgeCode: 'C', pin: '1' }, 'switch')).toMatchObject({ ok: false, problem: 'wrong' })
    expect(wrong.calls.filter((call) => call.method === 'POST').map((call) => call.url)).toEqual(['/api/floor/switch'])
  })

  it('turns each refusal into the screen\'s words, never the API\'s', async () => {
    expect(await signIn(api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : error(401))).client, { badgeCode: 'B', pin: '1' })).toMatchObject({ ok: false, problem: 'wrong' })
    expect(await signIn(api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : error(400, [{ path: 'pin', message: 'Required.' }]))).client, { badgeCode: 'B' })).toMatchObject({ ok: false, problem: 'pinNeeded' })
    expect(await signIn(api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : error(409))).client, { badgeCode: 'B', pin: '1' })).toMatchObject({ ok: false, problem: 'operatorActive' })
    expect(await enrolDevice(api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : error(401))).client, 'code', 'v')).toMatchObject({ ok: false, problem: 'codeInvalid' })
    expect(await acknowledgeNotice(api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : error(409))).client, { id: 'n', locale: 'it', sha256: 's' })).toMatchObject({ ok: false, problem: 'newerNotice' })
    expect(problemOf(new ApiError('rate_limited', 429, 'x', 'm'))).toMatchObject({ problem: 'rateLimited' })
    expect(problemOf(new ApiError('forbidden', 403, 'x', 'm'))).toMatchObject({ problem: 'locked' })
    expect(problemOf(new Error('boom'))).toMatchObject({ problem: 'unavailable' })
  })

  it('acknowledges with the notice\'s id, language and fingerprint, and an idempotency key', async () => {
    const { client, calls } = api((url) => (url.endsWith('/auth/csrf') ? json(200, {}) : json(200, { acknowledged: true, changed: true, gate: { ...gate, acknowledged: true } })))
    expect(await acknowledgeNotice(client, { id: 'n1', locale: 'en', sha256: 'abc' })).toMatchObject({ ok: true, value: { acknowledged: true } })
    const post = calls.find((call) => call.method === 'POST')!
    expect(post.body).toMatchObject({ noticeId: 'n1', locale: 'en', sha256: 'abc' })
    expect(post.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('scan anything\'s lookups', () => {
  it('maps a hide, keeps only the work orders it can be cut for; 404 is "not this"', async () => {
    const hide = {
      hide: { code: 'H1', itemName: 'Leather', colourCode: 'BLK', area: '52.4', areaUom: 'ft²', grade: 'A', shade: null, thicknessMm: '1.2', state: 'FULL', lot: { code: 'L1', qualityStatus: 'RELEASED', crViStatus: 'PASS', usable: true, words: null } },
      onHand: [{ locationCode: 'A1-STORE-01', onHand: '52.4' }],
      workOrders: [
        { number: 'WO-1', cuttable: true },
        { number: 'WO-2', cuttable: false },
      ],
    }
    const card = await lookupHide(api(() => json(200, hide)).client, 'H1')
    expect(card).toMatchObject({ kind: 'hide', code: 'H1', item: 'Leather', onHand: [{ location: 'A1-STORE-01', quantity: '52.4' }], workOrders: ['WO-1'] })
    expect(await lookupHide(api(() => error(404)).client, 'H9')).toBeNull()
    await expect(lookupHide(api(() => error(503)).client, 'H9')).rejects.toBeInstanceOf(ApiError)
  })

  it('finds a work order by its number and a location by its code (any case)', async () => {
    const order = { number: 'WO-1', batchNumber: null, status: 'RELEASED', dueDate: null, style: { code: 'S1', name: 'Jacket' }, colourways: ['BLK'], pieces: 10, toCut: 4, sizesLeft: ['BLK 50'] }
    const found = api(() => json(200, { workOrders: [order] }))
    expect(await lookupWorkOrder(found.client, 'WO-1')).toMatchObject({ kind: 'workOrder', number: 'WO-1', style: 'S1 · Jacket', toCut: 4 })
    expect(found.calls[0]!.url).toBe('/api/production/cutting/work-orders?number=WO-1&limit=1')
    expect(await lookupWorkOrder(api(() => json(200, { workOrders: [] })).client, 'WO-9')).toBeNull()
    const sites = { sites: [{ id: 's', locations: [{ code: 'A1-STORE-01', name: 'Leather store', kind: 'BIN', status: 'ACTIVE', path: ['A1-STORE', 'A1-STORE-01'] }] }] }
    expect(await lookupLocation(api(() => json(200, sites)).client, 's', 'a1-store-01')).toEqual({ kind: 'location', code: 'A1-STORE-01', name: 'Leather store', locationKind: 'BIN', path: ['A1-STORE', 'A1-STORE-01'] })
    expect(await lookupLocation(api(() => json(200, sites)).client, 's', 'B9')).toBeNull()
  })
})

// FR-24 (review B2 of FR-8b): a lapsed floor screen stops every tap until its sign-out returns (session-heartbeat.ts
// `listenForTouches`); the sign-out had no time limit, so an API that hung left the tablet dead until the browser gave up. Now
// FloorApp's sign-out (api.ts `signOut`, or `leaveCrew` on a crew) gives up after SIGN_OUT_GIVE_UP_MS and the screen signs out all the
// same; the server ends the session at its own idle end. Written, not run (Owner rule: checks at the end).
describe('FR-24 — a floor sign-out gives up after a few seconds', () => {
  /** An answer of the API without the runtime's Response (no body stream to read under the fake clock). */
  const answer = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(body) }) as unknown as Response
  /** A client whose fetch answers the CSRF read (unless `csrfHangs`) and leaves every other call hanging; `hears`: it rejects when aborted. */
  function hanging(options: { hears: boolean; csrfHangs?: boolean }) {
    const signals: (AbortSignal | null | undefined)[] = []
    const fetch = vi.fn((url: string, init: RequestInit) => {
      signals.push(init.signal)
      if (url.endsWith('/auth/csrf') && !options.csrfHangs) return Promise.resolve(answer({}))
      return new Promise<Response>((_, reject) => {
        const signal = init.signal
        if (options.hears && signal) signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    return { client: createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' }), fetch, signals }
  }
  /** Whether a promise has ended by now, and with what. */
  const track = <T>(promise: Promise<T>) => {
    const state: { done: boolean; value: T | undefined } = { done: false, value: undefined }
    void promise.then((value) => {
      state.done = true
      state.value = value
    })
    return state
  }
  /** Every promise callback due now has run (setImmediate is not faked). */
  const flush = () => new Promise<void>((done) => setImmediate(done))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('an API that never answers the sign-out: given up after SIGN_OUT_GIVE_UP_MS, the call aborted, and it resolves (the screen signs out)', async () => {
    expect(SIGN_OUT_GIVE_UP_MS).toBeGreaterThanOrEqual(2_000) // a few seconds: a slow network still signs out on the server
    expect(SIGN_OUT_GIVE_UP_MS).toBeLessThanOrEqual(10_000) // and the tablet is never dead for long
    const { client, fetch, signals } = hanging({ hears: true })
    const out = track(signOut(client))
    await vi.advanceTimersByTimeAsync(SIGN_OUT_GIVE_UP_MS - 1)
    await flush()
    expect(out.done).toBe(false)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/csrf', '/api/floor/sign-out'])
    expect(signals[1]).toBeInstanceOf(AbortSignal)
    expect(signals[1]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(out.done).toBe(true)
    expect(signals[1]?.aborted).toBe(true) // the request itself is cancelled, not left running
    expect(signals[0]).toBe(signals[1]) // one limit for the CSRF read and the POST together
  })

  it('the same when the CSRF read hangs, and when a call never hears the abort', async () => {
    for (const options of [{ hears: true, csrfHangs: true }, { hears: false }, { hears: false, csrfHangs: true }]) {
      const { client, fetch } = hanging(options)
      const out = track(signOut(client))
      await vi.advanceTimersByTimeAsync(SIGN_OUT_GIVE_UP_MS)
      await flush()
      expect(out.done, JSON.stringify(options)).toBe(true)
      expect(fetch.mock.calls.length, JSON.stringify(options)).toBe(options.csrfHangs ? 1 : 2) // a hanging CSRF read sends no POST
    }
  })

  it('a crew member\'s sign-out (POST /floor/crew/leave) gives up too: `unavailable`, so the screen signs out with no crew strip', async () => {
    const { client, fetch, signals } = hanging({ hears: true })
    const out = track(leaveCrew(client))
    await vi.advanceTimersByTimeAsync(SIGN_OUT_GIVE_UP_MS)
    await flush()
    expect(out.done).toBe(true)
    expect(out.value).toMatchObject({ ok: false, problem: 'unavailable' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/csrf', '/api/floor/crew/leave'])
    expect(signals[1]?.aborted).toBe(true)
  })

  it('an API that answers in time: no wait, nothing aborted, no timer left; the crew strip as the API says', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const fetch = async (url: string, init: RequestInit) => {
      signals.push(init.signal)
      return answer(url.endsWith('/floor/crew/leave') ? { status: 'left', crew: null } : {})
    }
    const client = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    await signOut(client)
    expect(await leaveCrew(client)).toEqual({ ok: true, value: null })
    expect(signals).toHaveLength(4)
    for (const signal of signals) expect(signal?.aborted).toBe(false)
    expect(vi.getTimerCount()).toBe(0) // each limit's timer is cleared once its calls end
  })
})

describe('the installable app (PLT-236)', () => {
  it('starts and stays under /floor, full screen, with an icon in the brand colours', () => {
    const manifest = floorManifest()
    expect(manifest).toMatchObject({ id: '/floor', start_url: '/floor', scope: '/floor', display: 'fullscreen', orientation: 'any' })
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.icons.map((icon) => icon.purpose)).toEqual(['any', 'maskable'])
    expect(floorIconSvg()).toMatch(/^<svg[^>]*viewBox="0 0 512 512"/)
  })
})
