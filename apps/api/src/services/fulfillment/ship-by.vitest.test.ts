/**
 * Outbound T13 — ship-by.ts: one ship-by per channel, where it came from, and the merge a re-import uses.
 */
import { describe, expect, it } from 'vitest'
import { weAreClosed } from '../returns/desk/steps.js'
import {
  addRomeBusinessDaysEndOfDay, amazonShipBy, ebayChannelShipByDate, ebayShipBy, etsyExpectedShipSeconds, etsyShipBy,
  mergeShipBy, shopifyShipBy,
} from './ship-by.js'

const d = (iso: string) => new Date(iso)

describe('Shopify — purchase + 1 business day, Europe/Rome, end of that day (D5)', () => {
  it.each([
    ['Mon 10:00 Rome → Tue', '2026-12-14T09:00:00.000Z', '2026-12-15T22:59:59.999Z'],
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
  ])('%s', (_label, purchase, expected) => {
    expect(shopifyShipBy(d(purchase))).toEqual({ shipByDate: d(expected), shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it.each([
    ['24 Dec 2026 (Thu): Christmas, 26 Dec and Sunday → Mon 28 Dec', '2026-12-24T10:00:00.000Z', '2026-12-28T22:59:59.999Z'],
    ['31 Dec 2026 (Thu): New Year and the weekend → Mon 4 Jan', '2026-12-31T10:00:00.000Z', '2027-01-04T22:59:59.999Z'],
    ['31 Dec 23:30Z is 1 Jan 00:30 Rome → Mon 4 Jan', '2026-12-31T23:30:00.000Z', '2027-01-04T22:59:59.999Z'],
    ['5 Jan 2027 (Tue): Epiphany → Thu 7 Jan', '2027-01-05T10:00:00.000Z', '2027-01-07T22:59:59.999Z'],
    ['6 Jan 2027, bought on the holiday → Thu 7 Jan', '2027-01-06T10:00:00.000Z', '2027-01-07T22:59:59.999Z'],
    ['25 Mar 2027 (Thu) → Good Friday, a working day in Italy', '2027-03-25T10:00:00.000Z', '2027-03-26T22:59:59.999Z'],
    ['26 Mar 2027 (Fri): Easter Monday, and the clock goes to summer time → Tue 30 Mar', '2027-03-26T10:00:00.000Z', '2027-03-30T21:59:59.999Z'],
    ['1 Oct 2027 (Fri): 4 Oct, a holiday since 2026 → Tue 5 Oct', '2027-10-01T10:00:00.000Z', '2027-10-05T21:59:59.999Z'],
    ['29 Oct 2027 (Fri): 1 Nov, and the clock goes to winter time → Tue 2 Nov', '2027-10-29T10:00:00.000Z', '2027-11-02T22:59:59.999Z'],
    ['14 Aug 2026 (Fri): 15 Aug is a Saturday → Mon 17 Aug', '2026-08-14T10:00:00.000Z', '2026-08-17T21:59:59.999Z'],
    ['14 Aug 2028 (Mon): 15 Aug is a Tuesday → Wed 16 Aug', '2028-08-14T10:00:00.000Z', '2028-08-16T21:59:59.999Z'],
    ['4 Dec 2026 (Fri) → Mon 7 Dec: the day of the patron of one town (Milan) is no national holiday', '2026-12-04T10:00:00.000Z', '2026-12-07T22:59:59.999Z'],
    ['7 Dec 2026 (Mon): 8 Dec → Wed 9 Dec', '2026-12-07T09:00:00.000Z', '2026-12-09T22:59:59.999Z'],
  ])('a holiday of Italy is no working day — %s', (_label, purchase, expected) => {
    expect(shopifyShipBy(d(purchase))).toEqual({ shipByDate: d(expected), shipBySource: 'BUSINESS_DAY_RULE' })
  })

  it('five years, day by day: never earlier than the old rule (weekends only), and never a day the parcel of a swap would skip', () => {
    for (let at = d('2026-01-01T10:00:00.000Z').getTime(); at < d('2031-01-01T00:00:00.000Z').getTime(); at += 86_400_000) {
      const shipBy = shopifyShipBy(new Date(at)).shipByDate!
      let day = at
      do { day += 86_400_000 } while ([0, 6].includes(new Date(day).getUTCDay()))
      expect(shipBy.toISOString().slice(0, 10) >= new Date(day).toISOString().slice(0, 10), new Date(at).toISOString()).toBe(true)
      expect(weAreClosed(shipBy, 'Europe/Rome'), shipBy.toISOString()).toBe(false)
      // Every day between the two is one on which nobody is here.
      for (let t = at + 86_400_000; t < shipBy.getTime() - 86_400_000; t += 86_400_000) expect(weAreClosed(new Date(t), 'Europe/Rome'), new Date(t).toISOString()).toBe(true)
    }
  })

  it('more business days count working days only; no purchase date is UNKNOWN', () => {
    expect(addRomeBusinessDaysEndOfDay(d('2026-12-30T12:00:00.000Z'), 3)).toEqual(d('2027-01-05T22:59:59.999Z'))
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

  it('our own estimate knows no holiday: eBay has its own calendar, and a later guess could send a parcel late there', () => {
    expect(ebayShipBy({ channelShipByDate: null, purchaseDate: d('2026-12-31T10:00:00Z') })).toEqual({ shipByDate: d('2027-01-01T10:00:00Z'), shipBySource: 'HANDLING_TIME' })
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

describe('a day that the channel gives stays, also on a holiday', () => {
  const newYear = d('2027-01-01T22:59:59.000Z')
  it('Amazon, eBay and Etsy: exactly their moment', () => {
    const kept = { shipByDate: newYear, shipBySource: 'CHANNEL' }
    expect(amazonShipBy(newYear)).toEqual(kept)
    expect(ebayShipBy({ channelShipByDate: newYear, purchaseDate: d('2026-12-31T10:00:00Z') })).toEqual(kept)
    expect(etsyShipBy([newYear.getTime() / 1000])).toEqual(kept)
    expect(mergeShipBy(kept, shopifyShipBy(d('2026-12-31T10:00:00Z')))).toEqual(kept)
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
