import { describe, expect, it } from 'vitest'
import {
  cancelGoesToCloseShort, cancelHeldOf, cancelWords, dayOf, editDraftOf, editHeldOf, editPlanOf, editProblemsWords, editSavedWords,
  editSteps, partWords, supplierFixed, trashHeldOf, versionOf,
} from './editModel'
import type { WindowLine, WindowShipment } from './windowModel'

const line = (id: string, sku: string, expected: number, received: number, extra: Partial<WindowLine> = {}): WindowLine =>
  ({ id, sku, quantityExpected: expected, quantityReceived: received, ...extra }) as WindowLine

const ship = (over: Partial<WindowShipment> & Record<string, unknown> = {}): WindowShipment => ({
  id: 'sh1', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', reference: 'Expected from PO-2026-0412', expectedAt: new Date('2026-12-05T00:00:00').toISOString(),
  updatedAt: '2026-12-14T10:41:00.000Z', version: 6, carrierCode: 'DHL', trackingNumber: 'JD014600005972', trackingUrl: null,
  asnNumber: 'ASN-77120', notes: 'Carton 3 arrived wet on one side.', purchaseOrderId: 'po1',
  items: [line('l1', 'GALE-JKT-BLK-L', 12, 10, { lotNumber: 'L26-1107', expiryDate: null }), line('l2', 'AIREON-HLM-WHT-58', 10, 10, { lotNumber: 'AH-5812', expiryDate: new Date('2031-12-31T00:00:00').toISOString() })],
  ...over,
}) as WindowShipment

describe('Edit details (I41)', () => {
  it('the draft is what the shipment shows; nothing typed = no change', () => {
    const s = ship()
    const d = editDraftOf(s)
    expect(d.details).toEqual({ reference: 'Expected from PO-2026-0412', asnNumber: 'ASN-77120', expectedAt: '2026-12-05', carrierCode: 'DHL', trackingNumber: 'JD014600005972', trackingUrl: '', notes: 'Carton 3 arrived wet on one side.', supplierId: '' })
    expect(d.expiry).toEqual({ l1: '', l2: '2031-12-31' })
    expect(editPlanOf(s, d)).toEqual({ plan: { details: null, qty: [], compliance: [] }, changes: 0, errors: {} })
    expect(dayOf(null)).toBe('')
  })

  it('🔴 a shipment without an order can name its supplier; with one, and for our own manufacturing, it is fixed and says why', () => {
    const s = ship({ purchaseOrderId: null, supplier: { id: 'sup1', name: 'Test Riders' } }), d = editDraftOf(s)
    expect([supplierFixed(s), supplierFixed(ship()), supplierFixed(ship({ purchaseOrderId: null, type: 'MANUFACTURING' }))]).toEqual([null, 'From the purchase order', 'We make it ourselves'])
    d.details.supplierId = 'sup2'
    expect(editPlanOf(s, d).plan.details).toEqual({ supplierId: 'sup2' })
    d.details.supplierId = ''
    expect(editPlanOf(s, d).plan.details).toEqual({ supplierId: null })
    expect(editSavedWords(editPlanOf(s, d).plan)).toBe('Saved: supplier.')
  })

  it('only what changed is sent: details (empty = cleared), quantities, lot / expiry', () => {
    const s = ship()
    const d = editDraftOf(s)
    d.details.asnNumber = ''
    d.details.expectedAt = '2026-12-07'
    d.qty.l1 = '11'
    d.lot.l1 = ' L26-1200 '
    d.expiry.l2 = ''
    const { plan, changes, errors } = editPlanOf(s, d)
    expect(errors).toEqual({})
    expect(changes).toBe(5)
    expect(plan).toEqual({
      details: { asnNumber: null, expectedAt: new Date('2026-12-07T00:00:00').toISOString() },
      qty: [{ itemId: 'l1', sku: 'GALE-JKT-BLK-L', from: 12, to: 11 }],
      compliance: [{ id: 'l1', lotNumber: 'L26-1200' }, { id: 'l2', expiryDate: null }],
    })
    expect(editSavedWords(plan)).toBe('Saved: ASN number, ETA, 1 expected quantity and lot or expiry of 2 lines.')
  })

  it('a quantity below what was received is refused under its line (as the server: BELOW_RECEIVED)', () => {
    const s = ship()
    const d = editDraftOf(s)
    d.qty.l1 = '9'
    d.qty.l2 = 'x'
    const { errors } = editPlanOf(s, d)
    expect(errors).toEqual({ 'qty:l1': "Can't be below the 10 already received.", 'qty:l2': 'A whole number from 0.' })
    expect(editProblemsWords(errors)).toBe('2 quantities need a look')
    expect(editProblemsWords({ trackingUrl: 'x' })).toBe('1 field needs a look')
    d.qty = { l1: '12', l2: '10' }
    d.details.trackingUrl = 'dhl.com'
    expect(editPlanOf(s, d).errors).toEqual({ trackingUrl: 'A web link that starts with https://' })
  })

  it('the steps chain the versions: each takes the version the last one answered', () => {
    const s = ship()
    const d = editDraftOf(s)
    d.details.reference = 'DRG-INV-1'
    d.qty.l1 = '11'
    d.lot.l2 = 'AH-1'
    const steps = editSteps('sh 1', editPlanOf(s, d).plan)
    expect(steps.map((x) => [x.key, x.path])).toEqual([
      ['details', '/fulfillment/inbound/sh%201'],
      ['qty:l1', '/fulfillment/inbound/sh%201/items/l1'],
      ['compliance', '/fulfillment/inbound/sh%201/compliance'],
    ])
    expect(steps[0].body(6)).toEqual({ expectedVersion: 6, reference: 'DRG-INV-1' })
    expect(steps[1].body(7)).toEqual({ expectedVersion: 7, quantityExpected: 11 })
    expect(steps[2].body(8)).toEqual({ expectedVersion: 8, items: [{ id: 'l2', lotNumber: 'AH-1' }] })
    expect(versionOf({ ok: true, version: 9 })).toBe(9)
    expect(versionOf({ ok: true })).toBeNull()
    expect(partWords(0, 3)).toBe('Nothing was saved.')
    expect(partWords(1, 3)).toBe('1 of 3 changes was saved before that; your typing is kept.')
  })

  it('held: closed, cancelled or in Trash', () => {
    expect(editHeldOf(ship())).toBeNull()
    expect(editHeldOf(ship({ status: 'CLOSED' }))).toBe("Closed shipments can't be edited.")
    expect(editHeldOf(ship({ status: 'CANCELLED' }))).toBe("Cancelled shipments can't be edited.")
    expect(editHeldOf(ship({ deletedAt: '2026-12-14T00:00:00.000Z' }))).toBe('In Trash. Restore it first.')
  })
})

