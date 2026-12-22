import { describe, expect, it } from 'vitest'
import { standardReasonsOf } from '../../reasons/standard'
import { FLOOR_ASK_CODES, FLOOR_PROBLEM_CODES } from '../baskets/signals'
import { TEAM_ASK_CODES } from '../baskets/team-day'
import { typeDraftProblems } from './rules'
import { helpButtonsOf, safetyOf, USUAL_CALLS, usualCallsFor, usualOrders } from './usual'

describe('the help calls a site starts with', () => {
  const codes = USUAL_CALLS.map((call) => call.code as string)

  it('safety first, every button of the basket windows and of the team leader, each once', () => {
    expect(codes[0]).toBe('SAFETY')
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toEqual(expect.arrayContaining([...FLOOR_PROBLEM_CODES, ...FLOOR_ASK_CODES, ...TEAM_ASK_CODES]))
    for (const call of USUAL_CALLS) expect(typeDraftProblems({ code: call.code, escalateAfterMinutes: call.escalateAfterMinutes }), call.code).toEqual([])
  })

  const listed = (codes: readonly string[], active = true) => new Map(codes.map((code) => [code, active] as const))
  const codesOf = (calls: readonly { readonly code: string }[]) => calls.map((call) => call.code)

  it('the ready list has the words of every one, and of no other: what a list lacks comes with its words', () => {
    const ready = standardReasonsOf('HELP_CALL').map((reason) => reason.code)
    expect([...ready].sort()).toEqual([...codes].sort())
    expect(usualCallsFor(listed(ready))).toEqual(USUAL_CALLS)
    expect(usualCallsFor(new Map())).toEqual(USUAL_CALLS)
  })

  it('a site with some calls gets every other one, never one it has, SAFETY first', () => {
    const four = ['MATERIAL', 'TEAM_PEOPLE', 'PAPER', 'OUR_OWN']
    const missing = codesOf(usualCallsFor(listed(codes), four))
    expect(missing[0]).toBe('SAFETY')
    expect(missing).toHaveLength(USUAL_CALLS.length - 3)
    expect(missing.filter((code) => four.includes(code))).toEqual([])
    expect(usualCallsFor(listed(codes), codes)).toEqual([])
  })

  it('one the factory switched off in its list stays out; SAFETY never does', () => {
    const words = new Map([...listed(codes), ...listed(['MACHINE', 'SAFETY'], false)])
    const missing = codesOf(usualCallsFor(words, []))
    expect(missing).not.toContain('MACHINE')
    expect(missing[0]).toBe('SAFETY')
  })

  it('says whether a person who is hurt can call, and how many buttons there are', () => {
    const on = (code: string) => ({ code, active: true })
    expect([safetyOf([]), safetyOf([on('MATERIAL')]), safetyOf([{ code: 'SAFETY', active: false }]), safetyOf([on('SAFETY')])]).toEqual(['NONE', 'NONE', 'OFF', 'READY'])
    // The locked basket's ask alone is no button, and one switched off is none.
    expect([helpButtonsOf([]), helpButtonsOf([on('ASK_ACCESS')]), helpButtonsOf([on('ASK_ACCESS'), on('SAFETY')]), helpButtonsOf([{ code: 'SAFETY', active: false }])]).toEqual([0, 0, 2, 0])
  })

  it('the calls of the site keep their places: SAFETY comes before them, the others after', () => {
    const two = USUAL_CALLS.slice(0, 2)
    expect(usualOrders(two, [])).toEqual([10, 20])
    expect(usualOrders(two, [30, 70])).toEqual([29, 80])
    expect(usualOrders(two, [0])).toEqual([0, 10])
  })
})
