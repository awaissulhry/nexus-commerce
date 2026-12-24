/** What the buyer's parcel page says: pure rules, invented parcels. A new day is only ever the carrier's own. */
import { describe, expect, it } from 'vitest'
import { carrierDayOf, dayIn, parcelWay, type ParcelFacts, type ParcelScan } from './parcel-view.js'

const at = (iso: string) => new Date(iso)
const scan = (code: string, iso: string, over: Partial<ParcelScan> = {}): ParcelScan => ({ code, occurredAt: at(iso), location: null, expectedDay: null, ...over })
const NOW = at('2027-01-07T12:00:00Z')
const facts = (over: Partial<ParcelFacts> = {}): ParcelFacts => ({
  status: 'IN_TRANSIT', orderedAt: at('2027-01-05T13:20:00Z'), packedAt: at('2027-01-06T08:30:00Z'), shippedAt: at('2027-01-06T16:45:00Z'), deliveredAt: null, promisedAt: at('2027-01-08T22:59:00Z'), timeZone: 'Europe/Rome',
  scans: [scan('IN_TRANSIT', '2027-01-07T04:12:00Z', { location: 'Bologna' }), scan('PICKED_UP', '2027-01-06T16:45:00Z', { location: 'Vicenza' })], ...over,
})
const steps = (over: Partial<ParcelFacts>) => parcelWay(facts(over), NOW).steps.map((step) => `${step.key}:${step.is}`)

describe('where the parcel is', () => {
  it('on the way, for the day we said', () => {
    const way = parcelWay(facts(), NOW)
    expect(way).toMatchObject({ state: 'way', promisedDay: '2027-01-08', newDay: null, nowPlace: 'Bologna', deliveredAt: null })
    expect(way.steps.map((step) => `${step.key}:${step.is}`)).toEqual(['order:done', 'packed:done', 'left:done', 'way:now', 'driver:next', 'door:next'])
    expect(way.steps[3].at).toBe('2027-01-07T04:12:00.000Z')
    expect(way.steps[4].at).toBeNull()
  })
  it('🔴 a new day only when the carrier says one', () => {
    const later = parcelWay(facts({ scans: [scan('IN_TRANSIT', '2027-01-07T07:10:00Z', { expectedDay: '2027-01-11' })] }), NOW)
    expect(later).toMatchObject({ state: 'late', promisedDay: '2027-01-08', newDay: '2027-01-11' })
    // The day is over and the carrier says nothing: late, and no day is made up.
    expect(parcelWay(facts(), at('2027-01-10T12:00:00Z'))).toMatchObject({ state: 'late', newDay: null })
    // The carrier's own new day is over too: that is no news any more.
    expect(parcelWay(facts({ scans: [scan('IN_TRANSIT', '2027-01-07T07:10:00Z', { expectedDay: '2027-01-11' })] }), at('2027-01-13T12:00:00Z'))).toMatchObject({ state: 'late', newDay: null })
  })
  it('the evening of the promised day is not late, the next morning is', () => {
    expect(parcelWay(facts(), at('2027-01-08T22:30:00Z')).state).toBe('way') // 23:30 in Rome
    expect(parcelWay(facts(), at('2027-01-08T23:30:00Z')).state).toBe('late') // 00:30 in Rome, the 9th
  })
  it('an earlier day of the carrier is good news, not late', () => {
    expect(parcelWay(facts({ scans: [scan('IN_TRANSIT', '2027-01-07T07:10:00Z', { expectedDay: '2027-01-07' })] }), NOW)).toMatchObject({ state: 'way', newDay: '2027-01-07' })
  })
  it('without any day it is on the way, and no day is said', () => {
    expect(parcelWay(facts({ promisedAt: null }), NOW)).toMatchObject({ state: 'way', promisedDay: null, newDay: null })
  })
  it('here, packed, back, a problem, nobody at home', () => {
    expect(parcelWay(facts({ status: 'DELIVERED', deliveredAt: at('2027-01-07T10:42:00Z') }), NOW)).toMatchObject({ state: 'here', deliveredAt: '2027-01-07T10:42:00.000Z' })
    expect(steps({ status: 'DELIVERED', deliveredAt: at('2027-01-07T10:42:00Z') })).toEqual(['order:done', 'packed:done', 'left:done', 'way:done', 'driver:done', 'door:done'])
    expect(parcelWay(facts({ status: 'PACKED', shippedAt: null, scans: [] }), NOW).state).toBe('soon')
    expect(steps({ status: 'PACKED', shippedAt: null, scans: [] })).toEqual(['order:done', 'packed:now', 'left:next', 'way:next', 'driver:next', 'door:next'])
    expect(steps({ status: 'READY_TO_PICK', packedAt: null, shippedAt: null, scans: [] })).toEqual(['order:now', 'packed:next', 'left:next', 'way:next', 'driver:next', 'door:next'])
    expect(parcelWay(facts({ status: 'RETURNED' }), NOW).state).toBe('back')
    expect(parcelWay(facts({ status: 'CANCELLED', shippedAt: null, scans: [] }), NOW).state).toBe('cancelled')
    expect(parcelWay(facts({ scans: [scan('EXCEPTION', '2027-01-07T09:00:00Z')] }), NOW).state).toBe('problem')
    expect(parcelWay(facts({ scans: [scan('DELIVERY_ATTEMPTED', '2027-01-07T09:00:00Z')] }), NOW)).toMatchObject({ state: 'missed' })
    expect(steps({ scans: [scan('OUT_FOR_DELIVERY', '2027-01-07T07:00:00Z')] })).toEqual(['order:done', 'packed:done', 'left:done', 'way:done', 'driver:now', 'door:next'])
  })
})

describe('days', () => {
  it('reads the carrier\'s day, and nothing that is none', () => {
    expect(carrierDayOf({ expected_delivery_date: '2027-01-11' })).toBe('2027-01-11')
    expect(carrierDayOf({ expected_delivery_date: '2027-01-11T09:00:00Z' })).toBe('2027-01-11')
    for (const wrong of [null, {}, { expected_delivery_date: null }, { expected_delivery_date: 'soon' }, { expected_delivery_date: '2027-02-31' }, { expected_delivery_date: 20270111 }]) expect(carrierDayOf(wrong)).toBeNull()
  })
  it('a day is the day where the buyer lives', () => {
    expect(dayIn(at('2027-01-08T23:30:00Z'), 'Europe/Rome')).toBe('2027-01-09')
    expect(dayIn(at('2027-01-08T23:30:00Z'), 'Europe/London')).toBe('2027-01-08')
  })
})
