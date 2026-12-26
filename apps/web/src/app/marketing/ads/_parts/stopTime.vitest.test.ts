import { afterEach, describe, expect, it, vi } from 'vitest'
import { stopChange } from './stopChange'
import { AT_ONCE, HELD, secondsLeft, stopAtOf, stopSays, waitWords, wayBackSays } from './stopTime'

const NOW = Date.parse('2026-05-10T12:00:00Z')

describe('the 20 seconds of a change by hand', () => {
  it('asks the server for them in one word; a stop asks for none', () => { expect([HELD, AT_ONCE]).toEqual([{ stopWindow: 'person' }, { applyImmediately: true }]) })
  it('says a time in words', () => { expect([waitWords(1), waitWords(20), waitWords(300)]).toEqual(['1 second', '20 seconds', '5 minutes']) })
  it('takes the time from the answer; a clock that differs gets the whole wait; no time: it went at once', () => {
    expect(stopAtOf('2026-05-10T12:00:14Z', NOW)).toBe(NOW + 14_000)
    expect([stopAtOf('2026-05-10T11:58:00Z', NOW), stopAtOf('2026-05-10T12:09:00Z', NOW)]).toEqual([NOW + 20_000, NOW + 20_000])
    expect([stopAtOf(null, NOW), stopAtOf(undefined, NOW)]).toEqual([undefined, undefined])
    expect([secondsLeft(NOW + 13_200, NOW), secondsLeft(NOW - 1, NOW)]).toEqual([14, 0])
  })
  it('says what can still be stopped, then that it is over, then how long it can go back', () => {
    const q = (s: number) => ({ queueId: String(s), stopAt: NOW + s * 1000 })
    expect([stopSays(1, 1), stopSays(2, 9, 3)]).toEqual(['You can stop it for 1 second.', 'You can stop 2 of them for 9 seconds.'])
    expect(wayBackSays([q(12), q(7)], 2, NOW)).toBe('You can stop them for 12 seconds.')
    expect(wayBackSays([q(12)], 3, NOW)).toBe('You can stop 1 of them for 12 seconds.')
    expect(wayBackSays([q(-1)], 1, NOW)).toBe('The time to stop it is over. You can take it back for 24 hours.')
    expect(wayBackSays([], 2, NOW)).toBe('You can take them back for 24 hours.')
  })
})

describe('Stop', () => {
  const asked: Array<[string, string | undefined]> = []
  afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })
  const stub = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { asked.push([String(u).replace(/^.*\/api\//, ''), i?.method]); return new Response(JSON.stringify(body), { status }) }))
  it('takes the change out of the queue', async () => {
    stub(200, { ok: true, error: null, restored: ['bid'] })
    expect(await stopChange('q 1')).toEqual({ ok: true, sent: false, words: 'Stopped. Nothing was sent' })
    expect(asked).toEqual([['advertising/mutations/q%201', 'DELETE']])
  })
  it('too late: says it in the words of the server, and never that it was stopped', async () => {
    stub(409, { ok: false, error: 'not_pending:SUCCESS', alreadySent: true, reason: 'Already sent: Amazon has it. Take it back instead.' })
    expect(await stopChange('q1')).toEqual({ ok: false, sent: true, words: 'Already sent: Amazon has it. Take it back instead.' })
  })
  it('no answer is no stop', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await stopChange('q1')).toEqual({ ok: false, sent: false, again: true, words: 'Not stopped: no answer from Nexus. Press Stop again' })
    // The server could not decide it either: the button stays.
    stub(503, { ok: false, error: 'not_saved' })
    expect(await stopChange('q1')).toMatchObject({ ok: false, sent: false, again: true })
  })
})
