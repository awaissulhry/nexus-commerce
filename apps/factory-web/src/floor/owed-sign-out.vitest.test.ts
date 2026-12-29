import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../lib/api/client'
import { ApiError } from '../lib/api/errors'
import { endCrew, fetchFloorState, leaveCrew, payOwedSignOut, signIn, signOut, SIGN_OUT_GIVE_UP_MS } from './api'
import { owe, owed } from './owed-sign-out'

/** Who signed out is out, also when the server did not hear it. A made-up server that keeps one session. */

const offline = () => new ApiError('unavailable', 0, 'network', 'no network')
function server(first: string | null) {
  const state = { who: first, up: true, asked: [] as string[], hangs: false }
  const answer = (method: string, path: string, body: unknown) => {
    state.asked.push(`${method} ${path}`)
    if (state.hangs) return new Promise<never>(() => undefined)
    if (!state.up) throw offline()
    if (path === '/auth/csrf') return {}
    if (path === '/floor/device') return { ...device, operatorSignedIn: state.who !== null }
    if (path === '/floor/sign-out' || path === '/floor/crew/end' || path === '/floor/crew/leave') {
      if (state.who === null && path !== '/floor/sign-out') throw new ApiError('signed_out', 401, 'unauthorized', 'nobody')
      state.who = null
      return { status: path.endsWith('leave') ? 'left' : 'ended', crew: null }
    }
    if (path === '/floor/sign-in') {
      if (state.who !== null) throw new ApiError('conflict', 409, 'conflict', 'another person is on this tablet')
      state.who = String((body as { badgeCode: string }).badgeCode)
      return { status: 'signed_in' }
    }
    if (path === '/floor/me') return { worker: { displayName: state.who } }
    throw new Error(path)
  }
  // The shapes are the other tests' matter (api.vitest.test.ts): here only who is in.
  const call = async (method: string, path: string, options?: { body?: unknown }) => answer(method, path, options?.body)
  const api = { get: (path: string) => call('GET', path), post: (path: string, options?: { body?: unknown }) => call('POST', path, options), request: call } as unknown as ApiClient
  return { state, api }
}
const device = { device: { id: 'd-1' }, site: {} }
const whoIsIn = async (api: ApiClient) => {
  const answer = await fetchFloorState(api)
  return answer.ok ? ((answer.value.me as { worker: { displayName: string } } | null)?.worker.displayName ?? 'nobody') : answer.problem
}

beforeEach(() => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
  owe(null)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  owe(null)
})

