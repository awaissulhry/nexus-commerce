import { describe, expect, it } from 'vitest'
import { nextStage, type NewCustomerStage } from './use-new-customer'

/** A new customer made where an order looks for its customer: the link of its first person is shown this one time, so nothing may lie over it. */
describe('the way of a new customer', () => {
  const after = (...what: Parameters<typeof nextStage>[1][]): NewCustomerStage => what.reduce(nextStage, 'WINDOW' as NewCustomerStage)
  it('made: its window closes and the link is still given; only then the page goes on', () => {
    expect([after('MADE'), after('MADE', 'CLOSED'), after('MADE', 'CLOSED', 'GOES_ON')]).toEqual(['LINK', 'LINK', 'OVER'])
  })
  it('left without making anybody: the page is there again at once', () => {
    expect([after('CLOSED'), after('CLOSED', 'MADE')]).toEqual(['OVER', 'OVER'])
  })
})
