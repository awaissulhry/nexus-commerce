/**
 * Carrier window › Pickups (O31bCarrierPickups) and Metrics (O31cCarrierMetrics): the rows of GET …/pickups, the cancel's
 * words and answers, the tiles of GET …/metrics (live or kept), and the window's tabs now that both are built.
 */
import { moneyNotes } from './pickupsMetricsModel'
import { describe, expect, it } from 'vitest'
import { carrierTabs, parseCarrierParams } from './carrierWindowModel'
import type { PickupWarehouse } from './pickupForm'
import {
  cancelKeepsKey, cancelNotice, cancelOutcome, cancelWords, isOpenPickup, marketBars, marketWords, metricTiles, metricsAge, metricsPath, offersNexusOnly, pickupRows, freshNotice,
  type CarrierMetrics, type Pickup,
} from './pickupsMetricsModel'
import { dayWords } from '../../../_lib/whenWords'

const NOW = new Date(2026, 11, 11, 10, 0).getTime()
const WH: PickupWarehouse[] = [{ id: 'w1', code: 'IT-MAIN', name: 'Main' }, { id: 'w2', code: 'IT-NORD', name: 'North' }]
const base: Pickup = {
  id: 'p', warehouseId: 'w1', isRecurring: false, daysOfWeek: null, scheduledFor: null, windowStart: null, windowEnd: null, notes: null,
  externalRef: null, status: 'ACTIVE', lastDispatchAt: null, lastDispatchErr: null, createdAt: '2026-12-01T09:00:00.000Z',
}

describe('the pickups', () => {
  it('a weekly pickup: Every Mon–Fri, its window, Active, booked each morning by the daily job', () => {
    const [r] = pickupRows([{ ...base, id: 'p1', isRecurring: true, daysOfWeek: 31, windowStart: '16:00', windowEnd: '18:00' }], WH, NOW)
    expect(r).toMatchObject({
      when: 'Every Mon–Fri', time: '16:00–18:00', warehouse: 'IT-MAIN', status: { label: 'Active', tone: 'success' },
      ref: 'Booked each morning', refMono: false, last: 'The daily job books it early on each chosen day, not on a national holiday', open: true, recurring: true,
    })
    const [today] = pickupRows([{ ...base, isRecurring: true, daysOfWeek: 31, externalRef: 'SC-PU-1', lastDispatchAt: new Date(2026, 11, 11, 4, 0).toISOString() }], WH, NOW)
    expect(today).toMatchObject({ ref: 'SC-PU-1', refMono: true, last: 'Booked by the daily job Today 04:00' })
  })

  it('a one-time pickup: Once · its day, Booked with Sendcloud\'s id, when it was sent', () => {
    const [r] = pickupRows([{
      ...base, id: 'p2', warehouseId: 'w2', scheduledFor: '2026-12-10T00:00:00.000Z', windowStart: '14:00', windowEnd: '16:00',
      externalRef: 'SC-PU-88231', lastDispatchAt: new Date(2026, 11, 10, 9, 15).toISOString(),
    }], WH, NOW)
    expect(r).toMatchObject({ when: 'Once · Thu 10 Dec', time: '14:00–16:00', warehouse: 'IT-NORD', status: { label: 'Booked', tone: 'info' }, ref: 'SC-PU-88231', last: 'Sent to Sendcloud Yesterday 09:15' })
    expect(dayWords('2027-01-04T00:00:00.000Z', { now: NOW, timeZone: 'UTC' })).toBe('Mon 4 Jan 2027')
  })

  it('the states: a refused cancel keeps it open with Sendcloud\'s words; cancelling and cancelled', () => {
    const rows = pickupRows([
      { ...base, id: 'gone', status: 'CANCELLED', externalRef: 'SC-1' },
      { ...base, id: 'err', externalRef: 'SC-2', lastDispatchErr: 'Sendcloud refused the cancel: too late.' },
      { ...base, id: 'asking', status: 'CANCELLATION_REQUESTED', externalRef: 'SC-3' },
      { ...base, id: 'bare', warehouseId: null },
      { ...base, id: 'lost', warehouseId: 'nope', windowStart: '09:00' },
    ], WH, NOW)
    // Open first.
    expect(rows.map((r) => r.id)).toEqual(['err', 'asking', 'bare', 'lost', 'gone'])
    expect(rows[0]).toMatchObject({ status: { label: 'Booked' }, last: 'Sendcloud refused the cancel: too late.', lastFailed: true, open: true })
    expect(rows[1]).toMatchObject({ status: { label: 'Cancelling', tone: 'neutral' }, last: 'Sendcloud Support is cancelling it with the carrier', open: true })
    expect(rows[2]).toMatchObject({ warehouse: 'Sendcloud default', status: { label: 'Not booked' }, time: 'Carrier\'s window', ref: '—' })
    expect(rows[3]).toMatchObject({ warehouse: 'A warehouse that no longer exists', time: 'From 09:00' })
    expect(rows[4]).toMatchObject({ status: { label: 'Cancelled', tone: 'neutral' }, open: false })
    expect(isOpenPickup({ status: 'CANCELLED' })).toBe(false)
  })
})