describe('a sign-out that the server did not hear', () => {
  it('the page loaded anew is nobody, never the person who went; the server hears it then', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    expect([state.who, owed()]).toEqual(['ana', 'sign-out'])
    state.up = true
    expect(await whoIsIn(api)).toBe('nobody')
    await vi.waitFor(() => expect([state.who, owed()]).toEqual([null, null]))
    expect(await whoIsIn(api)).toBe('nobody')
  })

  it('the tablet was switched off with one owed: started again it is nobody, and says it first', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    state.up = true
    vi.resetModules()
    const anew = await import('./api')
    const answer = await anew.fetchFloorState(api)
    expect(answer.ok && answer.value.me).toBeNull()
    await vi.waitFor(() => expect(state.who).toBeNull())
  })

  it('the network breaks again just then: still nobody, though the server says that somebody is in', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    const flaky = { ...api, post: async () => Promise.reject(offline()) } as unknown as ApiClient
    state.up = true
    expect(await whoIsIn(flaky)).toBe('nobody')
    expect(owed()).toBe('sign-out')
  })

  it('the next person signs in at once: first the one before goes out, then they come in; and nothing of it comes after them', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    state.up = true
    state.asked = []
    const [said, came] = await Promise.all([payOwedSignOut(api), signIn(api, { badgeCode: 'ben' })])
    expect([said, came.ok, state.who]).toEqual([true, true, 'ben'])
    expect(state.asked.filter((what) => what.startsWith('POST'))).toEqual(['POST /floor/sign-out', 'POST /floor/sign-in'])
    await payOwedSignOut(api)
    expect(state.who).toBe('ben')
  })

  it('the next person signs in, and nothing said it before: their sign-in says it first', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    state.up = true
    expect((await signIn(api, { badgeCode: 'ben' })).ok).toBe(true)
    expect([state.who, owed()]).toEqual(['ben', null])
  })

  it('it can not be said yet: nobody signs in over it', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    expect((await signIn(api, { badgeCode: 'ben' })).ok).toBe(false)
    expect(state.asked).not.toContain('POST /floor/sign-in')
  })

  it('a server that hangs holds the screen some seconds, no longer, and it stays owed', async () => {
    vi.useFakeTimers()
    const { state, api } = server('ana')
    state.hangs = true
    const out = signOut(api)
    await vi.advanceTimersByTimeAsync(SIGN_OUT_GIVE_UP_MS)
    await out
    expect(owed()).toBe('sign-out')
  })

  it('only "nobody is signed in" ends it: any other no may come from what stands between, or ended nothing, and the person would be in again', async () => {
    for (const [kind, status] of [['forbidden', 403], ['not_found', 404], ['conflict', 409], ['rate_limited', 429], ['internal', 500], ['unavailable', 502]] as const) {
      const { state, api } = server('ana')
      const between = { ...api, post: async () => Promise.reject(new ApiError(kind, status, kind, 'made-up')) } as unknown as ApiClient
      await signOut(between)
      expect([owed(), await whoIsIn(between), state.who], kind).toEqual(['sign-out', 'nobody', 'ana'])
      expect(await payOwedSignOut(between)).toBe(false)
      expect(await whoIsIn(api)).toBe('nobody')
      await vi.waitFor(() => expect([state.who, owed()]).toEqual([null, null]))
    }
  })

  it('there is no crew any more to leave or to end: the plain sign-out ends what is left, and nobody asks for ever', async () => {
    for (const leave of [leaveCrew, endCrew]) {
      const { state, api } = server('ana')
      const alone = { ...api, post: (path: string, options?: object) => (path.startsWith('/floor/crew/') ? Promise.reject(new ApiError('conflict', 409, 'conflict', 'no crew')) : api.post(path, options)) } as unknown as ApiClient
      await leave(alone)
      expect(owed()).toBe('sign-out')
      expect([await payOwedSignOut(alone), state.who, owed()]).toEqual([true, null, null])
      // Kept from before: the same in one go.
      state.who = 'ana'
      owe('end')
      expect([await payOwedSignOut(alone), state.who, owed()]).toEqual([true, null, null])
    }
  })

  it('another tab has said it, and the next person is in: this one says it no more', async () => {
    const { state, api } = server('ana')
    state.up = false
    await signOut(api)
    state.up = true
    // The other tab: the same store, its own program.
    vi.resetModules()
    const other = await import('./api')
    expect((await other.signIn(api, { badgeCode: 'ben' })).ok).toBe(true)
    await payOwedSignOut(api)
    expect(state.who).toBe('ben')
  })

  it('the app is closed in the moment of the tap, before any answer: it is owed from the tap on', async () => {
    for (const [leave, what] of [['signOut', 'sign-out'], ['leaveCrew', 'leave'], ['endCrew', 'end']] as const) {
      const { state, api } = server('ana')
      state.hangs = true
      vi.useFakeTimers()
      // A program of its own, which goes away with the request.
      vi.resetModules()
      const closed = await import('./api')
      void closed[leave](api)
      expect(owed()).toBe(what)
      vi.clearAllTimers()
      vi.useRealTimers()
      owe(null)
    }
  })

  it('another tab says it while this one still hangs, and the next person is in: this one gives up and owes nothing anew', async () => {
    vi.useFakeTimers()
    for (const leave of [signOut, leaveCrew]) {
      const { state, api } = server('ana')
      const hangs = server('ana')
      hangs.state.hangs = true
      const out = leave(hangs.api)
      vi.resetModules()
      const other = await import('./api')
      expect((await other.signIn(api, { badgeCode: 'ben' })).ok).toBe(true)
      await vi.advanceTimersByTimeAsync(SIGN_OUT_GIVE_UP_MS)
      await out
      expect([owed(), state.who]).toEqual([null, 'ben'])
    }
  })

  it('heard, or nobody was in any more: nothing is owed; also of a crew', async () => {
    for (const [leave, what] of [[signOut, null], [leaveCrew, 'leave'], [endCrew, 'end']] as const) {
      const good = server('ana')
      await leave(good.api)
      expect([good.state.who, owed()]).toEqual([null, null])
      const nobody = server(null)
      await leave(nobody.api)
      expect(owed()).toBeNull()
      const away = server('ana')
      away.state.up = false
      await leave(away.api)
      expect(owed()).toBe(what ?? 'sign-out')
      away.state.up = true
      expect(await payOwedSignOut(away.api)).toBe(true)
      expect([away.state.who, owed()]).toEqual([null, null])
      // The shift ended meanwhile, and the server had signed them out by itself: its no is an answer too.
      owe('leave')
      expect([await payOwedSignOut(away.api), owed()]).toEqual([true, null])
    }
  })

  it('the app says it again by itself while nobody is signed in; what is kept on the device names nobody', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/if \(!online \|\| !nobody\) return\s+const say = \(\) => void payOwedSignOut\(api\)\s+say\(\)/)
    owe('sign-out')
    expect(localStorage.getItem('nexus-floor-sign-out-owed')).toBe('sign-out')
  })

  it('a browser that keeps nothing: as long as the app is open', () => {
    vi.stubGlobal('localStorage', undefined)
    owe('end')
    expect(owed()).toBe('end')
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('refused') }, setItem: () => { throw new Error('refused') }, removeItem: () => { throw new Error('refused') } })
    owe('leave')
    expect(owed()).toBe('leave')
    owe(null)
    expect(owed()).toBeNull()
  })
})
