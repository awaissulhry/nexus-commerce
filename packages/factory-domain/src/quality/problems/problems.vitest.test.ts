import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '../../auth/roles/templates'
import { answerHeld, mayAnswer, needsSecond, PROBLEM_ANSWERS, tabOf, YES_RIGHT, type AnswerFacts } from './rules'

const facts = (over: Partial<AnswerFacts> = {}): AnswerFacts => ({ inWork: true, wholePieces: true, critical: false, outcomes: new Set(['REWORK', 'USE_AS_IS']), ...over })

describe('the four answers', () => {
  it('everything that throws goods away or takes them as they are waits for a second person', () => {
    expect(PROBLEM_ANSWERS.filter(needsSecond)).toEqual(['MAKE_AGAIN', 'AS_IS', 'SCRAP'])
  })
  it('fit the problem: garments of a work order in whole pieces; a critical fault is never taken as it is', () => {
    expect(PROBLEM_ANSWERS.map((answer) => answerHeld(answer, facts()))).toEqual([null, null, null, null])
    expect(answerHeld('REPAIR', facts({ inWork: false }))).toBe('NOT_IN_WORK')
    expect(answerHeld('SCRAP', facts({ wholePieces: false }))).toBe('NOT_WHOLE')
    expect(answerHeld('AS_IS', facts({ critical: true }))).toBe('CRITICAL')
    expect(answerHeld('AS_IS', facts({ inWork: false }))).toBeNull()
    expect(answerHeld('REPAIR', facts({ outcomes: new Set() }))).toBe('NO_WORDS')
  })
  it('no role answers without the rights of every step', () => {
    for (const role of ROLE_TEMPLATES) {
      const held = new Set<string>(role.permissions)
      for (const answer of PROBLEM_ANSWERS) if (mayAnswer(answer, (permission) => held.has(permission))) expect(held.has('quality.ncr.manage'), `${role.key} ${answer}`).toBe(true)
    }
    expect(YES_RIGHT).toBe('quality.ncr.approve')
  })
})

it('a problem stands in To decide until its answer has its yes, then in the work, then in Done', () => {
  expect(tabOf({ stage: 'OPEN', left: 2, waitsForYes: false })).toBe('TO_DECIDE')
  expect(tabOf({ stage: 'CONTAINED', left: 0, waitsForYes: true })).toBe('TO_DECIDE')
  expect(tabOf({ stage: 'CONTAINED', left: 0, waitsForYes: false })).toBe('WORK')
  expect(tabOf({ stage: 'DECIDED', left: 0, waitsForYes: false })).toBe('WORK')
  expect(tabOf({ stage: 'CLOSED', left: 0, waitsForYes: false })).toBe('DONE')
})
