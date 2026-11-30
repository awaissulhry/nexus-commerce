import { describe, expect, it } from 'vitest'
import { shipToOfDelivery } from './deliver-to'

/** owr-s3-1 (Deliver directly): the brand's delivery copy as a shipment's ship-to snapshot (SalesOrder.shipTo's shape). */
describe('shipToOfDelivery (owr-s3-1)', () => {
  it('splits the street lines, takes a two-letter country as its code, leaves empty parts out', () => {
    expect(shipToOfDelivery({ name: 'Rider Example', lines: 'Via Example 1\nScala B\nInterno 4', postcode: '20100', city: 'Milano', country: 'it', phone: '+39 02 0000' })).toEqual({
      name: 'Rider Example',
      line1: 'Via Example 1',
      line2: 'Scala B, Interno 4',
      postalCode: '20100',
      city: 'Milano',
      country: 'IT',
      phone: '+39 02 0000',
    })
    expect(shipToOfDelivery({ name: 'Shop Example', lines: 'Via Example 2', postcode: null, city: 'Torino', country: 'Italia', phone: null })).toEqual({ name: 'Shop Example', line1: 'Via Example 2', city: 'Torino', country: 'Italia' })
  })
})
