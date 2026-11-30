import { describe, expect, it } from 'vitest'
import { ORDER_LIFE } from '../order-life'
import { worthByCurrency, worthGroupOf, WORTH_GROUP_OF_LIFE } from './customer-worth'
import { SALES_ORDER_STATUSES } from './orders'

/**
 * owr-s2-32 (C-O10c; prototype rec.js:193, 221-224) — the customer Money tab's worth rule: which orders are in work, which delivered,
 * and the net per currency (never added across currencies). Every figure is made up.
 */

describe('owr-s2-32: in work and delivered (the nine words, ONE rule)', () => {
  it('every life word has its group: past Sent and not delivered is in work; Draft, Sent and Withdrawn have no worth', () => {
    expect(Object.keys(WORTH_GROUP_OF_LIFE).sort()).toEqual([...ORDER_LIFE].sort())
    expect(ORDER_LIFE.filter((life) => WORTH_GROUP_OF_LIFE[life] === 'IN_WORK')).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED', 'AT_OUR_WAREHOUSE'])
    expect(ORDER_LIFE.filter((life) => WORTH_GROUP_OF_LIFE[life] === 'DELIVERED')).toEqual(['DELIVERED'])
    expect(ORDER_LIFE.filter((life) => WORTH_GROUP_OF_LIFE[life] === null)).toEqual(['DRAFT', 'SENT', 'WITHDRAWN'])
  })

  it('a confirmed order by its status: open ones in work, delivered and closed ones delivered, waiting for a yes and cancelled none', () => {
    const groups = Object.fromEntries(SALES_ORDER_STATUSES.map((status) => [status, worthGroupOf({ status })]))
    expect(groups).toEqual({ CONFIRMED: 'IN_WORK', IN_PRODUCTION: 'IN_WORK', READY: 'IN_WORK', PARTLY_SHIPPED: 'IN_WORK', SHIPPED: 'IN_WORK', CLOSED: 'DELIVERED', CANCELLED: null, PENDING_APPROVAL: null, DELIVERED: 'DELIVERED' })
  })

  it('a SHIPPED order is delivered once every shipment that left arrived — unless a leg waits at our warehouse', () => {
    expect(worthGroupOf({ status: 'SHIPPED', shipments: { left: 2, delivered: 1 } })).toBe('IN_WORK')
    expect(worthGroupOf({ status: 'SHIPPED', shipments: { left: 2, delivered: 2 } })).toBe('DELIVERED')
    expect(worthGroupOf({ status: 'SHIPPED', shipments: { left: 2, delivered: 2 }, atOurWarehouse: true })).toBe('IN_WORK')
    expect(worthGroupOf({ status: 'CLOSED', shipments: { left: 1, delivered: 0 } })).toBe('DELIVERED')
  })
})

describe('owr-s2-32: the worth per currency', () => {
  it('sums each group in its own currency, counts the orders, never adds two currencies; sorted by code', () => {
    const worth = worthByCurrency([
      { currency: 'EUR', net: 120_000, group: 'IN_WORK' },
      { currency: 'EUR', net: 152_000, group: 'IN_WORK' },
      { currency: 'EUR', net: 104_000, group: 'DELIVERED' },
      { currency: 'CHF', net: 50_000, group: 'DELIVERED' },
    ])
    expect(worth).toEqual([
      { currency: 'CHF', inWork: { orders: 0, net: 0 }, delivered: { orders: 1, net: 50_000 } },
      { currency: 'EUR', inWork: { orders: 2, net: 272_000 }, delivered: { orders: 1, net: 104_000 } },
    ])
  })

  it('no order: no currency (never a made-up zero line)', () => {
    expect(worthByCurrency([])).toEqual([])
  })
})
