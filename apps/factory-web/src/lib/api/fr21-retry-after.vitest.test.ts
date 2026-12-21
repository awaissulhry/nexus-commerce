import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as styles from '../../areas/products/styles/problems'
import { createApiClient } from './client'
import { apiErrorFrom } from './errors'
import { LIMITED_RETRY_MAX_MS, LIMITED_RETRY_MS, readOnceMore, RETRY_SPREAD_MS, spreadLater } from './read-once-more'

/**
 * FR-10 (fix round 2026-12-21, R2 #10; P2 hard review: "Do not touch client.ts. Move readOnceMore to lib/api/ and use it in the office
 * order page's part reads only") — a 429 burst on the office order page (Production lost "No basket yet", Money's parts failed) gets ONE
 * quiet retry per PART read, never a retry in the shared client: link pages sit behind per-link limits, a server render must not wait,
 * and a page's whole burst retried at once is a second burst. Written, not run (Owner rule: checks at the end).
 */

const limited = (retryAfter: string | null) =>
  apiErrorFrom(429, { error: { code: 'rate_limited', message: 'Too many requests.' } }, { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) })

/** A read that answers each entry in turn: an error is thrown, anything else is the answer. */
function reader(answers: unknown[]) {
  let at = 0
  const read = vi.fn(async () => {
    const answer = answers[Math.min(at, answers.length - 1)]
    at += 1
    if (answer instanceof Error) throw answer
    return answer
  })
  return read
}

/** A `later` that keeps the wait asked and runs on demand. */
function clock() {
  const waits: number[] = []
  const runs: Array<() => void> = []
  return { waits, later: (run: () => void, ms: number) => void (waits.push(ms), runs.push(run)), tick: () => runs.splice(0).forEach((run) => run()) }
}

/** Every promise job of the read so far has run (real timers). */
const flush = () => new Promise<void>((done) => setTimeout(done, 0))

afterEach(() => {
  vi.useRealTimers()
})

describe('FR-10 R2 #10 — readOnceMore is the ONE rule, now in lib/api', () => {
  it('the Styles screens read the very same function and numbers (moved, not copied)', () => {
    expect(styles.readOnceMore).toBe(readOnceMore)
    expect(styles.LIMITED_RETRY_MS).toBe(LIMITED_RETRY_MS)
    expect(styles.LIMITED_RETRY_MAX_MS).toBe(LIMITED_RETRY_MAX_MS)
    expect(readFileSync(new URL('../../areas/products/styles/problems.ts', import.meta.url), 'utf8')).not.toContain('export function readOnceMore')
  })

  it('a 429 with Retry-After 1 → waits 1 s, asks once more, the answer comes', async () => {
    const read = reader([limited('1'), 'baskets'])
    const time = clock()
    const answer = readOnceMore(read, () => true, time.later)
    await flush()
    expect(time.waits).toEqual([1000])
    expect(read).toHaveBeenCalledTimes(1)
    time.tick()
    await expect(answer).resolves.toBe('baskets')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('no Retry-After: ~2 s; a second 429 goes to the part as it is (its "Couldn\'t load · Try again")', async () => {
    const read = reader([limited(null), limited(null)])
    const time = clock()
    const answer = readOnceMore(read, () => true, time.later)
    await flush()
    expect(time.waits).toEqual([LIMITED_RETRY_MS])
    time.tick()
    await expect(answer).rejects.toMatchObject({ kind: 'rate_limited' })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('any other error is never retried; a wait longer than the cap is not waited for quietly', async () => {
    const down = reader([apiErrorFrom(503, { error: { code: 'unavailable', message: 'Down.' } }), 'never'])
    const time = clock()
    await expect(readOnceMore(down, () => true, time.later)).rejects.toMatchObject({ kind: 'unavailable' })
    expect(down).toHaveBeenCalledTimes(1)
    const long = reader([limited('45'), 'never'])
    await expect(readOnceMore(long, () => true, time.later)).rejects.toMatchObject({ kind: 'rate_limited', retryAfterMs: 45_000 })
    expect(long).toHaveBeenCalledTimes(1)
    expect(time.waits).toEqual([])
  })

  it('a part no longer wanted when the wait ends (a newer read, the page left) is not asked again', async () => {
    const read = reader([limited('1'), 'old'])
    const time = clock()
    let wanted = true
    void readOnceMore(read, () => wanted, time.later)
    await flush()
    wanted = false
    time.tick()
    await flush()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('spreadLater: the answer\'s wait plus a share of the spread — a burst\'s parts come back each at its own moment', () => {
    vi.useFakeTimers()
    const ran: string[] = []
    spreadLater(RETRY_SPREAD_MS, () => 0)(() => ran.push('first'), 1000)
    spreadLater(RETRY_SPREAD_MS, () => 1)(() => ran.push('last'), 1000)
    spreadLater(RETRY_SPREAD_MS, () => 7)(() => ran.push('capped'), 1000) // a share above 1 counts as 1
    vi.advanceTimersByTime(1000)
    expect(ran).toEqual(['first'])
    vi.advanceTimersByTime(RETRY_SPREAD_MS)
    expect(ran).toEqual(['first', 'last', 'capped'])
    expect(RETRY_SPREAD_MS).toBeLessThanOrEqual(1000)
  })
})

describe('FR-10 R2 #10 — the shared client is NOT changed: it asks once and says 429 at once', () => {
  const answer429 = () => new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests.' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '1' } })

  it('a GET and a POST answered 429: ONE fetch each, the error at once (no wait, no second ask)', async () => {
    const fetch = vi.fn(async () => answer429())
    const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, csrfToken: () => 'csrf-1' })
    await expect(api.get('/link/tracking')).rejects.toMatchObject({ kind: 'rate_limited', retryAfterMs: 1000 })
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(api.post('/sales/orders/x/notes', { body: {} })).rejects.toMatchObject({ kind: 'rate_limited' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('client.ts never imports the part retry', () => {
    const client = readFileSync(new URL('./client.ts', import.meta.url), 'utf8')
    expect(client).not.toContain('read-once-more')
    expect(client).not.toContain('readOnceMore')
  })
})
