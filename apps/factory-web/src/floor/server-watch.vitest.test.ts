import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../lib/api/client'
import { ApiError } from '../lib/api/errors'
import { LOOK_AGAIN_MS, ServerWatch, watchServer } from './server-watch'

describe('does the server answer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const setUp = (answers: () => boolean) => {
    const looks: boolean[] = []
    const said: boolean[] = []
    const watch = new ServerWatch(async () => (looks.push(answers()), answers()))
    watch.subscribe(() => said.push(watch.isAway()))
    return { watch, looks, said }
  }

  it('one lost call of a weak network: one look, the server answers, and no page hears of it', async () => {
    const { watch, looks, said } = setUp(() => true)
    watch.failed()
    watch.failed()
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 3)
    expect([looks.length, said]).toEqual([1, []])
  })

  it('no answer to the look either: away; it looks every three seconds, and is back with the first answer', async () => {
    let up = false
    const { watch, looks, said } = setUp(() => up)
    watch.failed()
    await vi.advanceTimersByTimeAsync(0)
    expect(watch.isAway()).toBe(true)
    // The calls of the pages go on failing: no more looks for that.
    watch.failed()
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 2)
    expect(looks).toHaveLength(3)
    up = true
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS)
    expect(said).toEqual([true, false])
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 5)
    expect(looks).toHaveLength(4)
  })

  it('an answer to any call of a page ends it at once', async () => {
    const { watch, looks } = setUp(() => false)
    watch.failed()
    await vi.advanceTimersByTimeAsync(0)
    watch.answered()
    expect(watch.isAway()).toBe(false)
    await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 3)
    expect(looks).toHaveLength(1)
  })

  it('which answers count: a refusal, a session that ended and the API\'s own error are answers; a call its page gave up says nothing', async () => {
    const seen: string[] = []
    const failing = (error: unknown) => watchServer({ get: async () => Promise.reject(error) } as unknown as ApiClient, { answered: () => seen.push('answered'), failed: () => seen.push('failed') })
    for (const [error, says] of [
      [new ApiError('conflict', 409, 'conflict', 'no'), 'answered'], [new ApiError('signed_out', 401, 'signed_out', 'no'), 'answered'], [new ApiError('unavailable', 500, 'internal_error', 'no'), 'answered'],
      [new ApiError('unavailable', 0, 'network', 'no'), 'failed'], [new ApiError('unavailable', 502, 'api_unreachable', 'no'), 'failed'], [new ApiError('unavailable', 530, 'http_530', 'no'), 'failed'],
      [Object.assign(new Error('gone'), { name: 'AbortError' }), undefined],
    ] as const) {
      seen.length = 0
      await failing(error).get('/x').catch(() => undefined)
      expect(seen[0]).toBe(says)
    }
  })
})
