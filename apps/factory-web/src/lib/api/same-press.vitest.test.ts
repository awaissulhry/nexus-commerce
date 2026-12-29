import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createApiClient, type ApiClient } from './client'
import { REMEMBERS_MS, SamePress } from './same-press'

/** A press whose answer was lost, pressed again, goes under the same id: the server does an act once for one id. Made-up data. */

const ONE = '01900000-0000-7000-8000-000000000001'
const TWO = '01900000-0000-7000-8000-000000000002'
type Way = 'ok' | 'lost' | 'cut' | 'no' | 'down' | 'gives up'

/** A server that does each id once, and a way to it that loses answers. */
function office(ways: Way[], options: { readonly company?: string; readonly samePress?: SamePress } = {}) {
  const ids: string[] = []
  const done = new Set<string>()
  const fetch = (async (_url: string, init: RequestInit) => {
    const id = new Headers(init.headers).get('idempotency-key') ?? 'none'
    ids.push(id)
    const way = ways.shift() ?? 'ok'
    if (way === 'no') return new Response(JSON.stringify({ error: { code: 'conflict', message: 'made-up' } }), { status: 409 })
    done.add(id)
    if (way === 'lost') throw new TypeError('network')
    if (way === 'gives up') throw new DOMException('left the page', 'AbortError')
    if (way === 'cut') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('cut')) }), { status: 201 })
    if (way === 'down') return new Response('<html>502</html>', { status: 502 })
    return new Response(JSON.stringify({ id }), { status: 201 })
  }) as unknown as typeof globalThis.fetch
  const clock = { at: 0 }
  const samePress = options.samePress ?? new SamePress(() => clock.at)
  const api = createApiClient({ baseUrl: '/api', fetch, company: options.company ?? 'A', samePress })
  return { api, ids, done, clock, samePress, ways }
}
let next = 0
const press = (api: ApiClient, path: string, body: unknown = {}, id = `id-${++next}`) => api.post(path, { body, idempotencyKey: id }).then(() => 'there', () => 'not known')

describe('the same press after a lost answer', () => {
  it('is one act for the server, however the answer was lost: no network, cut in the middle, a server that fell over, a page that gave up', async () => {
    for (const way of ['lost', 'cut', 'down', 'gives up'] as const) {
      const { api, ids, done } = office([way, way, 'ok'])
      expect([await press(api, '/notes', { words: 'made-up' }), await press(api, '/notes', { words: 'made-up' }), await press(api, '/notes', { words: 'made-up' })], way).toEqual(['not known', 'not known', 'there'])
      expect([new Set(ids).size, done.size], way).toEqual([1, 1])
      // It is answered: the next one like it is a new act.
      await press(api, '/notes', { words: 'made-up' })
      expect(done.size, way).toBe(2)
    }
  })

  it('a no is an answer: the next press has an id of its own', async () => {
    const { api, ids } = office(['no', 'ok'])
    await press(api, '/notes')
    await press(api, '/notes')
    expect(new Set(ids).size).toBe(2)
  })

  it('anything else that is said is another act: other words, another record, another company, another question', async () => {
    const samePress = new SamePress()
    const a = office(['lost'], { samePress })
    await press(a.api, `/invoices/${ONE}/mail`, { to: 'x' }, 'first')
    await press(a.api, `/invoices/${ONE}/mail`, { to: 'y' })
    await press(a.api, `/invoices/${TWO}/mail`, { to: 'x' })
    await a.api.request('PUT', `/invoices/${TWO}/mail`, { body: { to: 'x' }, idempotencyKey: 'put' })
    await a.api.post(`/invoices/${TWO}/mail`, { body: { to: 'x' }, query: { copy: true }, idempotencyKey: 'copy' })
    const b = office([], { samePress, company: 'B' })
    await press(b.api, `/invoices/${ONE}/mail`, { to: 'x' })
    expect([...a.ids.slice(1), ...b.ids]).not.toContain('first')
  })

  it('three rows alike, all lost: each keeps its own id, and the three are three', async () => {
    const { api, ids, done } = office(['lost', 'lost', 'lost'])
    await Promise.all(['r1', 'r2', 'r3'].map((id) => press(api, '/lines', { size: 'M' }, id)))
    await Promise.all(['s1', 's2', 's3'].map((id) => press(api, '/lines', { size: 'M' }, id)))
    expect(ids.slice(3).sort()).toEqual(['r1', 'r2', 'r3'])
    expect(done.size).toBe(3)
    // Of several, a page that keeps its id itself gets that one.
    const own = office(['lost', 'lost'])
    await Promise.all(['k1', 'k2'].map((id) => press(own.api, '/lines', {}, id)))
    await press(own.api, '/lines', {}, 'k2')
    expect(own.ids).toEqual(['k1', 'k2', 'k2'])
  })

  it('another act on the same record went through since: what is pressed now is meant anew; an act elsewhere changes nothing', async () => {
    const { api, ids } = office(['lost', 'ok', 'ok'])
    await press(api, `/styles/${ONE}/archive`, {}, 'archive-1')
    await press(api, `/styles/${ONE}/restore`)
    await press(api, `/styles/${ONE}/archive`, {}, 'archive-2')
    expect(ids.at(-1)).toBe('archive-2')
    const other = office(['lost', 'ok', 'ok'])
    await press(other.api, `/styles/${ONE}/archive`, {}, 'archive-1')
    await press(other.api, `/styles/${TWO}/restore`)
    await press(other.api, `/styles/${ONE}/archive`, {}, 'archive-2')
    expect(other.ids.at(-1)).toBe('archive-1')
  })

  it('after half an hour, or when somebody signs in or out, nothing is remembered', async () => {
    const late = office(['lost', 'ok'])
    await press(late.api, '/notes', {}, 'n1')
    late.clock.at = REMEMBERS_MS
    await press(late.api, '/notes', {}, 'n2')
    expect(late.ids).toEqual(['n1', 'n2'])
    const left = office(['lost', 'ok', 'ok'])
    await press(left.api, '/notes', {}, 'n1')
    await left.api.post('/auth/office/sign-out')
    await press(left.api, '/notes', {}, 'n2')
    expect(left.ids.at(-1)).toBe('n2')
  })

  it('every client of the browser has it, one memory for all; the floor does not: its device goes from hand to hand', () => {
    const browser = readFileSync(new URL('./browser.ts', import.meta.url), 'utf8')
    expect(browser).toContain('const presses = new SamePress()')
    expect(browser).toContain('...(options.handedOn ? {} : { samePress: presses })')
    expect(readFileSync(new URL('../../floor/FloorApp.tsx', import.meta.url), 'utf8')).toContain('browserApi({ handedOn: true })')
  })
})
