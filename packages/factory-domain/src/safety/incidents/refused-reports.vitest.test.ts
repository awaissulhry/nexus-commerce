import { describe, expect, it } from 'vitest'
import { isRefusedTimer, refusedReadBy, refusedReportWaits, refusedTimerPlan } from './refused-reports'
import { closeRefusal } from './rules'

describe('a report of an accident that did not arrive', () => {
  it('rings again four hours before a day is over, and when it is; one whose hour has passed is left out', () => {
    const at = (hours: number) => new Date(Date.UTC(2026, 10, 2, hours))
    expect(refusedReadBy(at(0))).toEqual(at(24))
    expect(refusedTimerPlan(at(24), at(0))).toEqual([{ timerKey: 'REFUSED_REPORT:-4h', fireAt: at(20) }, { timerKey: 'REFUSED_REPORT', fireAt: at(24) }])
    expect(refusedTimerPlan(at(24), at(21))).toEqual([{ timerKey: 'REFUSED_REPORT', fireAt: at(24) }])
    expect(refusedTimerPlan(at(24), at(25))).toEqual([])
    expect([isRefusedTimer('REFUSED_REPORT'), isRefusedTimer('REFUSED_REPORT:-4h'), isRefusedTimer('HURT_CALL_REPORT')]).toEqual([true, true, false])
  })

  it('waits until it became a report or was put away; a report taken back as a mistake and "Undo" let it wait again', () => {
    expect(refusedReportWaits([])).toBe(true)
    expect(refusedReportWaits([{ act: 'AWAY' }])).toBe(false)
    expect(refusedReportWaits([{ act: 'AWAY' }, { act: 'BACK' }])).toBe(true)
    expect(refusedReportWaits([{ act: 'REPORT', cancelled: false }])).toBe(false)
    expect(refusedReportWaits([{ act: 'REPORT', cancelled: true }])).toBe(true)
    expect(refusedReportWaits([{ act: 'REPORT', cancelled: true }, { act: 'AWAY' }])).toBe(false)
  })

  it('an accident with somebody hurt who is not named stays open; without the question nothing changes', () => {
    const open = { kind: 'INJURY' as const, severity: 'FIRST_AID' as const, status: 'OPEN' as const, actionsOpen: 0, filingsWaiting: 0 }
    expect(closeRefusal({ ...open, unnamed: 1 })?.code).toBe('PERSON_NOT_NAMED')
    expect(closeRefusal({ ...open, unnamed: 0 })).toBeNull()
    expect(closeRefusal(open)).toBeNull()
  })
})
