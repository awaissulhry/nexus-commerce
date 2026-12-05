import { describe, expect, it } from 'vitest'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { refusePriceToFollow } from './store'

/**
 * owr-s4-ov4c (BLOCKS A19 "Price to follow"): a draft from DDTs (or without one) refuses an order line whose price is still to
 * follow, in words, one issue `check/PRICE_TO_FOLLOW` per line — a hard stop (money integrity), never `override/…`. The database's
 * factory_invoice_line_guard holds the same rule (factory-db money.pg). Every name is made up.
 */
const price = (itemCode: string | null, orderNumber: string, priceToFollow: boolean) => ({ itemCode, orderNumber, priceToFollow, description: 'Made-up jacket Black' })

describe('refusePriceToFollow', () => {
  it('lets priced lines through', () => {
    expect(() => refusePriceToFollow(new Map([['a', price('SEED-JKT-01-BLK', 'SO-0001', false)]]))).not.toThrow()
    expect(() => refusePriceToFollow(new Map())).not.toThrow()
  })

  it('refuses each line whose price is to follow, in words, as a hard stop', () => {
    const lines = new Map([
      ['a', price('SEED-JKT-01-BLK', 'SO-0001', false)],
      ['b', price('SEED-JKT-02-RED', 'SO-0001', true)],
      ['c', price(null, 'SO-0002', true)],
    ])
    let refusal: unknown
    try {
      refusePriceToFollow(lines)
    } catch (error) {
      refusal = error
    }
    expect(refusal).toBeInstanceOf(DomainError)
    const error = refusal as DomainError
    expect(error.code).toBe('conflict')
    expect(error.message).toBe('The price of SEED-JKT-02-RED of order SO-0001, Made-up jacket Black of order SO-0002 is still to follow: a price holder sets it first (Prices, or an amendment of the order), then it is invoiced.')
    expect(error.issues?.map((issue) => issue.path)).toEqual(['check/PRICE_TO_FOLLOW', 'check/PRICE_TO_FOLLOW'])
  })
})
