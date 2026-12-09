/**
 * Outbound T13 — ship-by.ts: one ship-by per channel, where it came from, and the merge a re-import uses.
 */
import { describe, expect, it } from 'vitest'
import {
  addRomeBusinessDaysEndOfDay, amazonShipBy, ebayChannelShipByDate, ebayShipBy, etsyExpectedShipSeconds, etsyShipBy,
  mergeShipBy, shopifyShipBy,
} from './ship-by.js'

const d = (iso: string) => new Date(iso)

describe('Shopify — purchase + 1 business day, Europe/Rome, end of that day (D5)', () => {
  it.each([
    ['Mon 10:00 Rome → Tue', '2026-12-07T09:00:00.000Z', '2026-12-08T22:59:59.999Z'],
    ['Thu → Fri', '2026-12-10T12:00:00.000Z', '2026-12-11T22:59:59.999Z'],
    ['Fri → Mon', '2026-12-11T15:00:00.000Z', '2026-12-14T22:59:59.999Z'],
    ['Sat → Mon', '2026-12-12T10:00:00.000Z', '2026-12-14T22:59:59.999Z'],
    ['Sun → Mon', '2026-12-13T20:00:00.000Z', '2026-12-14T22:59:59.999Z'],
    ['Thu 23:30 Rome (22:30Z) is still Thursday → Fri', '2026-12-10T22:30:00.000Z', '2026-12-11T22:59:59.999Z'],
    ['Thu 23:30Z is Fri 00:30 Rome → Mon', '2026-12-10T23:30:00.000Z', '2026-12-14T22:59:59.999Z'],
    ['Fri 23:30Z is Sat 00:30 Rome → Mon', '2026-12-11T23:30:00.000Z', '2026-12-14T22:59:59.999Z'],
    ['Sun 23:30Z is Mon 00:30 Rome → Tue', '2026-12-13T23:30:00.000Z', '2026-12-15T22:59:59.999Z'],
    ['summer time (CEST, UTC+2): Wed → Thu', '2026-07-15T10:00:00.000Z', '2026-07-16T21:59:59.999Z'],
    ['summer, Tue 22:30Z is Wed 00:30 Rome → Thu', '2026-07-14T22:30:00.000Z', '2026-07-16T21:59:59.999Z'],
    ['across the October clock change: Fri → Mon in CET', '2026-10-23T10:00:00.000Z', '2026-10-26T22:59:59.999Z'],
    ['across the March clock change: Fri → Mon in CEST', '2026-03-27T10:00:00.000Z', '2026-03-30T21:59:59.999Z'],
    ['year end: Thu 31 Dec → Fri 1 Jan (no holiday table)', '2026-12-31T10:00:00.000Z', '2027-01-01T22:59:59.999Z'],
  ])('%s', (_label, purchase, expected) => {
    expect(shopifyShipBy(d(purchase))).toEqual({ shipByDate: d(expected), shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it('more business days count weekdays only; no purchase date is UNKNOWN', () => {
    expect(addRomeBusinessDaysEndOfDay(d('2026-12-10T12:00:00.000Z'), 3)).toEqual(d('2026-12-15T22:59:59.999Z'))
    expect(shopifyShipBy(null)).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
    expect(shopifyShipBy(new Date('nope'))).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
  })
})

describe('Amazon — LatestShipDate unchanged, tagged CHANNEL', () => {
  it('keeps the date exactly; none is UNKNOWN', () => {
    expect(amazonShipBy(d('2026-12-10T22:59:59Z'))).toEqual({ shipByDate: d('2026-12-10T22:59:59Z'), shipBySource: 'CHANNEL' })
    expect(amazonShipBy('2026-12-10T22:59:59Z').shipBySource).toBe('CHANNEL')
    expect(amazonShipBy(null)).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
    expect(amazonShipBy('garbage')).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
  })
})

describe('eBay — lineItemFulfillmentInstructions.shipByDate, else purchase + handling days', () => {
  const order = (dates: unknown[]) => ({ orderId: '00-00000-00000', lineItems: dates.map((shipByDate, i) => ({ lineItemId: String(i), lineItemFulfillmentInstructions: { shipByDate } })) })

  it('the earliest readable line date is eBay\'s ship-by', () => {
    expect(ebayChannelShipByDate(order(['2026-12-12T22:59:59.000Z', '2026-12-11T22:59:59.000Z', 'bad', null]))).toEqual(d('2026-12-11T22:59:59.000Z'))
    expect(ebayChannelShipByDate(order([]))).toBeNull()
    expect(ebayChannelShipByDate({ lineItems: [{ lineItemId: '1' }] })).toBeNull()
    expect(ebayChannelShipByDate(null)).toBeNull()
  })

  it('CHANNEL when eBay sends one; HANDLING_TIME = purchase + 1 day otherwise; UNKNOWN without either', () => {
    expect(ebayShipBy({ channelShipByDate: d('2026-12-11T22:59:59Z'), purchaseDate: d('2026-12-10T10:00:00Z') })).toEqual({ shipByDate: d('2026-12-11T22:59:59Z'), shipBySource: 'CHANNEL' })
    expect(ebayShipBy({ channelShipByDate: null, purchaseDate: d('2026-12-10T10:00:00Z') })).toEqual({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: 'HANDLING_TIME' })
    expect(ebayShipBy({ channelShipByDate: null, purchaseDate: d('2026-12-10T10:00:00Z'), handlingDays: 3 }).shipByDate).toEqual(d('2026-12-13T10:00:00Z'))
    expect(ebayShipBy({ channelShipByDate: null, purchaseDate: null })).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
  })
})

describe('Etsy — expected_ship_date of the transactions', () => {
  it('reads epoch seconds leniently and takes the earliest', () => {
    expect(etsyExpectedShipSeconds({ expected_ship_date: 1765497600 })).toBe(1765497600)
    for (const bad of [undefined, null, '1765497600', 1.5, -1, 0]) expect(etsyExpectedShipSeconds({ expected_ship_date: bad })).toBeNull()
    expect(etsyShipBy([1765584000, 1765497600, null])).toEqual({ shipByDate: new Date(1765497600 * 1000), shipBySource: 'CHANNEL' })
    expect(etsyShipBy([null])).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
    expect(etsyShipBy([])).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
  })
})

describe('mergeShipBy — what a re-import stores', () => {
  const channel = { shipByDate: d('2026-12-11T22:59:59Z'), shipBySource: 'CHANNEL' }
  it('a CHANNEL date is never replaced by a rule or an estimate', () => {
    expect(mergeShipBy(channel, { shipByDate: d('2026-12-12T00:00:00Z'), shipBySource: 'BUSINESS_DAY_RULE' })).toEqual(channel)
    expect(mergeShipBy(channel, { shipByDate: d('2026-12-12T00:00:00Z'), shipBySource: 'HANDLING_TIME' })).toEqual(channel)
    expect(mergeShipBy(channel, { shipByDate: null, shipBySource: 'UNKNOWN' })).toEqual(channel)
  })
  it('a fresh CHANNEL value always wins (re-import keeps it fresh)', () => {
    const fresh = { shipByDate: d('2026-12-14T22:59:59Z'), shipBySource: 'CHANNEL' as const }
    expect(mergeShipBy(channel, fresh)).toEqual(fresh)
    expect(mergeShipBy({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: 'HANDLING_TIME' }, fresh)).toEqual(fresh)
  })
  it('a rule replaces a rule or an untagged legacy date; UNKNOWN never clears a known date; no existing row takes the new value', () => {
    const rule = { shipByDate: d('2026-12-14T22:59:59.999Z'), shipBySource: 'BUSINESS_DAY_RULE' as const }
    expect(mergeShipBy({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: null }, rule)).toEqual(rule)
    expect(mergeShipBy({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: 'HANDLING_TIME' }, { shipByDate: null, shipBySource: 'UNKNOWN' }))
      .toEqual({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: 'HANDLING_TIME' })
    expect(mergeShipBy({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: null }, { shipByDate: null, shipBySource: 'UNKNOWN' }))
      .toEqual({ shipByDate: d('2026-12-11T10:00:00Z'), shipBySource: 'UNKNOWN' })
    expect(mergeShipBy(null, rule)).toEqual(rule)
    expect(mergeShipBy({ shipByDate: null, shipBySource: null }, { shipByDate: null, shipBySource: 'UNKNOWN' })).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
  })
})
