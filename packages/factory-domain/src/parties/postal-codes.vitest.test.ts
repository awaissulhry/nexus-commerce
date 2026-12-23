import { describe, expect, it } from 'vitest'
import { postalAddressOf } from '../shipping/ddt'
import { addressProblems, normaliseAddress } from './addresses'
import { hasPostalCodes } from './postal-codes'

/** A country without postal codes: an address there is complete without one, on the party and on a paper. Made-up data. */

const dubai = { line1: '12 Seed Road', city: 'Dubai', country: 'AE' }

describe('an address in a country without postal codes', () => {
  it('is complete without one; elsewhere it is asked', () => {
    expect([hasPostalCodes('ae'), hasPostalCodes('HK'), hasPostalCodes('IT'), hasPostalCodes('GB'), hasPostalCodes(null)]).toEqual([false, false, true, true, true])
    expect(postalAddressOf(dubai)).toEqual({ ...dubai, line2: null, postalCode: '', province: null })
    expect(postalAddressOf({ ...dubai, country: 'DE' })).toBeNull()
    expect(postalAddressOf({ ...dubai, postalCode: '10115', country: 'DE' })).toMatchObject({ postalCode: '10115' })
  })
  it('is taken as a customer’s address, and one with a wrong code is not', () => {
    const typed = (more: Record<string, unknown>) => addressProblems(normaliseAddress({ kinds: ['REGISTERED'], name: null, line2: null, province: null, contactName: null, phone: null, deliveryNotes: null, postalCode: '', ...dubai, ...more } as never)).map((issue) => issue.path)
    expect(typed({})).toEqual([])
    expect(typed({ country: 'DE' })).toEqual(['postalCode'])
    expect(typed({ postalCode: '??' })).toEqual(['postalCode'])
  })
})
