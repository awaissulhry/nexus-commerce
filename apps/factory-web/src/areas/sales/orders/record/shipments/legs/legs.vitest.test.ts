import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../../../lib/api/errors'
import type { Leg } from './api'
import { atWarehouseIds, doneKeyOf, legActsOf, legByShipment, legChipOf, legRefusalOf, legsForAct, newLabelSaid, opensNewLabels, overridesSeen, pressPathOf, sendOnActKey, sendOnBody, sendOnLines, warningsOf } from './model'

/**
 * owb-ss3 step 3.2 (design plan § 7; settles L2, L5) — the warehouse leg, pure: the act a leg offers (once each, by the server's `may`
 * and the pack-and-send right), the shipments at our warehouse, the chip, Send on (owr-s3-5: one press, no fields, the payment's line
 * before the press) and the 409 WARNINGS of the base helper ("Send it anyway" sends `overrides`). Made-up data only.
 */

const leg = (shipmentId: string, state: Leg['state'], over: Partial<Leg> = {}): Leg => ({
  shipmentId,
  version: 3,
  warehouse: { siteId: 'wh-1', name: 'Milan warehouse', city: 'Milan' },
  state,
  arrivedAt: state === 'ON_THE_WAY' ? null : '2026-11-20T09:00:00.000Z',
  forwardedAt: state === 'SENT_ON' ? '2026-11-22T09:00:00.000Z' : null,
  forwardedWithoutLabel: false,
  label: null,
  may: { arrived: state === 'ON_THE_WAY', sendOn: state === 'AT_OUR_WAREHOUSE', label: true },
  paymentDue: false,
  ...over,
})
const SEND = { send: true }

describe('the act a leg offers now', () => {
  it('on its way: It arrived at the warehouse; at our warehouse: Send on to the customer; sent on: nothing', () => {
    expect(legActsOf(leg('a', 'ON_THE_WAY'), SEND)).toEqual(['ARRIVED'])
    expect(legActsOf(leg('b', 'AT_OUR_WAREHOUSE'), SEND)).toEqual(['SEND_ON'])
    expect(legActsOf(leg('c', 'SENT_ON'), SEND)).toEqual([])
    expect(legActsOf(leg('b', 'AT_OUR_WAREHOUSE'), { send: false })).toEqual([])
  })

  it('the window lists the shipments the act fits; the bar counts only the ones at our warehouse now', () => {
    const legs = [leg('a', 'ON_THE_WAY'), leg('b', 'AT_OUR_WAREHOUSE'), leg('c', 'SENT_ON'), leg('d', 'AT_OUR_WAREHOUSE')]
    expect(legsForAct(legs, 'SEND_ON', SEND).map((entry) => entry.shipmentId)).toEqual(['b', 'd'])
    expect(legsForAct(legs, 'ARRIVED', SEND).map((entry) => entry.shipmentId)).toEqual(['a'])
    expect([...atWarehouseIds(legs)]).toEqual(['b', 'd'])
    expect(atWarehouseIds(null).size).toBe(0)
    expect(legByShipment(legs).get('c')?.state).toBe('SENT_ON')
  })

  it('the chip: on its way to the warehouse · at our warehouse with the label here or awaited · sent on (without the label)', () => {
    expect(legChipOf(leg('a', 'ON_THE_WAY'))).toEqual({ kind: 'onTheWay', place: 'Milan warehouse' })
    expect(legChipOf(leg('b', 'AT_OUR_WAREHOUSE'))).toEqual({ kind: 'atWarehouse', place: 'Milan warehouse', label: false })
    expect(legChipOf(leg('b', 'AT_OUR_WAREHOUSE', { label: { sentAt: '2026-11-21T09:00:00.000Z', byCustomer: true, fileId: 'file-1' } }))).toEqual({ kind: 'atWarehouse', place: 'Milan warehouse', label: true })
    expect(legChipOf(leg('c', 'SENT_ON', { forwardedWithoutLabel: true }))).toEqual({ kind: 'sentOn', withoutLabel: true })
  })
})

