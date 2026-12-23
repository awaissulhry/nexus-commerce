import { describe, expect, it } from 'vitest'
import { refusedReportWaits } from './refused-reports'
import { closeRefusal } from './rules'

describe('a report of an accident that did not arrive', () => {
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