describe('Cancel (I10) and Trash', () => {
  const idle = () => ship({ status: 'ARRIVED', items: [line('a', 'A', 100, 0), line('b', 'B', 50, 0)] })

  it('nothing received: it can be cancelled, and the dialog says what changes', () => {
    expect(cancelHeldOf(idle(), 'PO-2026-0402')).toBeNull()
    expect(cancelGoesToCloseShort(idle())).toBe(false)
    expect(cancelWords(idle())).toBe('Nothing was received, so stock does not change. 150 units are no longer expected here. This cannot be undone: to expect them again, the purchase order is sent again.')
    expect(cancelWords({ ...idle(), purchaseOrderId: null, purchaseOrder: null })).toContain('make a new inbound.')
  })

  it('units received: Close short instead (the dialog opens and says so)', () => {
    const s = ship({ items: [line('a', 'A', 60, 56)] })
    expect(cancelHeldOf(s, 'PO-2026-0412')).toBe('PO-2026-0412 received 56 units. Close it short instead.')
    expect(cancelGoesToCloseShort(s)).toBe(true)
  })

  it('finished, cancelled or in Trash: Cancel is held with the reason', () => {
    expect(cancelHeldOf(ship({ status: 'RECEIVED' }), 'X')).toBe('Received in full: close it instead.')
    expect(cancelHeldOf(ship({ status: 'CLOSED' }), 'X')).toBe('Closed: nothing is expected any more.')
    expect(cancelHeldOf(ship({ status: 'CANCELLED' }), 'X')).toBe('Already cancelled.')
    expect(cancelHeldOf({ ...idle(), deletedAt: 'x' }, 'X')).toBe('In Trash. Restore it first.')
    expect(cancelGoesToCloseShort(ship({ status: 'RECEIVED' }))).toBe(false)
  })

  it('trash: only a shipment that received nothing (fix B9)', () => {
    expect(trashHeldOf(idle())).toBeNull()
    expect(trashHeldOf(ship())).toBe('It received 20 units, so it keeps its record: its receipts back stock movements.')
    expect(trashHeldOf({ ...idle(), deletedAt: 'x' })).toBe('Already in Trash.')
  })
})
