import { describe, expect, it } from 'vitest'
import { byDueDay, toPayPartOf, toPayStateOf, type ToPayFacts } from './rules'

const facts = (over: Partial<ToPayFacts> = {}): ToPayFacts => ({ status: 'RECEIVED', matchStatus: 'MATCHED', unaccepted: 0, firstYes: false, ...over })

describe('where a supplier invoice stands for a person who pays', () => {
  it('approved is right; matched or without an order waits for a yes, a large one for the second', () => {
    expect(toPayStateOf(facts({ status: 'APPROVED' }))).toBe('RIGHT')
    expect(toPayStateOf(facts())).toBe('SAY_YES')
    expect(toPayStateOf(facts({ matchStatus: 'NO_PO' }))).toBe('SAY_YES')
    expect(toPayStateOf(facts({ matchStatus: 'DIFFERENCES' }))).toBe('SAY_YES')
    expect(toPayStateOf(facts({ firstYes: true }))).toBe('SECOND_YES')
  })
  it('a difference, goods not here, no order named and a no are said', () => {
    expect(toPayStateOf(facts({ matchStatus: 'DIFFERENCES', unaccepted: 1 }))).toBe('DIFFERENT')
    expect(toPayStateOf(facts({ matchStatus: 'WAITING_GOODS', unaccepted: 1 }))).toBe('GOODS')
    expect(toPayStateOf(facts({ matchStatus: 'PENDING' }))).toBe('NO_ORDER_YET')
    expect(toPayStateOf(facts({ status: 'DISPUTED' }))).toBe('SAID_NO')
  })
  it('paid and voided ones are not to pay', () => {
    for (const status of ['PAID', 'VOIDED'] as const) expect(toPayStateOf(facts({ status }))).toBeNull()
  })
})

describe('the parts of the list', () => {
  it('only what is approved stands under a day; a late one and one without a day are this week’s', () => {
    expect(toPayPartOf('RIGHT', '2026-12-01', '2026-12-27')).toBe('WEEK')
    expect(toPayPartOf('RIGHT', '2026-12-27', '2026-12-27')).toBe('WEEK')
    expect(toPayPartOf('RIGHT', null, '2026-12-27')).toBe('WEEK')
    expect(toPayPartOf('RIGHT', '2026-12-28', '2026-12-27')).toBe('LATER')
    expect(toPayPartOf('SAY_YES', '2026-12-01', '2026-12-27')).toBe('LOOK')
  })
  it('the day first, no day last, then the number', () => {
    const rows = [{ dueDate: null, number: '1' }, { dueDate: '2026-12-03', number: '9' }, { dueDate: '2026-12-02', number: 'B' }, { dueDate: '2026-12-02', number: 'A' }]
    expect([...rows].sort(byDueDay).map((row) => row.number)).toEqual(['A', 'B', '9', '1'])
  })
})
