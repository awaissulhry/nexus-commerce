import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AT_MOST_MS, isOwnQuestion, QUIET_MS, takeTurns, waitsForItsTurn, wholeOf } from './turn'

describe('a look ahead waits for its turn', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  let reading = false
  const make = () => takeTurns({ now: () => Date.now(), reads: () => reading, later: (work, wait) => setTimeout(work, wait) })
  const heard = (turn: Promise<void>) => {
    const seen = { came: false }
    void turn.then(() => (seen.came = true))
    return seen
  }

  it('until what the page asked for is here, and a moment more', async () => {
    const turns = make()
    let answer = () => undefined as void
    turns.asked(new Promise<void>((done) => (answer = done)))
    const look = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(2_000)
    expect(look.came).toBe(false)
    answer()
    await vi.advanceTimersByTimeAsync(QUIET_MS - 100)
    expect(look.came).toBe(false)
    // The answer led to the next question.
    turns.asked(Promise.reject(new Error('no network')))
    await vi.advanceTimersByTimeAsync(QUIET_MS - 100)
    expect(look.came).toBe(false)
    await vi.advanceTimersByTimeAsync(300)
    expect(look.came).toBe(true)
  })
  it('until the page says no more that it reads', async () => {
    reading = true
    const look = heard(make().comes())
    await vi.advanceTimersByTimeAsync(3_000)
    expect(look.came).toBe(false)
    reading = false
    await vi.advanceTimersByTimeAsync(200)
    expect(look.came).toBe(true)
  })
  it('not for ever: a page that always asks keeps its links quick', async () => {
    const turns = make()
    turns.asked(new Promise(() => undefined))
    const look = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(AT_MOST_MS + 200)
    expect(look.came).toBe(true)
  })
  it('after one full wait everybody goes freely, until the page is quiet again', async () => {
    const turns = make()
    let answer = () => undefined as void
    turns.asked(new Promise<void>((done) => (answer = done)))
    void turns.comes()
    await vi.advanceTimersByTimeAsync(AT_MOST_MS + 200)
    const next = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(0)
    expect(next.came).toBe(true)
    answer()
    await vi.advanceTimersByTimeAsync(QUIET_MS + 100)
    await turns.comes()
    // Another page asks its own.
    turns.asked(new Promise(() => undefined))
    const again = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(1_000)
    expect(again.came).toBe(false)
  })
  it('… and takes that back by itself: the looks ahead of the next page wait, though nobody asked in the quiet moment', async () => {
    const turns = make()
    let answer = () => undefined as void
    turns.asked(new Promise<void>((done) => (answer = done)))
    void turns.comes()
    await vi.advanceTimersByTimeAsync(AT_MOST_MS + 200)
    answer()
    await vi.advanceTimersByTimeAsync(60_000)
    turns.asked(new Promise(() => undefined))
    const next = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(1_000)
    expect(next.came).toBe(false)
  })
  it('the two pages for a person who is hurt never wait', () => {
    expect(['/floor/help', '/floor/help?from=B-1', '/floor/incident', '/floor/incident/new'].map(waitsForItsTurn)).toEqual([false, false, false, false])
    expect(['/floor', '/floor/helper', '/w/SCA/floor/help', '/floor/board'].map(waitsForItsTurn)).toEqual([true, true, true, true])
  })
  it('on a page that stands it goes at once', async () => {
    const turns = make()
    await vi.advanceTimersByTimeAsync(QUIET_MS)
    const look = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(0)
    expect(look.came).toBe(true)
    // And the looks ahead of the next page wait all the same.
    turns.asked(new Promise(() => undefined))
    const next = heard(turns.comes())
    await vi.advanceTimersByTimeAsync(1_000)
    expect(next.came).toBe(false)
  })
  it('an answer is here when all of it is, and who asked still reads it; live news count until they begin', async () => {
    let more: ReadableStreamDefaultController<Uint8Array>
    const slow = new Response(new ReadableStream<Uint8Array>({ start: (control) => void (more = control) }), { headers: { 'content-type': 'application/json; charset=utf-8' } })
    let whole = false
    void wholeOf(slow)!.then(() => (whole = true))
    more!.enqueue(new TextEncoder().encode('{"rows":'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(whole).toBe(false)
    more!.enqueue(new TextEncoder().encode('[1]}'))
    more!.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(whole).toBe(true)
    expect(await slow.json()).toEqual({ rows: [1] })
    expect(wholeOf(new Response('data: 1', { headers: { 'content-type': 'text/event-stream' } }))).toBeUndefined()
  })
  it('the page’s own questions are its data and its words', () => {
    expect(['/api/home/today', '/words/1/en/today.json'].map(isOwnQuestion)).toEqual([true, true])
    expect(['/w/SCA/sales', '/_next/static/chunks/a.js', '/floor/version'].map(isOwnQuestion)).toEqual([false, false, false])
  })
})