describe('the cancel', () => {
  it('decides the key: only an unknown outcome keeps it; a refusal offering Nexus only is a real answer, even as a 502', () => {
    const REUSED = { error: 'This Idempotency-Key was already used for a different request.' }
    expect(cancelOutcome(200, { ok: true }, false)).toBe('done')
    expect(cancelOutcome(409, { error: 'too late', canCancelInNexusOnly: true }, false)).toBe('offer-nexus-only')
    expect(cancelOutcome(502, { error: 'unreachable', canCancelInNexusOnly: true }, false)).toBe('offer-nexus-only')
    expect(cancelOutcome(422, REUSED, false)).toBe('reused')
    expect(cancelOutcome(500, { error: 'db down' }, false)).toBe('unknown')
    expect(cancelOutcome(500, null, true)).toBe('unknown')
    expect(cancelOutcome(504, null, false)).toBe('unknown')
    expect(cancelOutcome(404, { error: 'Pickup not found' }, false)).toBe('refused')
    expect(cancelKeepsKey('unknown')).toBe(true)
    for (const o of ['done', 'offer-nexus-only', 'reused', 'refused'] as const) expect(cancelKeepsKey(o)).toBe(false)
  })

  it('says what the API does: Sendcloud first for a booking it holds; a weekly series stops in Nexus', () => {
    expect(cancelWords({ recurring: false, refMono: true }).body).toMatch(/^Nexus asks Sendcloud to cancel it first/)
    expect(cancelWords({ recurring: false, refMono: false }).body).toMatch(/cancelled in Nexus only/)
    expect(cancelWords({ recurring: true, refMono: false }).subtitle).toBe('A weekly pickup books nothing more.')
    expect(cancelWords({ recurring: true, refMono: false })).toMatchObject({ keep: 'Keep it', confirm: 'Cancel pickup' })
  })

  it('reads the answers: cancelled, asked of Sendcloud Support, in Nexus only, refused', () => {
    expect(cancelNotice(true, { ok: true, message: 'Cancelled at Sendcloud and in Nexus.', pickup: { status: 'CANCELLED' } }, false))
      .toEqual({ tone: 'success', title: 'Pickup cancelled', description: 'Cancelled at Sendcloud and in Nexus.' })
    expect(cancelNotice(true, { ok: true, message: 'Sendcloud Support is cancelling it.', pickup: { status: 'CANCELLATION_REQUESTED' } }, false))
      .toMatchObject({ tone: 'info', title: 'Cancel asked' })
    expect(cancelNotice(true, { ok: true, pickup: { status: 'CANCELLED' } }, true)).toMatchObject({ tone: 'warning', title: 'Pickup cancelled in Nexus only' })
    expect(cancelNotice(false, { error: 'Pickup not found' }, false)).toMatchObject({ tone: 'danger', description: 'Pickup not found' })
    expect(offersNexusOnly({ error: 'Sendcloud says: too late.', canCancelInNexusOnly: true })).toBe(true)
    expect(offersNexusOnly({ error: 'Pickup not found' })).toBe(false)
    expect(offersNexusOnly(null)).toBe(false)
  })
})

const live: CarrierMetrics = {
  carrierCode: 'SENDCLOUD', windowDays: 30, shipmentCount: 1284, totalCostCents: 796_080, avgCostCents: 620, onTimeCount: 1210, lateCount: 74,
  lateRate: 74 / 1284, deliveredCount: 1200, avgDeliveryHours: 31, byMarketplace: [{ marketplace: 'IT', count: 900 }, { marketplace: 'unknown', count: 1 }],
}
const kept: CarrierMetrics = { ...live, deliveredCount: 0, byMarketplace: [], _cache: { hit: true, computedAt: '2026-12-11T06:00:00.000Z', ageHours: 3 } }

