/**
 * P2 (2026-09-30, I4-2) — the session read no longer puts `/auth/csrf` in front of `/auth/me`, and the product studio
 * draws while the session is read (its reads are refused by the API without one anyway).
 */
import { describe, expect, it } from 'vitest'
import { answerKind, readSession, rendersBeforeSession } from './session-read'

/** A fetch whose answers are released by the test, recording the order requests start in. */
function heldFetch() {
  const started: string[] = []
  const release = new Map<string, (response: Response) => void>()
  const doFetch = (url: string) => {
    started.push(url.replace(/^.*\/api/, '/api'))
    return new Promise<Response>((resolve) => release.set(url.replace(/^.*\/api/, '/api'), resolve))
  }
  return { started, release, doFetch }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('readSession', () => {
  it('starts the CSRF read and the session read together, not one after the other', async () => {
    const held = heldFetch()
    const answer = readSession('http://web.test/backend', held.doFetch)
    await Promise.resolve()
    // Neither has answered yet, and both are on the wire.
    expect(held.started).toEqual(['/api/auth/csrf', '/api/auth/me'])
    held.release.get('/api/auth/me')!(json({ user: { id: 'u1' }, permissions: ['products.edit'] }))
    held.release.get('/api/auth/csrf')!(json({ csrfToken: 't1' }))
    await expect(answer).resolves.toEqual({ csrfToken: 't1', state: 'in', me: { user: { id: 'u1' }, permissions: ['products.edit'] } })
  })

  it('a failed CSRF read never costs the session, and a refused session is no session', async () => {
    const failingCsrf = (url: string) => url.endsWith('/csrf') ? Promise.reject(new TypeError('offline')) : Promise.resolve(json({ user: { id: 'u1' } }))
    await expect(readSession('', failingCsrf)).resolves.toEqual({ csrfToken: null, state: 'in', me: { user: { id: 'u1' } } })
    const anonymous = (url: string) => Promise.resolve(url.endsWith('/csrf') ? json({ csrfToken: 't2' }) : json({ error: 'unauthenticated' }, 401))
    await expect(readSession('', anonymous)).resolves.toEqual({ csrfToken: 't2', state: 'out', me: null })
  })
})

describe('no answer is not "signed out"', () => {
  const html = (status: number) => new Response('<html><body>Bad gateway</body></html>', { status, headers: { 'content-type': 'text/html' } })
  const read = async (me: () => Promise<Response>) => (await readSession('', (url) => (url.endsWith('/csrf') ? Promise.reject(new TypeError('x')) : me()))).state
  it('🔴 only a 401 of the server says signed out; a session of the person says signed in', async () => {
    expect(await read(async () => json({ error: 'Not authenticated', code: 'unauthenticated' }, 401))).toBe('out')
    expect(await read(async () => json({ user: { id: 'u1' } }))).toBe('in')
  })
  it('🔴 500, 502 with a page, 503, a proxy page with 200, an answer that is no JSON, too many requests: no answer', async () => {
    for (const answer of [json({ error: 'boom' }, 500), html(502), html(503), html(504), html(200), html(401), new Response('', { status: 200 }), json({ error: 'slow down' }, 429), html(404), json(null)]) {
      expect(await read(async () => answer), `${answer.status} ${answer.headers.get('content-type')}`).toBe('none')
    }
  })
  it('🔴 offline and a time-out: no answer, and the page never waits for ever', async () => {
    expect(await read(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('none')
    const signals: Array<AbortSignal | null | undefined> = []
    const hanging = (_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => { signals.push(init?.signal); init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)) })
    expect(await readSession('', hanging, 20)).toEqual({ csrfToken: null, state: 'none', me: null })
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true)
  })
  it('back again: the next read is the session', async () => {
    const answers = [() => Promise.reject(new TypeError('x')), async () => json({ user: { id: 'u1' } })]
    expect([await read(answers[0]), await read(answers[1])]).toEqual(['none', 'in'])
  })
  it('an old refusal with 403 stays what it was: no session', async () => {
    expect(await read(async () => json({ error: 'no' }, 403))).toBe('out')
  })
  it('a call of a page: an answer, a doubt, or nothing to say', () => {
    expect([200, 304, 401, 404, 422].map((status) => answerKind(new Response(null, { status: status === 304 ? 304 : status })))).toEqual(['good', 'good', 'good', 'good', 'good'])
    // The API itself can answer 502 for a carrier and 500 for a fault of its own: a reason to look, never a verdict.
    expect([answerKind(json({ error: 'x' }, 500)), answerKind(html(500)), answerKind(json({ outcomeUnknown: true }, 502)), answerKind(html(503))]).toEqual(['good', 'doubt', 'doubt', 'doubt'])
  })
})

describe('rendersBeforeSession', () => {
  it('lets only the product studio draw while the session is read', () => {
    expect(rendersBeforeSession('/products/prod-family-1/edit/studio')).toBe(true)
    expect(rendersBeforeSession('/products/abc/edit/studio/')).toBe(true)
    expect(rendersBeforeSession('/products/abc/edit')).toBe(false)
    expect(rendersBeforeSession('/products')).toBe(false)
    expect(rendersBeforeSession('/settings/team')).toBe(false)
    expect(rendersBeforeSession('/products/abc/edit/studio-old')).toBe(false)
  })
})
