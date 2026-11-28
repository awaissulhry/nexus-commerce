import { describe, expect, it } from 'vitest'
import { isTeamAskCode, isTeamAskKind, isTeamMissing, missingShown, missingStep, TEAM_ASK_CODE, TEAM_ASK_CODES, TEAM_ASK_KINDS, TEAM_ASK_WORDS, TEAM_DAY_REFUSALS, teamAskKindOf } from './team-day'

describe('people missing today (owb-fl-lm4)', () => {
  it('takes a whole number from 0 to 9 only', () => {
    expect([0, 4, 9].every(isTeamMissing)).toBe(true)
    expect([-1, 10, 2.5, '3', null, Number.NaN].some(isTeamMissing)).toBe(false)
  })

  it('steps − and + inside 0 to 9 (− held at 0, + held at 9)', () => {
    expect(missingStep(0, -1)).toBe(0)
    expect(missingStep(0, 1)).toBe(1)
    expect(missingStep(9, 1)).toBe(9)
    expect(missingStep(9, -1)).toBe(8)
    // A counted number above 9 (a big team) steps from 9.
    expect(missingStep(12, -1)).toBe(8)
  })

  it("shows the leader's number once set, else the counted one", () => {
    expect(missingShown(null, 3)).toEqual({ missing: 3, missingSet: false })
    expect(missingShown(undefined, 0)).toEqual({ missing: 0, missingSet: false })
    expect(missingShown(0, 3)).toEqual({ missing: 0, missingSet: true })
    expect(missingShown(2, 0)).toEqual({ missing: 2, missingSet: true })
  })
})

describe('ask the office for help (owb-fl-lm4)', () => {
  it('has three asks, each a help-call type by code', () => {
    expect([...TEAM_ASK_KINDS]).toEqual(['PEOPLE', 'TEAM', 'LESS'])
    expect(TEAM_ASK_CODE).toEqual({ PEOPLE: 'TEAM_PEOPLE', TEAM: 'TEAM_OTHER_TEAM', LESS: 'TEAM_LESS_WORK' })
    expect([...TEAM_ASK_CODES]).toEqual(['TEAM_PEOPLE', 'TEAM_OTHER_TEAM', 'TEAM_LESS_WORK'])
  })

  it('tells a team ask code from any other call type', () => {
    expect(TEAM_ASK_CODES.every(isTeamAskCode)).toBe(true)
    expect(['TEAM_LEADER', 'MATERIAL', 'ASK_OTHER', 'PAPER'].some(isTeamAskCode)).toBe(false)
    expect(teamAskKindOf('TEAM_OTHER_TEAM')).toBe('TEAM')
    expect(teamAskKindOf('TEAM_LEADER')).toBeNull()
    expect(isTeamAskKind('LESS')).toBe(true)
    expect(isTeamAskKind('SALES')).toBe(false)
  })

  it("says each ask in the office's words and refuses a second open ask in the floor's", () => {
    expect(TEAM_ASK_WORDS.PEOPLE).toBe('more people today')
    expect(TEAM_DAY_REFUSALS.ASK_OPEN).toMatchObject({ code: 'ASK_OPEN', message: 'The office is told.' })
    expect(Object.isFrozen(TEAM_DAY_REFUSALS.NO_TEAM)).toBe(true)
  })
})
