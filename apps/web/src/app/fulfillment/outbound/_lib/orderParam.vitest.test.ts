/** Outbound v2 order popup address (P1 §2e): `?order=&parcel=`, the old `?drawer=` / `?id=`, and J/K neighbours. */
import { describe, expect, it } from 'vitest'
import { orderHref, orderNeighbours, parseOrderParam, withOrder } from './orderParam'

describe('parseOrderParam', () => {
  it('reads the order and its parcel', () => {
    expect(parseOrderParam('?order=o1&parcel=s1&tab=held')).toEqual({ order: 'o1', parcel: 's1', legacyDrawer: null, legacyShipment: null })
    expect(parseOrderParam(new URLSearchParams('order=o1'))).toEqual({ order: 'o1', parcel: null, legacyDrawer: null, legacyShipment: null })
    expect(parseOrderParam({ order: ['o1', 'o2'], parcel: 's1' })).toMatchObject({ order: 'o1', parcel: 's1' })
  })
  it('a parcel without an order opens nothing; blank values are none', () => {
    expect(parseOrderParam('parcel=s1')).toEqual({ order: null, parcel: null, legacyDrawer: null, legacyShipment: null })
    expect(parseOrderParam('order=%20&drawer=')).toEqual({ order: null, parcel: null, legacyDrawer: null, legacyShipment: null })
  })
  it('names the old addresses so the host can replace them', () => {
    expect(parseOrderParam('drawer=o9&tab=held')).toMatchObject({ order: null, legacyDrawer: 'o9' })
    expect(parseOrderParam('id=s9')).toMatchObject({ order: null, legacyShipment: 's9' })
    // ?order= wins over an old key left in the address.
    expect(parseOrderParam('order=o1&drawer=o9&id=s9')).toMatchObject({ order: 'o1', legacyDrawer: null, legacyShipment: null })
  })
})

describe('withOrder and orderHref', () => {
  it('opens, moves and closes the popup, keeping every other key in place', () => {
    expect(withOrder('tab=held&urgency=today', 'o1')).toBe('tab=held&urgency=today&order=o1')
    expect(withOrder('tab=held&order=o1&parcel=s1', 'o2')).toBe('tab=held&order=o2')
    expect(withOrder('tab=held&order=o1', 'o1', 's2')).toBe('tab=held&order=o1&parcel=s2')
    expect(withOrder('?tab=held&order=o1&parcel=s1', null)).toBe('tab=held')
    expect(withOrder('order=o1', null)).toBe('')
  })
  it('drops the old keys when it writes', () => {
    expect(withOrder('drawer=o9&tab=held', 'o9')).toBe('tab=held&order=o9')
    expect(withOrder('id=s9', 'o9', 's9')).toBe('order=o9&parcel=s9')
  })
  it('builds a link to a page with the popup open', () => {
    expect(orderHref('/fulfillment/outbound', 'o1')).toBe('/fulfillment/outbound?order=o1')
    expect(orderHref('/fulfillment/outbound/shipments?tab=in_transit', 'o1', 's1')).toBe('/fulfillment/outbound/shipments?tab=in_transit&order=o1&parcel=s1')
  })
})

describe('orderNeighbours (J/K)', () => {
  const ids = ['a', 'b', 'c']
  it('names the order before and after, and "n of m"', () => {
    expect(orderNeighbours(ids, 'b')).toEqual({ position: 2, total: 3, prev: 'a', next: 'c' })
    expect(orderNeighbours(ids, 'a')).toEqual({ position: 1, total: 3, prev: null, next: 'b' })
    expect(orderNeighbours(ids, 'c', { total: 64, offset: 50 })).toEqual({ position: 53, total: 64, prev: 'b', next: null })
  })
  it('an order not in the list has no place and no neighbours', () => {
    expect(orderNeighbours(ids, 'z')).toEqual({ position: null, total: 3, prev: null, next: null })
  })
})
