/** The connection to the server: when it is lost, how it comes back by itself, and that one slow page never raises the alarm. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConnection, DOUBT_MS, RETRY_SECONDS } from './connection'

type Probe = 'answers' | 'none'
function make(probes: Probe[]) {
  const asked: number[] = []
  const backs: number[] = []
  const probe = vi.fn(async (): Promise<Probe> => { asked.push(Date.now()); return probes.shift() ?? 'none' })
  const connection = createConnection({ probe, offline: () => false, onBack: () => { backs.push(Date.now()) } })
  return { connection, probe, asked, backs }
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-24T18:00:00Z')) })
afterEach(() => { vi.useRealTimers() })
const settle = () => vi.advanceTimersByTimeAsync(DOUBT_MS)

describe('the connection', () => {
  it('🔴 one call without an answer is only a doubt: when the server answers the question after it, nobody hears of it', async () => {
    const { connection, probe } = make(['answers'])
    connection.note('doubt')
    await settle()
    expect(probe).toHaveBeenCalledTimes(1)
    expect(connection.state().lost).toBeNull()
  })
  it('🔴 a page that is left breaks off its calls: nobody is asked in its last moment', async () => {
    const { connection, probe } = make(['answers'])
    connection.note('doubt')
    await vi.advanceTimersByTimeAsync(DOUBT_MS - 1)
    expect(probe).not.toHaveBeenCalled()
  })
  it('another call that is answered takes the doubt away: no question at all', async () => {
    const { connection, probe } = make([])
    connection.note('doubt'); connection.note('good')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(probe).not.toHaveBeenCalled()
    connection.note('doubt')
    await settle()
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('🔴 lost: says since when the page is old, counts down, asks again by itself, and is back without a press', async () => {
    const { connection, backs } = make(['none', 'none', 'answers'])
    connection.note('good')
    const seen = Date.now()
    vi.setSystemTime(Date.now() + 60_000)
    connection.note('doubt')
    await settle()
    expect(connection.state().lost).toMatchObject({ lastGood: seen, trying: false, nextAt: Date.now() + RETRY_SECONDS[0] * 1000 })
    await vi.advanceTimersByTimeAsync(RETRY_SECONDS[0] * 1000)
    expect(connection.state().lost).toMatchObject({ nextAt: Date.now() + RETRY_SECONDS[1] * 1000 })
    expect(backs).toEqual([])
    await vi.advanceTimersByTimeAsync(RETRY_SECONDS[1] * 1000)
    expect(connection.state()).toMatchObject({ lost: null, backAt: Date.now() })
    expect(backs).toHaveLength(1)
  })
  it('🔴 "Try now" asks at once, and only once when it is pressed twice', async () => {
    const { connection, probe } = make(['none', 'answers'])
    connection.lose()
    expect(connection.state().lost).not.toBeNull()
    connection.tryNow(); connection.tryNow()
    await settle()
    expect(probe).toHaveBeenCalledTimes(1)
    connection.tryNow()
    await settle()
    expect(connection.state().lost).toBeNull()
    // The timer of the countdown is gone with it.
    await vi.advanceTimersByTimeAsync(120_000)
    expect(probe).toHaveBeenCalledTimes(2)
  })
  it('the pauses grow and then stay: a server that starts slowly is not asked every second', async () => {
    const { connection, asked } = make([])
    connection.lose()
    await vi.advanceTimersByTimeAsync(200_000)
    const gaps = asked.map((at, i) => (at - (asked[i - 1] ?? asked[0])) / 1000).slice(1)
    expect(gaps.slice(0, 3)).toEqual(RETRY_SECONDS.slice(1, 4))
    expect(new Set(gaps.slice(RETRY_SECONDS.length)).size).toBe(1)
  })
  it('many calls that fail at once ask one question; a doubt while it is lost asks none', async () => {
    const { connection, probe } = make(['none'])
    for (let i = 0; i < 20; i++) connection.note('doubt')
    await settle()
    for (let i = 0; i < 20; i++) connection.note('doubt')
    await settle()
    expect(probe).toHaveBeenCalledTimes(1)
  })
  it('🔴 a call that answers while it is lost brings the good news early', async () => {
    const { connection, probe } = make(['none', 'answers'])
    connection.note('doubt')
    await settle()
    connection.note('good')
    await settle()
    expect(probe).toHaveBeenCalledTimes(2)
    expect(connection.state().lost).toBeNull()
  })
  it('tells who listens, and only when something changed', async () => {
    const { connection } = make(['none'])
    const heard = vi.fn()
    const stop = connection.subscribe(heard)
    connection.note('good'); connection.note('good')
    expect(heard).not.toHaveBeenCalled()
    const before = connection.state()
    connection.note('doubt')
    await settle()
    expect(heard).toHaveBeenCalled()
    expect(connection.state()).not.toBe(before)
    stop()
  })
})
