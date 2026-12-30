import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { taskProblemOf } from '../../tasks/shared/task-api'
import { problemWordsOf } from '../refusal'

/** Who made the garments presses "Passed and release": the API's 409 `maker`, and `alone` where the company's switch would let them. */
const refused = (more: { path: string; message: string }[] = []) => taskProblemOf(new ApiError('conflict', 409, 'conflict', 'made up', null, [{ path: 'maker', message: 'You made garments of work order WO-1.' }, ...more]))
const words = (locale: 'en' | 'it' | 'ur') => (key: string): string => String(messagesFor(locale, ['floor-basket'])['floor-basket']?.[key])

describe('who made the garments, at the check', () => {
  it('reads why, never "try again": somebody else checks them', () => {
    expect(problemWordsOf(refused(), words('en'))).toBe('You worked on these garments. Somebody who did not work on them checks them.')
    expect(problemWordsOf(refused(), words('it'))).toContain('Li controlla chi non ci ha lavorato')
  })
  it('alone in the company: where the office switches it on', () => {
    const alone = refused([{ path: 'alone', message: 'SWITCH' }])
    expect(alone).toMatchObject({ kind: 'refused', code: 'MADE_IT_ALONE' })
    expect(problemWordsOf(alone, words('en'))).toContain('When you are alone')
    expect(problemWordsOf(alone, words('it'))).toContain('Quando ci sei solo tu')
    expect(problemWordsOf(alone, words('ur'))).not.toBe('undefined')
  })
})
