import { describe, expect, it } from 'vitest'
import { askAgainWhileBusy, BUSY_WAITS_MS } from './ask-again'
import { ApiError } from './errors'

const busy = (status = 503, retryAfterMs: number | null = null) => new ApiError(status === 429 ? 'rate_limited' : 'unavailable', status, 'not_ready', 'Busy.', null, [], retryAfterMs)
const trying = (answers: readonly (Error | string)[]) => {
  const naps: number[] = []
  let at = 0
  const ask = async () => {
    const answer = answers[Math.min(at++, answers.length - 1)]!
    if (typeof answer === 'string') return answer
    throw answer
  }
  return { naps, times: () => at, run: () => askAgainWhileBusy(ask, async (ms) => void naps.push(ms)) }
}

describe('an ask said again while the server is busy', () => {
  it('waits longer each time, and gives the answer once it comes', async () => {
    const one = trying([busy(), busy(429), 'done'])
    expect(await one.run()).toBe('done')
    expect(one.naps).toEqual([1_000, 2_000])
  })
  it('waits at least as long as the answer asks for; one that asks for too long is not waited for', async () => {
    const one = trying([busy(503, 3_000), 'done'])
    expect(await one.run()).toBe('done')
    expect(one.naps).toEqual([3_000])
    const long = trying([busy(429, 60_000), 'done'])
    await expect(long.run()).rejects.toMatchObject({ status: 429 })
    expect(long.times()).toBe(1)
  })
  it('gives up after its last try; a refusal and the network gone are said at once', async () => {
    const never = trying([busy()])
    await expect(never.run()).rejects.toMatchObject({ status: 503 })
    expect(never.times()).toBe(BUSY_WAITS_MS.length + 1)
    for (const error of [new ApiError('invalid', 400, 'validation_failed', 'No.', null, []), new ApiError('unavailable', 0, 'network', 'Gone.', null, [])]) {
      const one = trying([error, 'done'])
      await expect(one.run()).rejects.toBe(error)
      expect(one.times()).toBe(1)
    }
  })
})
