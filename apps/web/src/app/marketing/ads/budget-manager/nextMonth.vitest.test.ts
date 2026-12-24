import { describe, expect, it } from 'vitest'
import { nextMonthSaved } from './nextMonth'

describe('the line after "Next month budget"', () => {
  it('says how the two switches stand on the plan the server saved', () => {
    expect(nextMonthSaved({ autoPacing: true, stopOverSpend: true })).toBe('Next month budget saved. Auto Pacing on, Stop Over Spend on.')
    expect(nextMonthSaved({ autoPacing: true, stopOverSpend: false })).toBe('Next month budget saved. Auto Pacing on, Stop Over Spend off.')
  })
  it('claims nothing about them when the answer does not say', () => {
    expect(nextMonthSaved({})).toBe('Next month budget saved.')
  })
})
