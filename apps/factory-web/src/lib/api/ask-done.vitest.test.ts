import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ARRIVED_PATH, ARRIVED_WORDS } from '@nexus/factory-domain/core/errors'
import { ASK_AT_MOST_MS, ASK_DONE_MS, ASKED_AGAIN_HEADER, isOurs, onArrived } from './ask-done'
import { createApiClient, newIdempotencyKey, requestHeaders, type ApiClient, type HttpMethod } from './client'
import { onSamePress, SamePress } from './same-press'

/** The answer of an act was lost: the program asks the server once whether it was done. The server here does what apps/factory-api core/only-tell.ts does. Made-up data. */

type Way = 'ok' | 'lost' | 'cut' | 'web' | 'fell over' | 'never' | 'busy' | 'swallowed' | 'hotel' | 'arrived' | number

function office(ways: Way[], options: { readonly askDone?: boolean } = { askDone: true }) {
  /** What was asked for: the id, and whether the program asked. */
  const heard: { id: string | null; asks: boolean; method: string }[] = []
  const done = new Map<string, string>()
  const fetch = (async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const id = headers.get('idempotency-key')
    const asks = headers.has(ASKED_AGAIN_HEADER)
    heard.push({ id, asks, method: init.method ?? 'GET' })
    const way = ways.shift() ?? 'ok'
    const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status })
    if (way === 'never') throw new TypeError('network')
    if (way === 'swallowed') return new Promise<Response>(() => undefined)
    if (way === 'hotel') return new Response('<html>Welcome! Please sign in.</html>', { status: 200 })
    if (way === 'arrived') return json({ error: { code: 'invalid_state', message: ARRIVED_WORDS.en, words: ARRIVED_WORDS, requestId: 'r', issues: [{ path: ARRIVED_PATH, message: ARRIVED_WORDS.en, words: ARRIVED_WORDS }] } }, 409)
    if (way === 'busy') return json({ error: { code: 'not_ready', message: 'The factory is busy.' } }, 503)
    if (typeof way === 'number') return json({ error: { code: 'conflict', message: 'made-up' } }, way)
    // With the sign it tells and never acts.
    if (asks && !done.has(id ?? '')) return json({ error: { code: 'not_ready', message: 'It is not known whether this was done.' } }, 425)
    const answer = done.get(id ?? '') ?? `act ${done.size + 1}`
    done.set(id ?? `none-${done.size}`, answer)
    if (way === 'lost') throw new TypeError('network')
    if (way === 'cut') return new Response(new ReadableStream({ start: (stream) => stream.error(new Error('cut')) }), { status: 201 })
    if (way === 'web') return json({ error: { code: 'internal_error', message: 'The factory API could not be reached.' } }, 502)
    if (way === 'fell over') return json({ error: { code: 'internal_error', message: 'Something went wrong.' } }, 500)
    return json({ answer }, 201)
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, samePress: new SamePress(), readAgain: true, ...options }), heard, done }
}
const act = (api: ApiClient, options: { readonly method?: HttpMethod; readonly path?: string; readonly id?: string | null; readonly signal?: AbortSignal; readonly more?: object } = {}) =>
  api.request<{ answer: string }>(options.method ?? 'POST', options.path ?? '/credit-notes', { body: { amount: '10.00' }, ...(options.id === null ? {} : { idempotencyKey: options.id ?? newIdempotencyKey() }), ...(options.signal ? { signal: options.signal } : {}), ...options.more }).then((body) => body.answer, (error: { kind?: string; name?: string }) => error.kind ?? error.name)
const end = async <T>(told: Promise<T>) => {
  await vi.advanceTimersByTimeAsync(10_000)
  return told
}

