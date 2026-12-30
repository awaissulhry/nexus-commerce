import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { undoWordsFor } from '../undo/words'
import { createApiClient, newIdempotencyKey, type ApiClient } from './client'
import { onSamePress, REMEMBERS_MS, SamePress } from './same-press'

/** A press whose answer was lost, pressed again, goes under the same id: the server does an act once for one id. Made-up data. */

const ONE = '01900000-0000-7000-8000-000000000001'
const TWO = '01900000-0000-7000-8000-000000000002'
type Way = 'ok' | 'lost' | 'cut' | 'down' | 'gives up' | number

/** A server that does each id once, and a way to it that loses answers. A number: it says no, before it did anything. */
function office(ways: Way[], options: { readonly company?: string; readonly samePress?: SamePress } = {}) {
  const ids: string[] = []
  const done = new Set<string>()
  const fetch = (async (_url: string, init: RequestInit) => {
    const id = new Headers(init.headers).get('idempotency-key') ?? 'none'
    ids.push(id)
    const way = ways.shift() ?? 'ok'
    if (typeof way === 'number') return new Response(JSON.stringify({ error: { code: 'conflict', message: 'made-up' } }), { status: way })
    done.add(id)
    if (way === 'lost') throw new TypeError('network')
    if (way === 'gives up') throw new DOMException('left the page', 'AbortError')
    if (way === 'cut') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('cut')) }), { status: 201 })
    if (way === 'down') return new Response('<html>502</html>', { status: 502 })
    return new Response(JSON.stringify({ id }), { status: 201 })
  }) as unknown as typeof globalThis.fetch
  const samePress = options.samePress ?? new SamePress()
  return { api: createApiClient({ baseUrl: '/api', fetch, company: options.company ?? 'A', samePress }), ids, done, samePress }
}
const send = (api: ApiClient, method: 'POST' | 'PUT' | 'DELETE', path: string, body: unknown = {}, id = newIdempotencyKey()) =>
  api.request(method, path, { body, idempotencyKey: id }).then(() => 'there', () => 'not known')
const press = (api: ApiClient, path: string, body: unknown = {}, id?: string) => send(api, 'POST', path, body, id)
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

let said: number[] = []
let stop: () => void
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2030-01-01T10:00:00Z'))
  said = []
  stop = onSamePress((since) => said.push(since))
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

