import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/errors'
import { onceMore } from './once-more'

const lost = new ApiError('unavailable', 0, 'network', 'No connection.')
const no = new ApiError('conflict', 409, 'conflict', 'Told already.')
const pressing = (...answers: unknown[]) => {
  let presses = 0
  return { press: async () => { const answer = answers[presses++]; if (answer instanceof Error) throw answer; return answer }, count: () => presses }
}

describe('a press whose answer was lost', () => {
  it('goes once more and answers what the server did', async () => {
    const one = pressing(lost, 'done')
    expect([await onceMore(one.press), one.count()]).toEqual(['done', 2])
  })
  it('an answered press goes once; so does one the server refused', async () => {
    const good = pressing('done')
    expect([await onceMore(good.press), good.count()]).toEqual(['done', 1])
    const refused = pressing(no, 'done')
    await expect(onceMore(refused.press)).rejects.toBe(no)
    expect(refused.count()).toBe(1)
  })
  it('lost twice: it is said, never a third time', async () => {
    const gone = pressing(lost, lost, 'done')
    await expect(onceMore(gone.press)).rejects.toBe(lost)
    expect(gone.count()).toBe(2)
  })
})
