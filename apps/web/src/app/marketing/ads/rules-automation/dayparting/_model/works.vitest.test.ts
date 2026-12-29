import { describe, expect, it } from 'vitest'
import { clockOf, daySaid, isDay, relativeWords, whenSaid } from './clock'
import { planWorks, type WorksFacts } from './works'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const ok: WorksFacts = { on: true, campaigns: 5, lastLook: '2026-12-24T11:52:00Z', refused: 0, closed: 0, outOfBudget: 0, capped: 0, elsewhere: 0, engine: null }
const word = (f: Partial<WorksFacts>) => planWorks({ ...ok, ...f }, NOW).word

describe('does the plan work?', () => {
  it('one word, the most urgent first', () => {
    expect(word({})).toBe('Works')
    expect(word({ on: false, refused: 3 })).toBe('Off')
    expect(word({ campaigns: 0 })).toBe('No campaigns')
    expect(word({ engine: 'Nexus is stopped.', refused: 2 })).toBe('Not running')
    expect(word({ refused: 1, capped: 2, outOfBudget: 1 })).toBe('Refused')
    expect(word({ closed: 1, outOfBudget: 1 })).toBe('Nexus may not')
    expect(word({ outOfBudget: 1, capped: 1 })).toBe('Out of budget')
    expect(word({ capped: 1 })).toBe('At your limit')
    expect(word({ elsewhere: 5 })).toBe('Another plan')
    expect(word({ lastLook: null })).toBe('Not yet')
    expect(word({ lastLook: '2026-12-24T11:15:00Z' })).toBe('Not checked')
  })
  it('the sentence behind it', () => {
    expect(planWorks({ ...ok, refused: 1, refusedWhy: 'The bid is higher than the day budget.' }, NOW).why).toBe('Amazon refused a change in 1 campaign in the last 24 hours. “The bid is higher than the day budget.” Nexus tries again at its next look.')
    expect(planWorks({ ...ok, closed: 2 }, NOW).why).toBe('Nexus may not change 2 of the 5 campaigns. The plan does nothing there.')
    expect(planWorks({ ...ok, closed: 5 }, NOW).why).toContain('any of the 5 campaigns')
    expect(planWorks(ok, NOW).why).toBe('All 5 campaigns hold their level.')
  })
})

describe('days and times', () => {
  const now = new Date(NOW)
  it('are said in the clock of the plan', () => {
    expect(whenSaid('2026-12-24T08:12:00Z', 'Europe/Rome', now)).toBe('Today 09:12')
    expect(whenSaid('2026-12-22T23:30:00Z', 'Europe/Rome', now)).toBe('Yesterday 00:30')
    expect(whenSaid('2026-12-11T07:05:00Z', 'Europe/Rome', now)).toBe('11 Dec 08:05')
    expect(whenSaid('2025-12-11T07:05:00Z', 'Europe/Rome', now)).toBe('11 Dec 2025 08:05')
    expect(daySaid('2027-01-03T23:00:00Z', 'Europe/Rome')).toBe('Mon 4 Jan 00:00')
    expect(daySaid('2027-01-10T23:00:00Z', 'Europe/Rome', true)).toBe('Sun 10 Jan 24:00')
    // the field of the day was emptied: the window must stay
    expect([daySaid('', 'Europe/Rome'), isDay(''), isDay('2027-01-10T23:00:00Z')]).toEqual(['no day', false, true])
    expect(relativeWords('2026-12-24T09:30:00Z', NOW)).toBe('3 h ago')
  })
  it('a stored clock of the same time is shown as the same line', () => {
    expect(clockOf('Europe/Berlin').value).toBe('Europe/Rome')
    expect(clockOf('Europe/London').label).toBe('London')
    expect(clockOf('Asia/Tokyo').label).toBe('Asia/Tokyo')
  })
})
