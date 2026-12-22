import { describe, expect, it } from 'vitest'
import { standardReasonsOf } from '../../reasons/standard'
import { FLOOR_ASK_CODES, FLOOR_PROBLEM_CODES } from '../baskets/signals'
import { TEAM_ASK_CODES } from '../baskets/team-day'
import { typeDraftProblems } from './rules'
import { hasHelpButtons, USUAL_CALLS, usualCallsFor } from './usual'

describe('the help calls a site starts with', () => {
  const codes = USUAL_CALLS.map((call) => call.code as string)

  it('safety first, every button of the basket windows and of the team leader, each once', () => {
    expect(codes[0]).toBe('SAFETY')
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toEqual(expect.arrayContaining([...FLOOR_PROBLEM_CODES, ...FLOOR_ASK_CODES, ...TEAM_ASK_CODES]))
    for (const call of USUAL_CALLS) expect(typeDraftProblems({ code: call.code, escalateAfterMinutes: call.escalateAfterMinutes }), call.code).toEqual([])
  })

  it('only those whose words the factory has in use: the ready list has them', () => {
    const ready = new Set(standardReasonsOf('HELP_CALL').map((reason) => reason.code))
    expect(usualCallsFor(ready)).toEqual(USUAL_CALLS)
    expect(usualCallsFor(new Set(['MATERIAL', 'SAFETY'])).map((call) => call.code)).toEqual(['SAFETY', 'MATERIAL'])
    expect(usualCallsFor(new Set())).toEqual([])
  })

  it('a site with a button of its own is left alone; the locked basket\'s ask alone is no button', () => {
    const ready = new Set(USUAL_CALLS.map((call) => call.code as string))
    expect(usualCallsFor(ready, ['MATERIAL'])).toEqual([])
    expect(usualCallsFor(ready, ['ASK_ACCESS'])).toEqual(USUAL_CALLS.filter((call) => call.code !== 'ASK_ACCESS'))
    expect([hasHelpButtons([]), hasHelpButtons(['ASK_ACCESS']), hasHelpButtons(['ASK_ACCESS', 'SAFETY'])]).toEqual([false, false, true])
  })
})
