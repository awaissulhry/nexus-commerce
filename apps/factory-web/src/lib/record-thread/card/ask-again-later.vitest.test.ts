import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/errors'
import { AGAIN_MS, askAgainLater, worthAsking } from './use-thumbnails'

describe('a photo or a voice message that could not be read', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  it('is asked again a little later, all of them together; one that left the screen is not', () => {
    const [one, two, gone] = [vi.fn(), vi.fn(), vi.fn()]
    askAgainLater(one)
    vi.advanceTimersByTime(AGAIN_MS / 2)
    askAgainLater(two)
    askAgainLater(gone)()
    vi.advanceTimersByTime(AGAIN_MS / 2)
    expect([one, two, gone].map((ask) => ask.mock.calls.length)).toEqual([1, 1, 0])
    vi.advanceTimersByTime(AGAIN_MS * 3)
    expect(one).toHaveBeenCalledTimes(1) // it asks once more only if it fails again
  })
  it('only where no answer came: a refusal is an answer', () => {
    expect(worthAsking(new ApiError('unavailable', 0, 'network', 'Gone.'))).toBe(true)
    expect(worthAsking(new ApiError('rate_limited', 429, 'rate_limited', 'Too many.'))).toBe(true)
    for (const error of [new ApiError('not_found', 404, 'not_found', 'No.'), new ApiError('forbidden', 403, 'forbidden', 'No.'), new Error('other')]) expect(worthAsking(error)).toBe(false)
  })
})
