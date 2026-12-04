import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { problemWordsOf } from '../basket/refusal'
import { refusalsOf, taskProblemOf } from './shared/task-api'

/**
 * owr-s5-ov-c3 (main 12-04): the API's override kit answers a business stop it now lets pass with a reason as a 409 whose issue path is
 * `override/<CODE>` (OTHER_RUNNING, BUNDLE_RUNNING, NOT_YOURS, a correction's PREVIOUS_NOT_REPORTED …). Until a floor screen offers
 * "Do it anyway", the floor reads it as it read `refusal/<CODE>`: the same code, so the same floor words as today — never the generic
 * sentence. No new button. Made-up words.
 */

const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
const conflict = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', 'x', null, issues)

describe('the override kit\'s warning on the floor (task-api)', () => {
  it('override/<CODE> is the same problem as refusal/<CODE>: the same code, the same words', () => {
    for (const code of ['OTHER_RUNNING', 'BUNDLE_RUNNING', 'OPEN_BY_OTHER', 'PREVIOUS_NOT_REPORTED']) {
      const today = taskProblemOf(conflict([{ path: `refusal/${code}`, message: 'Made-up words.' }]))
      const now = taskProblemOf(conflict([{ path: `override/${code}`, message: 'Made-up words.' }]))
      // owr-s5-pr2b (pin moved; C38): the same problem as today, plus the kit's warnings that open the floor's "Do it anyway" sheet.
      expect(now).toEqual({ ...today, warnings: [{ code, words: 'Made-up words.' }] })
      expect(now).toMatchObject({ kind: 'refused', code, fix: null })
      expect(problemWordsOf(now, tb)).toBe(problemWordsOf(today, tb))
      expect(problemWordsOf(now, tb)).not.toBe(tb('refused.other'))
    }
  })

  it('several warnings: each one, in order (the first is the problem\'s code); a kit hard stop (check/) is not read as one', () => {
    const error = conflict([
      { path: 'override/TAKE_OVER_OTHER_TEAM', message: 'Not your team\'s basket.' },
      { path: 'override/OTHER_RUNNING', message: 'You run B-1.' },
      { path: 'check/SOMETHING_HARD', message: 'Never.' },
    ])
    expect(refusalsOf(error)).toEqual([
      { code: 'TAKE_OVER_OTHER_TEAM', message: 'Not your team\'s basket.', fix: null },
      { code: 'OTHER_RUNNING', message: 'You run B-1.', fix: null },
    ])
    expect(taskProblemOf(error)).toMatchObject({ kind: 'refused', code: 'TAKE_OVER_OTHER_TEAM', others: [{ code: 'OTHER_RUNNING' }] })
    expect(taskProblemOf(error)).not.toHaveProperty('warnings') // owr-s5-pr2b (C38): a hard stop in it: nothing to pass
    // A code the floor does not know keeps the one sentence (as a refusal/ code it does not know did).
    expect(problemWordsOf(taskProblemOf(error), tb)).toBe(tb('refused.other'))
  })
})
