import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { taskProblemOf, unanswered } from '../tasks/shared/task-api'
import { undoFromNow } from './api'

describe('a press and its answer', () => {
  it('no network and a server that is down answered nothing; an error the server said is an answer', () => {
    const of = (status: number, code: string) => unanswered(taskProblemOf(new ApiError('unavailable', status, code, 'made up')))
    expect([of(0, 'network'), of(502, 'api_unreachable'), of(530, 'http_530')]).toEqual([true, true, true])
    expect(of(500, 'internal_error')).toBe(false)
  })

  it('the seconds of Undo are the server\'s, whatever this phone\'s clock says', () => {
    const left = Date.parse(undoFromNow({ undoSeconds: 300, number: 'x' }).undoUntil) - Date.now()
    expect(left).toBeGreaterThan(299_000)
    expect(left).toBeLessThanOrEqual(300_000)
  })
})
