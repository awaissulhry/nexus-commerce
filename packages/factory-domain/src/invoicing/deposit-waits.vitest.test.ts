import { expect, it } from 'vitest'
import { askedAgain, depositInvoiceDeadline, depositWaitsFor, sameProblems, turnOf } from './deposit-waits'

const problem = (code: string, path: string, message = 'x') => ({ code, path, message })

it('twelve days from the payment', () => {
  expect(depositInvoiceDeadline('2026-12-20', '2026-12-29')).toEqual({ dueBy: '2027-01-01', daysLeft: 3, state: 'DUE_SOON' })
  expect(depositInvoiceDeadline('2026-12-20', '2026-12-20')).toMatchObject({ daysLeft: 12, state: 'OPEN' })
  expect(depositInvoiceDeadline('2026-12-01', '2026-12-29')).toMatchObject({ dueBy: '2026-12-13', daysLeft: -16, state: 'LATE' })
})
it('who is asked for it', () => {
  expect(depositWaitsFor([problem('taxIdentity', 'party/taxIdentity')])).toBe('CUSTOMER_TAX')
  expect(depositWaitsFor([problem('PARTY_WARNING', '')])).toBe('CUSTOMER')
  expect(depositWaitsFor([problem('SERIES', 'numbering')])).toBe('COMPANY')
  expect(depositWaitsFor([], true)).toBe('VAT')
  expect(depositWaitsFor([])).toBe('OTHER')
})
it('a closed month is a person’s: a new try would only pick another day', () => {
  expect(askedAgain([problem('PARTY_WARNING', '')])).toBe(true)
  expect(askedAgain([problem('PARTY_WARNING', ''), problem('PERIOD_LOCKED', 'issueDate')])).toBe(false)
  expect(askedAgain([problem('issueDate', 'issueDate')])).toBe(false)
  expect(askedAgain([problem('SOFT_LOCKED', 'period/SOFT_LOCKED')])).toBe(false)
})
it('the same stop, and another one', () => {
  expect(sameProblems([problem('A', 'a')], [problem('A', 'a')])).toBe(true)
  expect(sameProblems([problem('A', 'a')], [problem('A', 'a', 'other words')])).toBe(false)
  expect(sameProblems([], [problem('A', 'a')])).toBe(false)
})
it('of many each has its turn', () => {
  const rows = [1, 2, 3, 4, 5]
  expect(turnOf(rows, 7, 5)).toEqual(rows)
  expect(new Set([0, 1, 2].flatMap((minute) => turnOf(rows, minute, 2)))).toEqual(new Set(rows))
})
