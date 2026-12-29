import { describe, expect, it, vi } from 'vitest'
import { ApiError, networkError } from './errors'
import { askTwice, isUnsure, unsureAbout } from './sure'

const closed = new ApiError('conflict', 409, 'invalid_state', 'This order is closed.')
/** A server that says these one after the other. */
const says = (...answers: readonly (string | Error)[]) => {
  let at = 0
  return vi.fn(async (_key: string) => {
    const answer = answers[at++]!
    if (typeof answer === 'string') return answer
    throw answer
  })
}

describe('the last word of a job whose answer can be lost', () => {
  it('is asked once more with the same key when no answer came, and then it is known', async () => {
    const send = says(networkError('made-up'), 'done')
    expect(await askTwice(send, null, 0)).toBe('done')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0]![0]).toBe(send.mock.calls[1]![0])
  })

  it('a refusal is an answer: said at once, and nothing is unsure', async () => {
    const send = says(closed)
    const error = await askTwice(send, null, 0).catch((caught: unknown) => caught)
    expect([error, isUnsure(error), send.mock.calls.length]).toEqual([closed, false, 1])
  })

  it('no answer twice, or something else the second time: nobody knows, and the error stays what it is', async () => {
    for (const second of [networkError('made-up'), new ApiError('internal', 500, 'internal', 'Made-up.'), new ApiError('conflict', 409, 'busy', 'The first one is not done yet.')]) {
      const error = await askTwice(says(networkError('made-up'), second), 'file-1', 0).catch((caught: unknown) => caught)
      expect(error).toBe(second)
      expect([isUnsure(error), unsureAbout(error)]).toEqual([true, 'file-1'])
    }
    expect([isUnsure(null), isUnsure(networkError('another')), isUnsure('words')]).toEqual([false, false, false])
  })
})
