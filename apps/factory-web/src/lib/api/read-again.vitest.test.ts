import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApiClient } from './client'
import { READ_AGAIN_MS } from './read-again'

/** A question whose answer was lost is asked again by itself; an act never is. Made-up data. */

type Way = 'ok' | 'lost' | 'cut' | 'web' | 'gateway' | 'busy' | number

function office(ways: Way[], options: { readonly readAgain?: boolean } = { readAgain: true }) {
  let asked = 0
  const fetch = (async (_url: string, init: RequestInit) => {
    asked += 1
    if (init.signal?.aborted) throw init.signal.reason
    const way = ways.shift() ?? 'ok'
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })
    if (way === 'lost') throw new TypeError('network')
    if (way === 'cut') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('cut')) }), { status: 200 })
    if (way === 'web') return json({ error: { code: 'internal_error', message: 'The factory API could not be reached.' } }, 502)
    if (way === 'gateway') return new Response('<html>503</html>', { status: 503 })
    if (way === 'busy') return json({ error: { code: 'not_ready', message: 'The factory is busy.' } }, 503)
    if (typeof way === 'number') return json({ error: { code: 'x', message: 'made-up' } }, way)
    return json({ rows: ['made-up'] }, 200)
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, ...options }), asked: () => asked }
}
const end = async <T>(answer: Promise<T>) => {
  const told = answer.then(() => 'there', (error: { kind?: string; name?: string }) => error.kind ?? error.name)
  await vi.advanceTimersByTimeAsync(10_000)
  return told
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a question whose answer was lost', () => {
  it('is asked again by itself, up to three times in all: no network, cut in the middle, the web or a gateway that did not reach the server', async () => {
    for (const way of ['lost', 'cut', 'web', 'gateway', 504] as const) {
      const once = office([way])
      expect([await end(once.api.get('/orders')), once.asked()], String(way)).toEqual(['there', 2])
      const twice = office([way, way])
      expect([await end(twice.api.get('/orders')), twice.asked()], String(way)).toEqual(['there', 3])
      const gone = office([way, way, way, way])
      expect([await end(gone.api.get('/orders')), gone.asked()], String(way)).toEqual(['unavailable', 3])
    }
    // A question that goes as a POST is one too.
    const search = office(['lost'])
    expect([await end(search.api.post('/search', { body: {}, reread: true })), search.asked()]).toEqual(['there', 2])
  })

  it('an answer in words is an answer: no, not there, busy, broken; it is told at once', async () => {
    for (const way of [400, 401, 403, 404, 409, 429, 500, 'busy'] as const) {
      const { api, asked } = office([way])
      const told = api.get('/orders').then(() => 'there', () => 'told')
      await vi.advanceTimersByTimeAsync(0)
      expect([await told, asked()], String(way)).toEqual(['told', 1])
    }
  })

  it('an act is never sent again by itself, whatever was lost', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const { api, asked } = office(['lost', 'ok'])
      expect([await end(api.request(method, '/orders', { body: {}, idempotencyKey: 'made-up-key-1' })), asked()], method).toEqual(['unavailable', 1])
    }
  })

  it('the browser says that there is no network: the page says so at once', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    for (const way of ['lost', 'web'] as const) {
      const { api, asked } = office([way, 'ok'])
      const told = api.get('/orders').then(() => 'there', () => 'told')
      await vi.advanceTimersByTimeAsync(0)
      expect([await told, asked()], way).toEqual(['told', 1])
    }
  })

  it('a page that is left while it waits asks no more, and hears that it gave up', async () => {
    const { api, asked } = office(['lost', 'ok'])
    const leaves = new AbortController()
    const told = api.get('/orders', { signal: leaves.signal }).then(() => 'there', (error: { name: string }) => error.name)
    await vi.advanceTimersByTimeAsync(100)
    leaves.abort()
    await vi.advanceTimersByTimeAsync(10_000)
    expect([await told, asked()]).toEqual(['AbortError', 1])
  })

  it('it waits a little longer each time, and not all pages wait the same', async () => {
    const { api, asked } = office(['lost', 'lost'])
    const answer = api.get('/orders')
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS[0] * 0.7)
    expect(asked()).toBe(1)
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS[0] * 0.6)
    expect(asked()).toBe(2)
    await vi.advanceTimersByTimeAsync(READ_AGAIN_MS[1] * 1.3)
    await answer
    expect(asked()).toBe(3)
  })

  it('only the browser of the office, the portal and the links: the floor has to know at once, and the server that draws a page has one try', async () => {
    const plain = office(['lost', 'ok'], {})
    expect([await end(plain.api.get('/orders')), plain.asked()]).toEqual(['unavailable', 1])
  })
})
