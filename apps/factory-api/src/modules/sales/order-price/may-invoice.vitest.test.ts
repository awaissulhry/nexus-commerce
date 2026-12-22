import { describe, expect, it } from 'vitest'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { PriceHold } from '@nexus/factory-domain/sales/order-price/rules'
import { refusePriceHolds, type InvoiceHold } from './may-invoice'

/** The refusal an invoice gives for the price of its order lines (from DDTs, without one, at the issue): in words, by order. Every name is made up. */
const hold = (why: PriceHold, what: string, orderId = 'o-1', orderNumber = 'SEED-SO-1'): InvoiceHold => ({ why, orderId, orderNumber, what, customer: 'Seed Racing' })
const refusalOf = (holds: readonly (readonly [string, InvoiceHold])[]): DomainError => {
  try {
    refusePriceHolds(new Map(holds))
  } catch (error) {
    return error as DomainError
  }
  throw new Error('nothing was refused')
}

describe('the price stop of an invoice', () => {
  it('lets lines without a hold through', () => {
    expect(() => refusePriceHolds(new Map())).not.toThrow()
  })

  it('says each order once per reason, in both languages, and names the order to open', () => {
    const error = refusalOf([
      ['a', hold('TO_FOLLOW', 'Seed Jacket')],
      ['b', hold('TO_FOLLOW', 'Seed Gloves')],
      ['c', hold('TOO_HIGH', 'Seed Suit', 'o-2', 'SEED-SO-2')],
      ['d', hold('NO_ANSWER', 'Seed Boots', 'o-2', 'SEED-SO-2')],
    ])
    expect(error.code).toBe('conflict')
    expect(error.issues?.map((issue) => [issue.path, issue.label])).toEqual([
      ['check/PRICE_TO_FOLLOW/o-1', 'SEED-SO-1'],
      ['check/PRICE_NOT_AGREED/o-2', 'SEED-SO-2'],
    ])
    expect(error.issues?.[0]?.message).toBe('Order SEED-SO-1, Seed Jacket, Seed Gloves: It has no price yet.')
    expect(error.issues?.[1]?.message).toBe('Order SEED-SO-2, Seed Suit, Seed Boots: Seed Racing did not say yes to this price.')
    expect(error.issues?.[1]?.words?.it).toBe('Ordine SEED-SO-2, Seed Suit, Seed Boots: Seed Racing non ha detto sì a questo prezzo.')
  })

  it('says a price that only went up as what it is', () => {
    expect(refusalOf([['a', hold('WENT_UP', 'Seed Jacket')]]).message).toBe('Order SEED-SO-1, Seed Jacket: The price went up and Seed Racing was not asked.')
  })
})
