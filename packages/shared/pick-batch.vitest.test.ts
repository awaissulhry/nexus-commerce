import { describe, expect, it } from 'vitest'
import {
  PICK_BATCH_MAX,
  PICK_BATCH_REFUSAL_WORDS,
  canMovePickBatch,
  defaultPickMode,
  nextPickBatchCode,
  pickBatchCodePrefix,
  pickBatchRefusal,
  pickBatchSkipReason,
  pilePickLines,
  type PickLine,
} from './pick-batch'

describe('pick batches (Outbound B1) — pure rules', () => {
  it('holds at most 500 shipments', () => {
    expect(PICK_BATCH_MAX).toBe(500)
  })

  it('takes only an unlabelled, unheld, unbinned DRAFT / READY_TO_PICK shipment of the same warehouse in no open batch', () => {
    const ok = { status: 'DRAFT', warehouseId: 'wh-1' }
    expect(pickBatchRefusal(ok, 'wh-1')).toBeNull()
    expect(pickBatchRefusal({ ...ok, status: 'READY_TO_PICK' }, 'wh-1')).toBeNull()
    expect(pickBatchRefusal(null, 'wh-1')).toBe('NOT_FOUND')
    expect(pickBatchRefusal(ok, 'wh-2')).toBe('OTHER_WAREHOUSE')
    expect(pickBatchRefusal({ ...ok, warehouseId: null }, 'wh-1')).toBe('OTHER_WAREHOUSE')
    expect(pickBatchRefusal({ ...ok, deletedAt: new Date() }, 'wh-1')).toBe('BINNED')
    expect(pickBatchRefusal({ ...ok, heldAt: new Date() }, 'wh-1')).toBe('HELD')
    expect(pickBatchRefusal({ ...ok, status: 'ON_HOLD' }, 'wh-1')).toBe('HELD')
    expect(pickBatchRefusal({ ...ok, labelUrl: 'https://label.example.test/1.pdf' }, 'wh-1')).toBe('LABELLED')
    expect(pickBatchRefusal({ ...ok, labelAttemptId: 'attempt-1' }, 'wh-1')).toBe('LABELLED')
    for (const status of ['PICKED', 'PACKED', 'LABEL_PRINTED', 'SHIPPED', 'CANCELLED']) {
      expect(pickBatchRefusal({ ...ok, status }, 'wh-1'), status).toBe('STATUS')
    }
    expect(pickBatchRefusal({ ...ok, pickBatchStatus: 'OPEN' }, 'wh-1')).toBe('IN_OPEN_BATCH')
    expect(pickBatchRefusal({ ...ok, pickBatchStatus: 'PICKING' }, 'wh-1')).toBe('IN_OPEN_BATCH')
    // A picked or cancelled batch no longer holds it (a voided label sends a picked shipment back to DRAFT).
    expect(pickBatchRefusal({ ...ok, pickBatchStatus: 'PICKED' }, 'wh-1')).toBeNull()
    expect(pickBatchRefusal({ ...ok, pickBatchStatus: 'CANCELLED' }, 'wh-1')).toBeNull()
  })

  it('says Trash for a soft-deleted shipment ("Bin" is a storage bin only, rule R5 §1.35)', () => {
    expect(PICK_BATCH_REFUSAL_WORDS.BINNED).toBe('This shipment is in Trash.')
    expect(Object.values(PICK_BATCH_REFUSAL_WORDS).join(' ')).not.toMatch(/\bbin\b/i)
  })

  it('Mark picked skips a binned, held or already moved-on shipment', () => {
    expect(pickBatchSkipReason({ status: 'DRAFT' })).toBeNull()
    expect(pickBatchSkipReason({ status: 'READY_TO_PICK' })).toBeNull()
    expect(pickBatchSkipReason({ status: 'DRAFT', deletedAt: new Date() })).toBe('BINNED')
    expect(pickBatchSkipReason({ status: 'ON_HOLD' })).toBe('HELD')
    expect(pickBatchSkipReason({ status: 'PACKED' })).toBe('STATUS')
  })

  it('a batch moves OPEN → PICKING → PICKED, or to CANCELLED while open; PICKED and CANCELLED are final', () => {
    expect(canMovePickBatch('OPEN', 'PICKING')).toBe(true)
    expect(canMovePickBatch('OPEN', 'PICKED')).toBe(true)
    expect(canMovePickBatch('PICKING', 'PICKED')).toBe(true)
    expect(canMovePickBatch('PICKING', 'CANCELLED')).toBe(true)
    expect(canMovePickBatch('PICKING', 'OPEN')).toBe(false)
    expect(canMovePickBatch('PICKED', 'CANCELLED')).toBe(false)
    expect(canMovePickBatch('CANCELLED', 'OPEN')).toBe(false)
    expect(canMovePickBatch('NOPE', 'OPEN')).toBe(false)
  })

  it('starts as PILE when MORE than half of the shipments have one line, else ORDER', () => {
    expect(defaultPickMode([1, 1, 2])).toBe('PILE')
    expect(defaultPickMode([1, 2])).toBe('ORDER') // exactly half is not more than half
    expect(defaultPickMode([3, 2, 1])).toBe('ORDER')
    expect(defaultPickMode([1])).toBe('PILE')
    expect(defaultPickMode([])).toBe('PILE')
  })

  it('codes are B-YYMMDD-NN on the Rome day, numbered after the codes already used that day', () => {
    // 23:30 UTC on 9 Dec is already 10 Dec in Rome.
    const lateEvening = new Date('2026-12-09T23:30:00Z')
    expect(pickBatchCodePrefix(lateEvening)).toBe('B-261210-')
    expect(nextPickBatchCode([], lateEvening)).toBe('B-261210-01')
    expect(nextPickBatchCode(['B-261210-01', 'B-261210-07', 'B-261209-40', 'B-261210-xx'], lateEvening)).toBe('B-261210-08')
    expect(nextPickBatchCode(['B-261210-99'], lateEvening)).toBe('B-261210-100')
  })

  it('the pile sums one product across shipments, sorts by location (unlocated last) then SKU, and lists each shipment once', () => {
    const at = (code: string) => ({ locationCode: code, onHand: 9, available: 7 })
    const lines: PickLine[] = [
      { shipmentId: 's1', productId: 'p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', quantity: 1, location: at('B-02') },
      { shipmentId: 's2', productId: 'p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', quantity: 2, location: at('B-02') },
      { shipmentId: 's2', productId: 'p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', quantity: 1, location: at('A-01') },
      { shipmentId: 's2', productId: 'p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', quantity: 1, location: at('A-01') },
      { shipmentId: 's3', productId: null, sku: 'TEST-LOOSE', productName: null, quantity: 4, location: null },
      { shipmentId: 's1', productId: null, sku: 'TEST-AAA', productName: null, quantity: 1, location: null },
    ]
    expect(pilePickLines(lines)).toEqual([
      { productId: 'p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', quantity: 2, location: at('A-01'), shipmentIds: ['s2'] },
      { productId: 'p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', quantity: 3, location: at('B-02'), shipmentIds: ['s1', 's2'] },
      { productId: null, sku: 'TEST-AAA', productName: null, quantity: 1, location: null, shipmentIds: ['s1'] },
      { productId: null, sku: 'TEST-LOOSE', productName: null, quantity: 4, location: null, shipmentIds: ['s3'] },
    ])
  })
})
