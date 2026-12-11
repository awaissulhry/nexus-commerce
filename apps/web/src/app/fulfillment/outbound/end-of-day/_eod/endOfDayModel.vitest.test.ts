import { describe, expect, it } from 'vitest'
import type { Pickup } from '../../carriers/_carriers/pickupsMetricsModel'
import type { ShipRow } from '../../shipments/_ship/shipmentsModel'
import { VOID_UNSURE } from '../../shipments/_ship/printedModel'
import {
  HANDOVER_HELD, byCarrier, daySubtitle, isSameDay, isTodayPickup, phoneMoreWords, pickupCarriers, printedView, queueCounts,
  shipAsides, shipHeld, shipPlan, shippedTitle, tiles, todayPickups,
} from './endOfDayModel'

// Wednesday 9 December 2026, 15:00 in the screen's time.
const NOW = new Date(2026, 11, 9, 15, 0)
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).toISOString()

const row = (id: string, carrierCode: string, labelPrintedAt: string, extra: Partial<ShipRow> = {}): ShipRow => ({
  id, orderId: `o-${id}`, status: 'LABEL_PRINTED', carrierCode, createdAt: labelPrintedAt, labelPrintedAt, items: [], ...extra,
})

const pickup = (id: string, extra: Partial<Pickup>): Pickup => ({
  id, warehouseId: 'w1', isRecurring: false, daysOfWeek: null, scheduledFor: null, windowStart: '16:00', windowEnd: '18:00', notes: null,
  externalRef: null, status: 'ACTIVE', lastDispatchAt: null, lastDispatchErr: null, createdAt: at(8, 9), ...extra,
})
const WAREHOUSES = [{ id: 'w1', code: 'IT-MAIN', name: 'Main' }]

describe('end of day — the tiles', () => {
  it('reads the Ship queue counts from the pending-orders answer, or none', () => {
    expect(queueCounts({ counts: { overdue: 3, today: 5, tomorrow: 1 } })).toEqual({ overdue: 3, today: 5 })
    expect(queueCounts({ counts: {} })).toBeNull()
    expect(queueCounts(null)).toBeNull()
  })
  it('four tiles in the board order; a count not read stays null (no count shown)', () => {
    const t = tiles({ printed: 8, exceptions: null, queue: { overdue: 3, today: 5 } })
    expect(t.map((x) => [x.label, x.value, x.accent])).toEqual([
      ['Printed, not shipped', 8, 'warning'],
      ['Overdue on the Ship queue', 3, 'danger'],
      ['Ship by today, no parcel yet', 5, null],
      ['Exceptions', null, 'danger'],
    ])
    expect(tiles({ printed: null, exceptions: 5, queue: null }).map((x) => x.value)).toEqual([null, null, null, 5])
  })
  it('the sub-line names the day, and the warehouse when the business has one', () => {
    expect(daySubtitle(NOW, [{ code: 'IT-MAIN' }])).toBe('Wednesday 9 December · IT-MAIN')
    expect(daySubtitle(NOW, [{ code: 'IT-MAIN' }, { code: 'DE-1' }])).toBe('Wednesday 9 December')
    expect(daySubtitle(NOW, null)).toBe('Wednesday 9 December')
  })
})

describe('end of day — step 1, ship what is printed', () => {
  const rows = [
    row('p1', 'AMAZON_BUY_SHIPPING', at(9, 10)),
    row('p2', 'SENDCLOUD', at(9, 11)),
    row('p3', 'SENDCLOUD', at(8, 17)),
    row('p4', 'MANUAL', at(8, 15)),
  ]
  it('All printed and Printed today; the chips count only when the read holds every printed parcel', () => {
    const all = printedView(rows, 4, 'all', NOW)
    expect(all.shown.map((r) => r.id)).toEqual(['p1', 'p2', 'p3', 'p4'])
    expect([all.all, all.today, all.complete]).toEqual([4, 2, true])
    expect(printedView(rows, 4, 'today', NOW).shown.map((r) => r.id)).toEqual(['p1', 'p2'])
    const cut = printedView(rows, 250, 'all', NOW)
    expect([cut.all, cut.today, cut.complete]).toEqual([250, null, false])
    expect(isSameDay(null, NOW)).toBe(false)
    expect(isSameDay('not a date', NOW)).toBe(false)
  })
  it('per carrier, in the board order and words', () => {
    expect(byCarrier([...rows, row('p5', 'DHL', at(9, 9))]).map((c) => [c.name, c.text])).toEqual([
      ['Sendcloud', '2 parcels'], ['Amazon Buy Shipping', '1 parcel'], ['Manual (own courier)', '1 parcel'], ['DHL', '1 parcel'],
    ])
  })
  it('one press sends ≤ 200; a void with no known outcome and a press that did not answer are left out', () => {
    const many = Array.from({ length: 203 }, (_, i) => row(`m${i}`, 'SENDCLOUD', at(9, 9)))
    const plan = shipPlan([...many, row('v', 'SENDCLOUD', at(9, 9), { voidUnconfirmed: true })], new Set(['m0']))
    expect(plan.rows).toHaveLength(200)
    expect(plan.rows.some((r) => r.id === 'm0' || r.id === 'v')).toBe(false)
    expect([plan.left, plan.waitingVoid]).toEqual([2, 1])
    expect(shipAsides(plan)).toEqual([
      'Only parcels with a printed label move. Up to 200 at a time.',
      '2 parcels more stay for the next press.',
      '1 parcel with a void that did not answer stay: check it in Shipments first.',
    ])
    expect(shipAsides(shipPlan(rows))).toEqual(['Only parcels with a printed label move. Up to 200 at a time.'])
  })
  it('Mark all shipped is held with its reason', () => {
    const free = { permission: null, running: false, read: true }
    expect(shipHeld(shipPlan(rows), free)).toBeNull()
    expect(shipHeld(shipPlan(rows), { ...free, permission: 'No.' })).toBe('No.')
    expect(shipHeld(shipPlan(rows), { ...free, read: false })).toBe('Reading the printed parcels…')
    expect(shipHeld(shipPlan(rows), { ...free, running: true })).toBe('Marking…')
    expect(shipHeld(shipPlan([]), free)).toBe('Nothing printed waits to ship.')
    expect(shipHeld(shipPlan([row('v', 'SENDCLOUD', at(9, 9), { voidUnconfirmed: true })]), free)).toBe(VOID_UNSURE)
  })
  it('the done words, and the phone list shows three with "Show n more"', () => {
    expect(shippedTitle(1)).toBe('1 parcel marked shipped')
    expect(shippedTitle(8)).toBe('8 parcels marked shipped')
    expect(phoneMoreWords(8)).toBe('Show 5 more in Shipments')
    expect(phoneMoreWords(3)).toBeNull()
  })
})

