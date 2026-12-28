import { describe, expect, it } from 'vitest'
import { countsOf, sinceWords, stateWords, trustWords, type AutomationState } from './frameFacts'

const NOW = new Date(2026, 5, 10, 15, 0)
const at = (h: number, day = 10) => new Date(2026, 5, day, h, 42).toISOString()
const state = (over: Partial<AutomationState> = {}): AutomationState => ({ autonomy: 'AUTO', halted: false, haltedAt: null, haltReason: null, effectivelyStopped: false, degraded: false, ...over })

describe('the numbers on the menu', () => {
  it('one number for each kind; nothing waiting is no number', () => {
    expect(countsOf({ pending: 7, families: { bids: 4, budget: 0, 'new-keywords': 3 } })).toEqual({
      suggestions: 7, bids: 4, budget: undefined, placement: undefined, 'new-keywords': 3, negatives: undefined,
    })
  })
  it('a failed read has no numbers, not zeros', () => { expect(countsOf(null)).toEqual({}); expect(countsOf(null, { alertsOpen: null, questions: null })).toEqual({}) })
  it('all questions as the page counts them, and the alerts that nobody has seen; one failed read does not hide the other', () => {
    expect(countsOf({ pending: 7, families: { bids: 4 } }, { alertsOpen: 5, questions: { pending: 12 } })).toMatchObject({ suggestions: 12, alerts: 5, bids: 4 })
    expect(countsOf(null, { alertsOpen: 0, questions: { pending: 12, ideas: 4 } })).toEqual({ suggestions: 12 })
    // The ideas are still being counted: no number, for the half of one looks like new questions a minute later.
    expect(countsOf({ pending: 7 }, { alertsOpen: null, questions: { pending: 12, ideas: null } }).suggestions).toBeUndefined()
    expect(countsOf({ pending: 7 }, { alertsOpen: null, questions: null }).suggestions).toBe(7)
  })
})

describe('is Nexus working', () => {
  it('on, asks first, off', () => {
    expect(stateWords(state())).toMatchObject({ tone: 'good', head: 'Nexus is on', more: 'works inside your limits', stopped: false })
    expect(stateWords(state({ autonomy: 'SUGGEST' }))).toMatchObject({ head: 'Nexus is on', more: 'asks you first' })
    expect(stateWords(state({ autonomy: 'OFF', effectivelyStopped: true }))).toMatchObject({ head: 'Off', stopped: false })
  })
  it('stopped says since when', () => {
    expect(stateWords(state({ halted: true, haltedAt: at(10), effectivelyStopped: true }), NOW)).toEqual({ tone: 'bad', head: 'Stopped', more: 'since 10:42', stopped: true })
    expect(sinceWords(at(10, 8), NOW)).toBe('since 8 Jun')
    expect(sinceWords('x', NOW)).toBe('')
  })
  it('the server\'s own switch is not one a person can start', () => {
    expect(stateWords(state({ effectivelyStopped: true }))).toMatchObject({ head: 'Stopped', more: 'by the server', stopped: false })
  })
  it('not read: not known, or nothing; never "on"', () => {
    expect(stateWords(state({ degraded: true }))?.head).toBe('Not known')
    expect(stateWords(null)).toBeNull()
  })
})

describe('the same as at Amazon', () => {
  it('good news only when something looked', () => {
    expect(trustWords({ verdict: 'TRUSTWORTHY' })).toEqual({ tone: 'good', text: 'Same as at Amazon' })
    expect(trustWords({ verdict: 'UNVERIFIED', lastReconcile: null })).toEqual({ tone: 'bad', text: 'Not compared yet' })
    expect(trustWords({ verdict: 'UNVERIFIED', lastReconcile: { finishedAt: at(1, 8) } }, NOW)?.text).toBe('Not compared since 8 Jun')
    expect(trustWords(null)).toBeNull()
  })
  it('what differs, or did not arrive', () => {
    expect(trustWords({ verdict: 'NEEDS_ATTENTION', drift: { needsAttention: 4 } })?.text).toBe('4 are not the same')
    expect(trustWords({ verdict: 'NEEDS_ATTENTION', drift: { needsAttention: 0 }, writes: { deadLetters: 1 } })?.text).toBe('1 did not arrive')
    expect(trustWords({ verdict: 'NEEDS_ATTENTION', writes: { campaignsWithFailedWrite: 5, stuckOverADay: 1 } })?.text).toBe('5 did not arrive')
    expect(trustWords({ verdict: 'NEEDS_ATTENTION', writes: { stuckOverADay: 2 } })?.text).toBe('2 are stuck')
    expect(trustWords({ verdict: 'NEEDS_ATTENTION' })?.text).toBe('Look at what differs')
    expect(trustWords({ verdict: 'SETTLING' })?.tone).toBe('quiet')
  })
})