describe('Send on to the customer (owr-s3-5: one press, no fields)', () => {
  it('the body asks no carrier and no tracking (the design asks none); the warnings the person goes on with ride along', () => {
    expect(sendOnBody(leg('b', 'AT_OUR_WAREHOUSE'))).toEqual({ version: 3, carrier: null, trackingNumber: null })
    expect(sendOnBody(leg('b', 'AT_OUR_WAREHOUSE'), ['PAYMENT_DUE_AT_SHIP'])).toEqual({ version: 3, carrier: null, trackingNumber: null, overrides: ['PAYMENT_DUE_AT_SHIP'] })
  })

  it('no label from the customer yet: a yellow line, never a stop; the payment that is due is said BEFORE the press when the read says so', () => {
    expect(sendOnLines(leg('b', 'AT_OUR_WAREHOUSE'), null)).toEqual([{ key: 'leg.noLabel' }])
    expect(sendOnLines(leg('b', 'AT_OUR_WAREHOUSE', { paymentDue: true }), null)).toEqual([{ key: 'leg.noLabel' }, { key: 'warning.paymentDueAtShip' }])
    // read before AND answered by a 409: said once
    expect(sendOnLines(leg('b', 'AT_OUR_WAREHOUSE', { paymentDue: true, label: { sentAt: '2026-11-21T09:00:00.000Z', byCustomer: true, fileId: 'file-1' } }), ['PAYMENT_DUE_AT_SHIP'])).toEqual([{ key: 'warning.paymentDueAtShip' }])
  })

  it('a press passes the payment on only where its line was read first; "Send it anyway" while the line stands', () => {
    expect(overridesSeen(leg('b', 'AT_OUR_WAREHOUSE', { paymentDue: true }), true)).toEqual(['PAYMENT_DUE_AT_SHIP'])
    expect(overridesSeen(leg('b', 'AT_OUR_WAREHOUSE', { paymentDue: true }), false)).toEqual([])
    expect(overridesSeen(leg('b', 'AT_OUR_WAREHOUSE'), true)).toEqual([])
    expect(overridesSeen(leg('b', 'AT_OUR_WAREHOUSE'), false, ['PAYMENT_DUE_AT_SHIP'])).toEqual(['PAYMENT_DUE_AT_SHIP'])
    expect(sendOnActKey(leg('b', 'AT_OUR_WAREHOUSE', { paymentDue: true }), null)).toBe('leg.sendOn.anyway')
    expect(sendOnActKey(leg('b', 'AT_OUR_WAREHOUSE'), null)).toBe('leg.sendOn.act')
    expect(sendOnActKey(null, ['PAYMENT_DUE_AT_SHIP'])).toBe('leg.sendOn.anyway')
  })

  it('the 409 WARNINGS path: the kinds read from the issues; another refusal is not a warning', () => {
    const answer = new ApiError('conflict', 409, 'conflict', 'Check before you go on: A payment due before shipping is still open. Go on only if you mean it.', null, [{ path: 'warning/PAYMENT_DUE_AT_SHIP', message: 'A payment due before shipping is still open.' }])
    expect(warningsOf(answer)).toEqual(['PAYMENT_DUE_AT_SHIP'])
    expect(warningsOf(new ApiError('conflict', 409, 'conflict', 'No live sale DDT.', null, [{ path: 'shipment/ddt', message: 'No live sale DDT.' }]))).toBeNull()
    expect(warningsOf(new ApiError('forbidden', 403, 'forbidden', 'No.'))).toBeNull()
    expect(warningsOf(new Error('network'))).toBeNull()
  })

  it('no sale DDT yet: the window has its own words (and the link to Warehouse); other refusals keep the Warehouse words', () => {
    expect(legRefusalOf(new ApiError('conflict', 409, 'conflict', 'Issue the sale DDT first.', null, [{ path: 'refusal/NO_SALE_DDT', message: 'Issue the sale DDT first.' }]))).toBe('NO_SALE_DDT')
    expect(legRefusalOf(new ApiError('conflict', 409, 'conflict', 'Sent on already.', null, [{ path: 'refusal/SENT_ON_ALREADY', message: 'Sent on already.' }]))).toBeNull()
    expect(legRefusalOf(new Error('network'))).toBeNull()
  })
})

describe('the new label with the customer’s address', () => {
  const box = (seq: number) => ({ parcelId: `p${seq}`, seq })

  it('opens as a PDF only where boxes need one and no printer of the warehouse makes it', () => {
    const needs = { boxes: 2, missing: [box(1), box(2)], prints: false }
    expect(opensNewLabels({ newLabel: needs })).toBe(true)
    expect(opensNewLabels({ newLabel: { ...needs, prints: true } })).toBe(false)
    // Printed already, the customer's own label, or an older answer: nothing opens.
    expect([{ newLabel: { ...needs, missing: [] } }, { newLabel: null }, {}].map(opensNewLabels)).toEqual([false, false, false])
  })

  it('the message says to put the new paper over the old one, or which boxes have none', () => {
    expect(newLabelSaid(0, [])).toBeNull()
    expect(newLabelSaid(2, [])).toEqual({ key: 'leg.newLabel.over', params: { count: 2 } })
    // Somebody said that the new label is on the box: nothing was sent, nothing is missing, and no message speaks of a printer.
    expect(newLabelSaid(1, [], [])).toBeNull()
    expect(newLabelSaid(3, [box(1), box(3)])).toEqual({ key: 'leg.newLabel.missing', params: { count: 2, boxes: '1, 3' } })
  })
})

describe('one press (owr-s3-5, R6 B2 + B3)', () => {
  it('one shipment fits: the act at once; several, none or a failed read: the window; after a try: the window', () => {
    expect(pressPathOf('reading', 0, false)).toBe('wait')
    expect(pressPathOf('ready', 1, false)).toBe('now')
    expect(pressPathOf('ready', 2, false)).toBe('window')
    expect(pressPathOf('none', 0, false)).toBe('window')
    expect(pressPathOf('failed', 0, false)).toBe('window')
    expect(pressPathOf('ready', 1, true)).toBe('window')
  })

  it('the toast says it as the design does', () => {
    expect(doneKeyOf('ARRIVED')).toBe('leg.done.arrived')
    expect(doneKeyOf('SEND_ON')).toBe('leg.done.sendOn')
  })
})