describe('end of day — step 2, pickups today', () => {
  it('reads every carrier Nexus holds, in the board order', () => {
    expect(pickupCarriers([{ code: 'MANUAL' }, { code: 'DHL' }, { code: 'SENDCLOUD' }, { code: 'AMAZON_BUY_SHIPPING' }]))
      .toEqual(['SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'MANUAL', 'DHL'])
    expect(pickupCarriers(null)).toEqual([])
  })
  it('today = a one-time pickup for today, or a recurring one whose days hold today (Wed = 4); open ones only', () => {
    expect(isTodayPickup(pickup('a', { scheduledFor: '2026-12-09T00:00:00.000Z' }), NOW)).toBe(true)
    expect(isTodayPickup(pickup('b', { scheduledFor: '2026-12-10T00:00:00.000Z' }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('c', { isRecurring: true, daysOfWeek: 31 }), NOW)).toBe(true)
    expect(isTodayPickup(pickup('d', { isRecurring: true, daysOfWeek: 1 | 2 | 8 }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('e', { scheduledFor: '2026-12-09T00:00:00.000Z', status: 'CANCELLED' }), NOW)).toBe(false)
    expect(isTodayPickup(pickup('f', { scheduledFor: '2026-12-09T00:00:00.000Z', status: 'CANCELLATION_REQUESTED' }), NOW)).toBe(true)
  })
  it('Sendcloud rows in the carrier window words; other carriers are recorded in Nexus only; only one-time ones cancel here', () => {
    const sc = todayPickups('SENDCLOUD', [
      pickup('r', { isRecurring: true, daysOfWeek: 31, windowStart: '15:00', windowEnd: '17:00' }),
      pickup('o', { scheduledFor: '2026-12-09T00:00:00.000Z', externalRef: 'SC-1' }),
      pickup('x', { scheduledFor: '2026-12-10T00:00:00.000Z' }),
      pickup('f', { scheduledFor: '2026-12-09T00:00:00.000Z', lastDispatchErr: 'BRT refused the window.' }),
    ], WAREHOUSES, NOW)
    expect(sc.map((p) => [p.title, p.status.label, p.canCancel])).toEqual([
      ['Sendcloud · Mon–Fri 15:00–17:00', 'Active', false],
      ['Sendcloud · today 16:00–18:00', 'Booked', true],
      ['Sendcloud · today 16:00–18:00', 'Not booked', true],
    ])
    expect(sc[0].detail).toBe('Recurring · IT-MAIN · the daily job books it at 04:00 on each chosen day')
    expect(sc[2].error).toBe('BRT refused the window.')
    expect(sc[2].detail).toBe('One-time · IT-MAIN')

    const amz = todayPickups('AMAZON_BUY_SHIPPING', [pickup('a', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: '17:00', windowEnd: '18:00' })], WAREHOUSES, NOW)
    expect(amz.map((p) => [p.title, p.detail, p.status, p.canCancel])).toEqual([
      ['Amazon Buy Shipping · today 17:00–18:00', 'One-time · IT-MAIN · recorded in Nexus only', { label: 'Recorded', tone: 'neutral' }, true],
    ])
    expect(todayPickups('MANUAL', [pickup('m', { scheduledFor: '2026-12-09T00:00:00.000Z', windowStart: null, windowEnd: null })], WAREHOUSES, NOW)[0].title)
      .toBe('Manual (own courier) · today (the carrier\'s window)')
    expect(todayPickups('MANUAL', [pickup('n', { warehouseId: null, scheduledFor: '2026-12-09T00:00:00.000Z' })], WAREHOUSES, NOW)[0].detail)
      .toBe('One-time · No warehouse · recorded in Nexus only')
    expect(todayPickups('SENDCLOUD', [pickup('n', { warehouseId: null, scheduledFor: '2026-12-09T00:00:00.000Z' })], WAREHOUSES, NOW)[0].detail)
      .toBe('One-time · Sendcloud default')
  })
})

describe('end of day — step 3, handover list', () => {
  it('printing it is Coming later, in words', () => {
    expect(HANDOVER_HELD).toBe('Coming later: a manifest per carrier needs a new endpoint.')
  })
})
