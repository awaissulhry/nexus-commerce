import { describe, expect, it } from 'vitest'
import { creditAgainDoorOf, withoutCreditTerm } from './credit-again-door'
import type { CreditState } from './overview/where'

const credit = (over: { view?: boolean; checkAgain?: boolean; held?: boolean; record?: CreditState['record'] } = {}): CreditState =>
  ({ view: over.view ?? true, record: over.record !== undefined ? over.record : { value: { held: over.held === false ? null : { checkId: 'c1' }, may: { checkAgain: over.checkAgain ?? true, ask: false } }, problem: null } }) as unknown as CreditState

describe('"Ask again…" on Today opens the window that checks the credit again', () => {
  it('opens once the credit is read and this person may check it', () => {
    expect(creditAgainDoorOf('again', { settled: true, credit: credit() })).toBe('open')
  })

  it('waits while the order or its credit is read; nothing asked, nothing done', () => {
    expect(creditAgainDoorOf('again', { settled: false, credit: null })).toBeNull()
    expect(creditAgainDoorOf('again', { settled: true, credit: credit({ record: null }) })).toBeNull()
    expect(creditAgainDoorOf('again', { settled: true, credit: credit({ record: { value: null, problem: null } }) })).toBeNull()
    expect(creditAgainDoorOf(null, { settled: true, credit: credit() })).toBeNull()
  })

  it('only the page when the order went on, or for who may not check it', () => {
    expect(creditAgainDoorOf('again', { settled: true, credit: null })).toBe('drop')
    for (const over of [{ view: false }, { checkAgain: false }, { held: false }, { record: { value: null, problem: 'x' } }]) expect(creditAgainDoorOf('again', { settled: true, credit: credit(over) })).toBe('drop')
    expect(creditAgainDoorOf('other', { settled: true, credit: credit() })).toBe('drop')
  })

  it('the word leaves the address, the rest stays', () => {
    expect(withoutCreditTerm('http://localhost/w/A/sales/orders/o1?credit=again&tab=lines#x')).toBe('/w/A/sales/orders/o1?tab=lines#x')
    expect(withoutCreditTerm('http://localhost/w/A/sales/orders/o1?credit=again')).toBe('/w/A/sales/orders/o1')
  })
})