describe('the metrics', () => {
  it('five tiles as drawn (O31c: on time is its own bar); Delivered is not known from the kept numbers', () => {
    expect(metricTiles(live).map(({ label, value }) => ({ label, value }))).toEqual([
      { label: 'Shipments', value: '1,284' }, { label: 'Average cost', value: '€6.20' },
      { label: 'Late', value: '74' }, { label: 'Delivered', value: '1,200' }, { label: 'Time to deliver', value: '31 h' },
    ])
    expect(metricTiles(kept).find((t) => t.label === 'Delivered')?.value).toBe('—')
    // The kept numbers hold the median, a fresh read the average: the tile says which.
    expect(metricTiles(kept)[4]).toMatchObject({ label: 'Median time to deliver', value: '31 h' })
    expect(metricTiles(live)[4].title).toMatch(/average/)
    const none = metricTiles({ ...live, avgCostCents: null, lateRate: null, onTimeCount: 0, lateCount: 0, avgDeliveryHours: null })
    expect(none.map((t) => t.value)).toEqual(['1,284', '—', '—', '1,200', '—'])
    // R12: no stored cost reads '—' and says why.
    expect(none[1]).toEqual({ label: 'Average cost', value: '—', title: 'No cost stored' })
  })

  it('how old the numbers are, and the split by market only from a live read', () => {
    expect(metricsAge(live)).toBe('Read just now')
    expect(metricsAge(kept)).toBe('Saved 3 h ago · kept up to 25 h')
    expect(metricsAge({ ...kept, _cache: { computedAt: '', ageHours: 0 } })).toBe('Saved just now · kept up to 25 h')
    expect(marketBars(live)).toEqual([{ id: 'IT', label: 'IT', value: 900, valueText: '900', tone: 'cat-1' }, { id: 'unknown', label: 'No market', value: 1, valueText: '1', tone: 'cat-1' }])
    expect(marketBars(kept)).toBeNull()
    // Raw keys are said as people say them: the market code stays, eBay's channel-wide key is "any market".
    expect(marketBars({ ...live, byMarketplace: [{ marketplace: 'DE', count: 2 }, { marketplace: 'EBAY-GLOBAL', count: 3 }] })?.map((m) => m.label))
      .toEqual(['eBay · any market', 'DE'])
    expect(marketWords('EBAY-GLOBAL')).toBe('eBay · any market')
    expect(marketWords('shopify-global')).toBe('Shopify · any market')
    expect(marketWords('IT')).toBe('IT')
    expect(marketWords('GLOBAL')).toBe('Any market')
    expect(marketWords('unknown')).toBe('No market')
    expect(marketWords(null)).toBe('No market')
    expect(marketWords('')).toBe('No market')
  })

  it('reads the window, fresh on Refresh, and says what Refresh did', () => {
    expect(metricsPath('MANUAL', 7, false)).toBe('/api/fulfillment/carriers/MANUAL/metrics?windowDays=7')
    expect(metricsPath('SENDCLOUD', 90, true)).toBe('/api/fulfillment/carriers/SENDCLOUD/metrics?windowDays=90&fresh=1')
    expect(freshNotice(true, null)).toMatchObject({ tone: 'success', title: 'Numbers read again' })
    expect(freshNotice(false, 'boom')).toMatchObject({ tone: 'danger', description: 'boom' })
  })
})

describe('the window\'s tabs', () => {
  it('Pickups is Sendcloud\'s only; Metrics is on all three', () => {
    expect(carrierTabs('SENDCLOUD').map((t) => t.id)).toContain('pickups')
    for (const code of ['SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'MANUAL'] as const) expect(carrierTabs(code).map((t) => t.id)).toContain('metrics')
    expect(parseCarrierParams('carrier=AMAZON_BUY_SHIPPING&tab=pickups').tab).toBe('connect')
  })
})

describe('labels in other money', () => {
  it('say how they count: at the rate of their day, or apart in their own money; nothing when all are in euro', () => {
    expect(moneyNotes({})).toEqual([])
    expect(moneyNotes({ foreign: { converted: [], apart: [] } })).toEqual([])
    expect(moneyNotes({ foreign: { converted: [{ currency: 'GBP', count: 2 }], apart: [{ currency: 'SEK', count: 1, totalCostCents: 12000 }] } })).toEqual([
      '2 labels in GBP count in euro, each at the rate of its day.', expect.stringMatching(/^1 label in SEK for .*120\.00.* is not in the average: Nexus keeps no rate for SEK\.$/),
    ])
  })
})
