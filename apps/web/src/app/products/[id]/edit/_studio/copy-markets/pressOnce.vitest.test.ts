import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pressOnce } from './pressOnce'

const asked: Array<{ key: string | null; body: string }> = []
let answers: Array<() => Response>
beforeEach(() => { vi.useFakeTimers(); asked.length = 0; vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => { asked.push({ key: new Headers(init.headers).get('Idempotency-Key'), body: String(init.body) }); return answers.shift()!() }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const lost = () => { throw new TypeError('network') }, json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const running = json(409, { error: 'The same request is still running. Wait for its result before sending it again.' })

it('🔴 an answer that was lost is asked again with the same key, until the server says what it did', async () => {
  answers = [lost, running, json(200, { undo: ['line'] })]
  const press = pressOnce('/copy/p/do', { a: 1 })
  await vi.runAllTimersAsync()
  expect((await press).data).toEqual({ undo: ['line'] })
  expect([asked.length, new Set(asked.map((x) => x.key)).size, asked[0].key?.length]).toEqual([3, 1, 36])
})
it('🔴 without any answer it ends, and the next press of the same thing takes the same key; another press takes a new one', async () => {
  answers = [lost, lost, lost, lost, json(200, { ok: 1 }), json(200, { ok: 2 })]
  const first = pressOnce('/copy/p/do', { a: 2 })
  await vi.runAllTimersAsync()
  expect(await first).toMatchObject({ data: null, status: 0 })
  expect((await pressOnce('/copy/p/do', { a: 2 })).data).toEqual({ ok: 1 })
  expect(new Set(asked.map((x) => x.key)).size).toBe(1)
  await pressOnce('/copy/p/do', { a: 2 })
  expect(new Set(asked.map((x) => x.key)).size).toBe(2)
})
it('a refusal is an answer: nothing is asked again', async () => {
  answers = [json(409, { error: 'This value changed while you looked. Look again.' })]
  expect(await pressOnce('/copy/p/do', { a: 3 })).toMatchObject({ data: null, error: 'This value changed while you looked. Look again.' })
  expect(asked.length).toBe(1)
})
