/** Every press on a keyed route of Pricing and the Calendar carries its key, and a lost answer is asked for again with the same one. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { at, command, saveLimits, undoLeft } from './api'

const APP = join(__dirname, '..', '..')
const KEYED = /\bsend(?:<[^(]*>)?\('POST', (?:at\([`'](?:\/prices[`']|\/prices\/send-again|\/changes\/|\/sales[`']|\/sales\/[^`']*\/(?:end|undo-end|put-back)|\/sales\/leftovers|\/planned|\/auto\/rules[`']|\/auto\/suggestions\/use)|'\/calendar\/entries'|EVENTS)[^\n]*/g
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('no page sends a keyed route without a key', () => {
  const bare = ['pricing', 'marketing/calendar'].flatMap((dir) => (readdirSync(join(APP, dir), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.includes('.vitest.')).flatMap((f) => (readFileSync(join(APP, dir, f), 'utf8').match(KEYED) ?? []).filter((call) => !call.includes('command.current')).map((call) => `${dir}/${f}: ${call.slice(0, 90)}`)))
  expect(bare).toEqual([])
})
it('🔴 a lost answer: the same key goes again; the next press has its own', async () => {
  vi.useFakeTimers()
  const keys: Array<string | null> = [], answers: Array<Response | Error> = [new TypeError('Failed to fetch'), Response.json({ ok: 1 }), Response.json({ ok: 2 })]
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => { keys.push(new Headers(init.headers).get('Idempotency-Key')); const a = answers.shift()!; if (a instanceof Error) throw a; return a }))
  const first = command('POST', at('/planned/end'), { ids: ['a'] })
  await vi.runAllTimersAsync()
  expect((await first).data).toEqual({ ok: 1 })
  expect((await command('POST', at('/planned/end'), { ids: ['a'] })).data).toEqual({ ok: 2 })
  expect(keys[0]).toBeTruthy()
  expect([keys[1] === keys[0], keys[2] === keys[0]]).toEqual([true, false])
})
it('🔴 a master price that the server refuses is not "saved": its words come with a 200', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, updated: 1, errors: [{ id: 'b', field: 'basePrice', error: 'Not changed: 1.00 is below its pricing floor of 20.59.' }] })))
  expect((await saveLimits(['a', 'b'].map((id) => ({ id, field: 'basePrice' as const, value: 1 })))).data).toEqual({ refused: [{ id: 'b', words: 'Not changed: 1.00 is below its pricing floor of 20.59.' }] })
})
it('🔴 an Undo that could not take back every price says which one stays and why', () => {
  const left = (sku: string) => ({ listingId: sku, sku, where: 'Amazon Italy', words: 'It is €99.00 now: somebody changed it after you.' })
  expect(undoLeft({ back: 3, left: [] })).toBeNull()
  expect(undoLeft({ back: 0, left: [left('A')] })).toBe('It is €99.00 now: somebody changed it after you.')
  expect(undoLeft({ back: 2, left: [left('A')] })).toBe('1 of 3 stays as it is. A on Amazon Italy: It is €99.00 now: somebody changed it after you.')
  expect(undoLeft({ back: 1, left: [left('A'), left('B')] })).toBe('2 of 3 stay as they are. A on Amazon Italy: It is €99.00 now: somebody changed it after you. And 1 more.')
})