let said = 0
let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  said = 0
  stop = onSamePress(() => void (said += 1))
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('did you do it?', () => {
  it('it was done, and only the answer was lost: the page gets it a second later, as if nothing had been. One press, one act', async () => {
    for (const way of ['lost', 'cut', 'web', 'fell over'] as const) {
      const { api, heard, done } = office([way])
      const told = act(api)
      await vi.advanceTimersByTimeAsync(ASK_DONE_MS - 1)
      expect(heard, way).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect([await told, done.size], way).toEqual(['act 1', 1])
      expect([heard[0]!.id === heard[1]!.id, heard.map((one) => one.asks)], way).toEqual([true, [false, true]])
      // Another one just like it is meant: a new act. And nothing is said of "the same press": nobody pressed twice.
      expect([await end(act(api)), done.size, said], way).toEqual(['act 2', 2, 0])
    }
  })

  it('it never arrived: nothing is done by itself, the page says so, and the person’s own press does it, under the same id and without the sign', async () => {
    const { api, heard, done } = office(['never'])
    expect([await end(act(api)), done.size]).toEqual(['unavailable', 0])
    expect([await end(act(api)), done.size]).toEqual(['act 1', 1])
    expect([new Set(heard.map((one) => one.id)).size, heard.map((one) => one.asks)]).toEqual([1, [false, true, false]])
  })

  it('it asks once; no answer, a no and "not known" are all the same: nobody knows', async () => {
    for (const way of ['lost', 'cut', 'web', 401, 403, 404, 409, 422, 429, 500, 'busy'] as const) {
      const { api, heard, done } = office(['lost', way])
      expect([await end(act(api)), heard.length, done.size], String(way)).toEqual(['unavailable', 2, 1])
      expect([await end(act(api)), done.size], String(way)).toEqual(['act 1', 1])
    }
    // What the page was told first stays what it is told.
    const fell = office(['fell over', 500])
    expect(await end(act(fell.api))).toBe('internal')
  })

  it('whoever presses again in that second presses the same', async () => {
    const { api, heard, done } = office(['lost'])
    const first = act(api)
    await vi.advanceTimersByTimeAsync(300)
    expect([await act(api), await end(first), done.size]).toEqual(['act 1', 'act 1', 1])
    expect(new Set(heard.map((one) => one.id)).size).toBe(1)
    expect([await end(act(api)), done.size]).toEqual(['act 2', 2])
  })

  it('a page that takes a new id after every error hears of the loss only now: its next press is the same press all the same', async () => {
    // The question was lost too; the server does not know yet, for the first is still at work; nobody answered at all.
    for (const way of ['lost', 425, 'swallowed'] as const) {
      const { api, done } = office(['lost', way])
      let id = newIdempotencyKey()
      const page = () => api.request('POST', '/reminders', { body: { to: 'made-up' }, idempotencyKey: id }).then(() => 'there', () => (id = newIdempotencyKey()) && 'try again')
      expect(await end(page()), String(way)).toBe('try again')
      await vi.advanceTimersByTimeAsync(3_000)
      expect([await end(page()), done.size], String(way)).toEqual(['there', 1])
    }
  })

  it('who pressed in that second has the answer: a question that finds nothing after it does not bring the loss back', async () => {
    const { api, done } = office(['lost', 'ok', 'lost'])
    const first = act(api)
    await vi.advanceTimersByTimeAsync(300)
    expect(await act(api)).toBe('act 1')
    await end(first)
    expect([await end(act(api)), done.size]).toEqual(['act 2', 2])
  })

  it('pressed once more while the page waits, on the second try too: the id that the page gave then is known as well as the one it went under', async () => {
    const { api, done } = office(['lost', 'lost', 'lost', 'ok'])
    let id = newIdempotencyKey()
    const press = () => api.request('POST', '/reminders', { body: { to: 'made-up' }, idempotencyKey: id }).then(() => 'there', () => (id = newIdempotencyKey()) && 'try again')
    expect(await end(press())).toBe('try again')
    await vi.advanceTimersByTimeAsync(4_000)
    const waits = press()
    await vi.advanceTimersByTimeAsync(300)
    expect(await press()).toBe('there')
    await end(waits)
    expect(done.size).toBe(1)
  })

  it('the question waits five seconds at most: the person reads something, on a network that swallows everything too', async () => {
    const { api } = office(['lost', 'swallowed'])
    let read = ''
    void act(api).then((words) => (read = String(words)))
    await vi.advanceTimersByTimeAsync(ASK_DONE_MS + ASK_AT_MOST_MS - 1)
    expect(read).toBe('')
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toBe('unavailable')
  })

  it('a "200" that is not the server’s says nothing: the sign-in page of a hotel, for the press and for the question', async () => {
    const press = office(['hotel'])
    expect([await end(act(press.api)), press.done.size, press.heard.length]).toEqual(['contract', 0, 2])
    expect([await end(act(press.api)), new Set(press.heard.map((one) => one.id)).size]).toEqual(['act 1', 1])
    const question = office(['lost', 'hotel'])
    expect(await end(act(question.api))).toBe('unavailable')
    expect([await end(act(question.api)), question.done.size]).toEqual(['act 1', 1])
    expect(['', '{"a":1}', 'null', '<html>', 'OK'].map(isOurs)).toEqual([true, true, true, false, false])
  })

  it('one id for two different acts side by side: the good answer of one takes nothing from the other', async () => {
    const samePress = new SamePress()
    const one = { method: 'POST', path: '/a', whole: 'a', given: 'made-up-id' }
    const lost = samePress.of(one)!
    lost.lost()
    samePress.of({ ...one, path: '/b', whole: 'b' })!.answered(201)
    expect(samePress.of({ ...one, given: undefined as never })).toBeNull()
    expect(samePress.of({ ...one, given: 'another-id' })!.key).toBe('made-up-id')
  })

  it('it arrived, and its answer can not be given again: the page says so at its foot, once, and its own code hears a no by the state. Pressed again it is the same press', async () => {
    const heard: unknown[] = []
    const stop = onArrived((words) => heard.push(words))
    const { api, done, heard: sent } = office(['lost', 'arrived', 'lost', 409])
    // Its own code hears the no with the server's sentence, and no issue: a page lists issues as what is still to be put right.
    const error = await end(api.request('POST', '/credit-notes', { body: { amount: '10.00' }, idempotencyKey: newIdempotencyKey() }).catch((no: unknown) => no))
    expect([error, done.size, heard]).toMatchObject([{ kind: 'conflict', status: 409, message: ARRIVED_WORDS.en, issues: [] }, 1, [ARRIVED_WORDS]])
    // A no in other words is not that: the first loss stays the page's answer.
    expect([await end(act(api)), done.size, heard.length, new Set(sent.map((one) => one.id)).size]).toEqual(['unavailable', 1, 1, 1])
    stop()
    await end(act(office(['lost', 'arrived']).api))
    expect(heard).toHaveLength(1)
    const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
    expect(source('lib/undo/place.tsx')).toContain('onArrived(')
  })

  it('nothing is asked after an answer in words, for a question, for what has no id, for a way in or out, without a network, and by a client that was not told to', async () => {
    const one = async (ways: Way[], options: Parameters<typeof act>[1] = {}, client?: { readonly askDone?: boolean }) => {
      const { api, heard } = office(ways, client)
      await end(act(api, options))
      return heard.filter((request) => request.asks).length
    }
    for (const way of [400, 401, 403, 404, 409, 422, 429, 'busy', 'ok'] as const) expect(await one([way]), String(way)).toBe(0)
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) expect(await one(['lost'], { method }), method).toBe(1)
    expect(await one(['lost'], { method: 'GET' })).toBe(0)
    expect(await one(['lost', 'lost', 'lost'], { more: { reread: true } })).toBe(0)
    expect(await one(['lost'], { more: { keepalive: true } })).toBe(0)
    expect(await one(['lost'], { id: null })).toBe(0)
    for (const path of ['/auth/office/sign-in', '/portal/signin/code', '/auth/invitations/accept']) expect(await one(['lost'], { path }), path).toBe(0)
    // The floor: it has to know at once, and it keeps its presses itself.
    expect(await one(['lost'], {}, {})).toBe(0)
    vi.stubGlobal('navigator', { onLine: false })
    expect(await one(['lost'])).toBe(0)
  })

  it('a page that was left asks nothing', async () => {
    const leaves = new AbortController()
    const { api, heard } = office(['lost'])
    const told = act(api, { signal: leaves.signal })
    await vi.advanceTimersByTimeAsync(200)
    leaves.abort()
    expect([await end(told), heard.length]).toEqual(['unavailable', 1])
  })

  it('a press never carries the sign, whatever a page writes into its headers', async () => {
    const { api, heard } = office([])
    await end(act(api, { more: { headers: { [ASKED_AGAIN_HEADER]: '1', 'X-Asked-Again': '1', 'x-made-up': 'yes' } } }))
    expect(heard).toMatchObject([{ asks: false }])
    const headers = requestHeaders({ baseUrl: '/api' }, 'POST', { headers: { [ASKED_AGAIN_HEADER]: '1', 'x-made-up': 'yes' } })
    expect([headers.has(ASKED_AGAIN_HEADER), headers.get('x-made-up')]).toEqual([false, 'yes'])
    // The server reads the very same sign.
    expect(readFileSync(new URL('../../../../factory-api/src/core/only-tell-hook.ts', import.meta.url), 'utf8')).toContain(`ASKED_AGAIN_HEADER = '${ASKED_AGAIN_HEADER}'`)
  })
})
