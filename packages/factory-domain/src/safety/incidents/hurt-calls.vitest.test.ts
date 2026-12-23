import { describe, expect, it } from 'vitest'
import { saidMistake, asksForReport, calledOffByAnother, historyWords, hurtCallState, hurtReportDueAt, hurtReportLaw, hurtTimerPlan, isHurtTimer, readsCallHealth, takenBackWithHelp, WORDS_WRITTEN } from './hurt-calls'

const called = new Date('2026-12-01T08:00:00Z')
const hours = (count: number) => new Date(called.getTime() + count * 3_600_000)

describe('the report of a call for a person who is hurt', () => {
  it('is due a day after the call, by the law in Italy and by the own rule elsewhere', () => {
    expect(hurtReportDueAt(called)).toEqual(hours(24))
    expect(hurtReportLaw('IT')).toMatch(/1124\/1965/)
    expect(hurtReportLaw('PK')).toBeNull()
    expect(hurtReportLaw(null)).toBeNull()
  })

  it('rings when the call is closed, four hours before the time and at the time; never for an hour that has passed', () => {
    expect(hurtTimerPlan(hours(24), hours(1))).toEqual([
      { timerKey: 'HURT_CALL_REPORT:-24h', fireAt: hours(1) },
      { timerKey: 'HURT_CALL_REPORT:-4h', fireAt: hours(20) },
      { timerKey: 'HURT_CALL_REPORT', fireAt: hours(24) },
    ])
    // Closed three days later: one bell, at once.
    expect(hurtTimerPlan(hours(24), hours(72))).toEqual([{ timerKey: 'HURT_CALL_REPORT:-24h', fireAt: hours(72) }])
    expect([isHurtTimer('HURT_CALL_REPORT'), isHurtTimer('HURT_CALL_REPORT:-4h'), isHurtTimer('INAIL_FILING_DUE:-4h')]).toEqual([true, true, false])
  })

  it('asks for a report unless the one who called took it back before anybody stood there', () => {
    const solved = { status: 'SOLVED', lapsed: false, callerId: 'a', closedById: null, helped: false, calledTwice: false }
    const back = { ...solved, status: 'CANCELLED', closedById: 'a' }
    expect(asksForReport(solved)).toBe(true)
    expect(asksForReport(back)).toBe(false)
    expect([asksForReport({ ...back, helped: true }), takenBackWithHelp({ ...back, helped: true }), calledOffByAnother(back)]).toEqual([true, true, false])
    // They had called before in the same accident: taking back the last call says nothing of the first.
    expect([asksForReport({ ...back, calledTwice: true }), asksForReport({ ...back, calledTwice: true, helped: true })]).toEqual([true, true])
    // Somebody else, the system, or nobody known.
    expect([asksForReport({ ...back, closedById: 'b' }), takenBackWithHelp({ ...back, closedById: 'b', helped: true })]).toEqual([true, false])
    expect(asksForReport({ ...back, lapsed: true })).toBe(true)
    expect(asksForReport({ ...back, callerId: null, closedById: null })).toBe(true)
    // Still open: nothing yet.
    expect([asksForReport({ ...solved, status: 'SENT', helped: true }), asksForReport({ ...solved, status: 'SENT', calledTwice: true })]).toEqual([false, false])
  })

  it('a mistake of who called, as far as anybody can tell, is asked about first; what somebody else said, two calls, or one that is over asks for the report', () => {
    const back = { status: 'CANCELLED', lapsed: false, callerId: 'a', closedById: 'a', helped: true, calledTwice: false }
    expect([saidMistake(back), saidMistake({ ...back, callerId: null, closedById: null, helped: false })]).toEqual([true, true])
    for (const other of [{ helped: false }, { closedById: 'b' }, { callerId: null, closedById: 'b' }, { calledTwice: true }, { callerId: null, calledTwice: true }, { lapsed: true }, { status: 'SOLVED' }]) expect(saidMistake({ ...back, ...other }), JSON.stringify(other)).toBe(false)
  })

  it('waits until a report names it or somebody says why not', () => {
    expect(hurtCallState({ hasReport: false, noReport: null })).toBe('WAITS')
    expect(hurtCallState({ hasReport: true, noReport: null })).toBe('REPORTED')
    expect(hurtCallState({ hasReport: false, noReport: 'NOBODY_HURT' })).toBe('NO_REPORT')
  })

  it('health words: everybody who hears the call while it is open, then the one who called; the safety people have their own door', () => {
    const closed = { hurt: true, open: false, system: false, own: false }
    expect(readsCallHealth(closed)).toBe(false)
    expect(readsCallHealth({ ...closed, open: true })).toBe(true)
    expect(readsCallHealth({ ...closed, system: true })).toBe(true)
    expect(readsCallHealth({ ...closed, own: true })).toBe(true)
    // A machine's call says nobody's health.
    expect(readsCallHealth({ ...closed, hurt: false })).toBe(true)
  })

  it('the history says that words were written, never which; of any other call it keeps them', () => {
    expect(historyWords(true, 'A made-up cut')).toBe(WORDS_WRITTEN)
    expect(historyWords(true, null)).toBeNull()
    expect(historyWords(false, 'The thread is missing')).toBe('The thread is missing')
  })
})
