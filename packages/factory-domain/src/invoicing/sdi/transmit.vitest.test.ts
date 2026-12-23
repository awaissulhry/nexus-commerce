import { describe, expect, it } from 'vitest'
import { SEND_WITHIN_DAYS, transmitBy } from './transmit'

describe('by when an issued invoice is at the tax office', () => {
  const of = (docType: string, issueDate: string, leftOn: string[] = [], days: number = SEND_WITHIN_DAYS.usual) => transmitBy({ docType, issueDate, leftOn }, days)
  it('an immediate one counts from the day the goods left, else from its own day; the days are the company’s', () => {
    expect(of('TD01', '2026-12-10', ['2026-12-05', '2026-12-08'])).toBe('2026-12-17')
    expect(of('TD01', '2026-12-10')).toBe('2026-12-22')
    expect(of('TD01', '2026-12-10', [], 5)).toBe('2026-12-15')
    expect(of('TD04', '2026-12-24', ['2026-12-01'])).toBe('2027-01-05')
  })
  it('a monthly one: the 15th of the month after its goods, also over the year', () => {
    expect(of('TD24', '2026-12-31', ['2026-12-03', '2026-12-29'])).toBe('2027-01-15')
    expect(of('TD24', '2027-01-10', ['2026-12-29'])).toBe('2027-01-15')
  })
})