describe('the same press after a lost answer', () => {
  it('is one act for the server, however the answer was lost: no network, cut in the middle, a server that fell over, a page that gave up', async () => {
    for (const way of ['lost', 'cut', 'down', 'gives up'] as const) {
      const { api, ids, done } = office([way, way, 'ok'])
      const answers = []
      for (let i = 0; i < 3; i++) {
        answers.push(await press(api, '/notes', { words: 'made-up' }))
        later(20_000)
      }
      expect(answers, way).toEqual(['not known', 'not known', 'there'])
      expect([new Set(ids).size, done.size], way).toEqual([1, 1])
    }
  })

  it('two equal acts that are both meant are two: the second is a new one as soon as the first has its answer', async () => {
    const { api, done } = office(['ok', 'ok', 'lost', 'ok', 'ok'])
    await press(api, '/payments', { amount: '10.00' })
    await press(api, '/payments', { amount: '10.00' })
    expect(done.size).toBe(2)
    await press(api, '/payments', { amount: '10.00' })
    later(5_000)
    await press(api, '/payments', { amount: '10.00' })
    expect(done.size).toBe(3)
    await press(api, '/payments', { amount: '10.00' })
    expect(done.size).toBe(4)
  })

  it('a window that was opened anew is a new act, though it says the same: its id was made when it opened', async () => {
    const { api, done } = office(['lost', 'ok'])
    const first = newIdempotencyKey()
    later(4_000)
    await press(api, '/stock/give', { metres: 5 }, first)
    later(10_000)
    const anew = newIdempotencyKey()
    later(4_000)
    await press(api, '/stock/give', { metres: 5 }, anew)
    expect([...done]).toEqual([first, anew])
    expect(said).toEqual([])
  })

  it('a window that stays open and takes a new id after every error has no will of its own: the same act; so has an id made by hand or out of a fresh one', async () => {
    const stays = office(['lost', 'ok'])
    await press(stays.api, '/notes')
    const afterTheError = newIdempotencyKey()
    later(30_000)
    await press(stays.api, '/notes', {}, afterTheError)
    expect(stays.done.size).toBe(1)
    const byHand = office(['lost', 'ok'])
    await press(byHand.api, '/notes', {}, globalThis.crypto.randomUUID())
    later(30_000)
    await press(byHand.api, '/notes', {}, globalThis.crypto.randomUUID())
    expect(byHand.done.size).toBe(1)
    // `<id>:file`: as old as its id.
    const parts = office(['lost', 'ok', 'lost', 'ok'])
    await press(parts.api, '/files', {}, `${newIdempotencyKey()}:file`)
    later(30_000)
    await press(parts.api, '/files', {}, `${newIdempotencyKey()}:file`)
    expect(parts.done.size).toBe(1)
    await press(parts.api, '/files', {}, `${newIdempotencyKey()}:file`)
    later(30_000)
    // Not in the breath after the lost answer: a window was opened, and that is a will.
    const willed = newIdempotencyKey()
    later(30_000)
    await press(parts.api, '/files', {}, `${willed}:file`)
    expect(parts.ids.at(-1)).toBe(`${willed}:file`)
  })

  it('is said once, when the answer is good, with the time of the first press; never of what no person pressed, nor when the page kept its id itself', async () => {
    const start = Date.now()
    const { api } = office(['lost', 'lost', 'ok', 'ok'])
    for (let i = 0; i < 3; i++) {
      await press(api, '/notes')
      later(60_000)
    }
    expect(said).toEqual([start])
    await press(api, '/notes')
    expect(said).toEqual([start])

    const quiet = office(['lost', 'ok', 'lost', 'ok', 'lost', 'ok', 'lost', 'ok'])
    for (const path of ['/notifications/read', `/calls/${ONE}/seen`]) for (let i = 0; i < 2; i++) await press(quiet.api, path)
    for (let i = 0; i < 2; i++) await quiet.api.post('/search', { body: {}, reread: true, idempotencyKey: newIdempotencyKey() }).catch(() => undefined)
    for (let i = 0; i < 2; i++) await send(quiet.api, 'PUT', '/draft', { words: 'made-up', version: 1 })
    const own = office(['lost', 'ok'])
    const kept = newIdempotencyKey()
    await press(own.api, '/notes', {}, kept)
    await press(own.api, '/notes', {}, kept)
    expect(said).toEqual([start])
  })

  it('a no is an answer: the next press has an id of its own. A no said before the server looked is none: the press is still open', async () => {
    for (const no of [400, 409, 422]) {
      const { api, ids } = office(['lost', no, 'ok'])
      for (let i = 0; i < 3; i++) await press(api, '/notes')
      expect([ids[0] === ids[1], ids[1] === ids[2]], String(no)).toEqual([true, false])
    }
    for (const no of [401, 403, 404, 408, 425, 429]) {
      const { api, done } = office(['lost', no, no, 'ok'])
      for (let i = 0; i < 4; i++) await press(api, '/notes')
      expect(done.size, String(no)).toBe(1)
      // Nothing was open: it was refused and is over.
      const first = office([no, 'ok'])
      for (let i = 0; i < 2; i++) await press(first.api, '/notes')
      expect(new Set(first.ids).size, String(no)).toBe(2)
    }
  })

  it('anything else that is said is another act: other words, another record, another company, another method, another question', async () => {
    const samePress = new SamePress()
    const a = office(['lost'], { samePress })
    await press(a.api, `/invoices/${ONE}/mail`, { to: 'x' })
    const first = a.ids[0]
    await press(a.api, `/invoices/${TWO}/mail`, { to: 'x' })
    await send(a.api, 'PUT', `/invoices/${TWO}/mail`, { to: 'x' })
    await a.api.post(`/invoices/${TWO}/mail`, { body: { to: 'x' }, query: { copy: true }, idempotencyKey: newIdempotencyKey() })
    const b = office([], { samePress, company: 'B' })
    await press(b.api, `/invoices/${ONE}/mail`, { to: 'x' })
    await press(a.api, `/invoices/${ONE}/mail`, { to: 'y' })
    expect([...a.ids.slice(1), ...b.ids]).not.toContain(first)
  })

  it('three rows alike, all lost: each keeps its own id, and the three are three', async () => {
    const { api, ids, done } = office(['lost', 'lost', 'lost'])
    await Promise.all([1, 2, 3].map(() => press(api, '/lines', { size: 'M' })))
    await Promise.all([1, 2, 3].map(() => press(api, '/lines', { size: 'M' })))
    expect(ids.slice(3).sort()).toEqual(ids.slice(0, 3).sort())
    expect(done.size).toBe(3)
    // Of several, a page that keeps its id itself gets that one.
    const own = office(['lost', 'lost'])
    const [k1, k2] = [newIdempotencyKey(), newIdempotencyKey()]
    await Promise.all([k1, k2].map((id) => press(own.api, '/lines', {}, id)))
    await press(own.api, '/lines', {}, k2)
    expect(own.ids).toEqual([k1, k2, k2])
  })

  it('another act on the same record went through since: what is pressed now is meant anew; an act elsewhere, or a no, changes nothing', async () => {
    const { api, done } = office(['lost', 'ok', 'ok'])
    for (const act of ['archive', 'restore', 'archive']) await press(api, `/styles/${ONE}/${act}`)
    expect(done.size).toBe(3)
    const other = office(['lost', 'ok', 409, 'ok'])
    await press(other.api, `/styles/${ONE}/archive`)
    await press(other.api, `/styles/${TWO}/restore`)
    await press(other.api, `/styles/${ONE}/restore`)
    await press(other.api, `/styles/${ONE}/archive`)
    expect(other.ids.at(-1)).toBe(other.ids[0])
  })

  it('a list that was changed there and back: an address with no id is a record too, when something is put there or taken away', async () => {
    for (const method of ['PUT', 'DELETE'] as const) {
      const { api, done } = office(['lost', 'ok', 'ok'])
      for (const order of [['a', 'b'], ['b', 'a'], ['a', 'b']]) await send(api, method, '/rules/order', { order, version: 3 })
      expect(done.size, method).toBe(3)
    }
  })

  it('a switch is simply set again: somebody may have turned it back since. What names its version is the same act, or its second try would be refused', async () => {
    for (const [method, path, body, acts] of [
      ['PUT', '/settings/portal', { on: true }, 2],
      ['PUT', '/settings/portal', { on: true, version: 3 }, 1],
      ['PUT', '/settings/portal', { on: true, settingsVersion: 3 }, 1],
      ['PUT', '/settings/portal?version=3', { on: true }, 1],
      ['PUT', '/notes/n-1', { words: 'the version of today' }, 2],
      ['PUT', '/lists/orders', { sortBy: 'version' }, 2],
      ['DELETE', `/pins/${ONE}`, {}, 1],
      ['POST', `/orders/${ONE}/confirm`, {}, 1],
    ] as const) {
      const { api, done } = office(['lost', 'ok'])
      for (let i = 0; i < 2; i++) await send(api, method, path, body)
      expect(done.size, `${method} ${path} ${JSON.stringify(body)}`).toBe(acts)
    }
    // Its own id is its own id.
    const own = office(['lost', 'ok'])
    const id = newIdempotencyKey()
    for (let i = 0; i < 2; i++) await send(own.api, 'PUT', '/settings/portal', { on: true }, id)
    expect(own.done.size).toBe(1)
  })

  it('after five minutes, or when somebody signs in or out, nothing is remembered; also not what was on its way then', async () => {
    const late = office(['lost', 'ok'])
    await press(late.api, '/notes')
    later(REMEMBERS_MS)
    await press(late.api, '/notes')
    expect(new Set(late.ids).size).toBe(2)
    for (const path of ['/auth/office/sign-out', '/auth/office/sign-in', '/auth/invitations/accept', '/portal/sign-out', '/portal/signin/code', '/portal/invitation/accept', '/portal/password/set', '/auth/office/password/reset']) {
      const left = office(['lost', 'ok', 'ok'])
      await press(left.api, '/notes')
      await left.api.post(path)
      await press(left.api, '/notes')
      expect(left.ids[2], path).not.toBe(left.ids[0])
    }
    const samePress = new SamePress()
    const one = { method: 'POST', path: '/notes', whole: 'w' }
    const onItsWay = samePress.of({ ...one, given: 'k1' })!
    samePress.of({ method: 'POST', path: '/auth/office/sign-out', whole: 'o', given: undefined })
    onItsWay.lost()
    expect(samePress.of({ ...one, given: 'k2' })!.key).toBe('k2')
    // "Confirm that it is you" is the same person: it forgets nothing.
    const stepUp = office(['lost', 'ok', 'ok'])
    await press(stepUp.api, '/notes')
    await stepUp.api.post('/auth/office/step-up')
    await press(stepUp.api, '/notes')
    expect(stepUp.ids[2]).toBe(stepUp.ids[0])
  })

  it('the office, the portal and the pages of a link say it at their foot, with the time, in the language of the page', () => {
    // The three places themselves: lib/file-refused/refused.vitest.test.ts.
    expect(readFileSync(new URL('../undo/place.tsx', import.meta.url), 'utf8')).toMatch(/onSamePress\(\(since\) => toast\(t\('samePress', \{ time: formatTime\(since, \{ locale \}\) \}\)/)
    expect(undoWordsFor('en', 'office')('samePress', { time: '10:00' })).toBe('At 10:00 you pressed and no clear answer came. That press and this one count as one. Do you want it a second time? Do it again.')
    expect(undoWordsFor('it', 'office')('samePress', { time: '10:00' })).toContain('Alle 10:00 hai premuto')
  })

  it('the id that goes out says nothing of when it was made', () => {
    expect(newIdempotencyKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('every client of the browser has it, one memory for all; the floor does not: its device goes from hand to hand', () => {
    const browser = readFileSync(new URL('./browser.ts', import.meta.url), 'utf8')
    expect(browser).toContain('const presses = new SamePress()')
    expect(browser).toContain('...(options.handedOn ? {} : { samePress: presses, readAgain: true, askDone: true })')
    expect(readFileSync(new URL('../../floor/FloorApp.tsx', import.meta.url), 'utf8')).toContain('browserApi({ handedOn: true })')
  })
})
