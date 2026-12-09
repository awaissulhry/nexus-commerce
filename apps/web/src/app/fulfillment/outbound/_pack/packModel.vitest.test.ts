/**
 * Outbound › Pack — the pack station's pure logic (plan U4): scanning, line states, the weight check, why Mark packed
 * waits, what the pack call sends (never packedBy: Outbound T3), the split plan and the words.
 */
import { describe, expect, it } from 'vitest'
import {
  afterPackHref, allScanned, applyScan, canSplit, clampMove, lineState, measure, measureText, moneyWords, packBody, packHeldReason,
  scanNotice, shipmentSubtitle, splitPlan, statusBlock, unitsLeft, weightCheck, type PackItem,
} from './packModel'

const ITEMS: PackItem[] = [
  { id: 'l1', sku: 'GALE-M', quantity: 2, productId: 'p1' },
  { id: 'l2', sku: 'HELM', quantity: 1, productId: 'p2' },
]

describe('scanning', () => {
  it('counts one unit per scan, ignoring case and spaces; says when every unit is in', () => {
    let r = applyScan(ITEMS, {}, ' gale-m ')
    expect(r.counts).toEqual({ l1: 1 })
    expect(r.outcome).toEqual({ kind: 'counted', sku: 'GALE-M', scanned: 1, quantity: 2, allDone: false })
    r = applyScan(ITEMS, r.counts, 'GALE-M')
    r = applyScan(ITEMS, r.counts, 'HELM')
    expect(r.outcome).toMatchObject({ kind: 'counted', allDone: true })
    expect(allScanned(ITEMS, r.counts)).toBe(true)
  })

  it('refuses an unknown code and an extra unit without changing the counts', () => {
    const counts = { l1: 2 }
    expect(applyScan(ITEMS, counts, 'NOPE')).toEqual({ counts, outcome: { kind: 'unknown', code: 'NOPE' } })
    expect(applyScan(ITEMS, counts, 'GALE-M')).toEqual({ counts, outcome: { kind: 'full', sku: 'GALE-M', quantity: 2 } })
    expect(applyScan(ITEMS, counts, '   ').outcome).toEqual({ kind: 'empty' })
  })

  it('fills two lines of the same SKU one after the other', () => {
    const twice: PackItem[] = [{ id: 'a', sku: 'X', quantity: 1, productId: null }, { id: 'b', sku: 'X', quantity: 1, productId: null }]
    const first = applyScan(twice, {}, 'X')
    expect(applyScan(twice, first.counts, 'X').counts).toEqual({ a: 1, b: 1 })
  })

  it('words the last scan', () => {
    expect(scanNotice(null)).toBeNull()
    expect(scanNotice({ kind: 'empty' })).toBeNull()
    expect(scanNotice({ kind: 'unknown', code: 'NOPE' })).toMatchObject({ tone: 'danger', title: 'NOPE is not in this shipment' })
    expect(scanNotice({ kind: 'full', sku: 'X', quantity: 2 })).toMatchObject({ tone: 'warning' })
    expect(scanNotice({ kind: 'counted', sku: 'X', scanned: 1, quantity: 2, allDone: false })).toEqual({ tone: 'info', title: 'X: 1 of 2' })
    expect(scanNotice({ kind: 'counted', sku: 'X', scanned: 2, quantity: 2, allDone: true })).toMatchObject({ tone: 'success' })
  })

  it('counts what is left and gives each line its chip', () => {
    expect(unitsLeft(ITEMS, { l1: 1 })).toBe(2)
    expect(allScanned([], {})).toBe(false)
    expect(lineState(ITEMS[0], 0)).toEqual({ label: 'To scan', tone: 'neutral' })
    expect(lineState(ITEMS[0], 1)).toEqual({ label: '1 of 2', tone: 'warning' })
    expect(lineState(ITEMS[0], 2)).toEqual({ label: 'Done', tone: 'success' })
  })
})

describe('measurements and the weight check', () => {
  it('reads a positive number (a comma is a decimal point), else nothing', () => {
    expect(measure('1200')).toBe(1200)
    expect(measure('1,5')).toBe(1.5)
    for (const bad of ['', ' ', '0', '-3', 'abc']) expect(measure(bad)).toBeUndefined()
    expect(measureText(null)).toBe('')
    expect(measureText(850)).toBe('850')
  })

  it('compares the scale with the expected weight: ≤10 % fine, ≤20 % check, more a mismatch', () => {
    expect(weightCheck(null, '1000')).toBeNull()
    expect(weightCheck(1000, '')).toMatchObject({ tone: 'neutral', words: "Expected about 1.00 kg from the products' weights." })
    expect(weightCheck(1000, '1050')?.tone).toBe('success')
    expect(weightCheck(1000, '1150')?.tone).toBe('warning')
    expect(weightCheck(1000, '1300')).toMatchObject({ tone: 'danger' })
  })
})

describe('Mark packed', () => {
  const base = { status: 'PICKED', items: ITEMS, counts: { l1: 2, l2: 1 }, weight: '900', saving: false, splitting: false, canManage: true }

  it('runs once every unit is scanned and the box is weighed', () => {
    expect(packHeldReason(base)).toBeUndefined()
  })

  it('says why it waits, in the order a person fixes it', () => {
    expect(packHeldReason({ ...base, canManage: false })).toMatch(/Manage outbound/)
    expect(packHeldReason({ ...base, saving: true })).toBe('Working…')
    expect(packHeldReason({ ...base, status: 'ON_HOLD' })).toMatch(/on hold/)
    expect(packHeldReason({ ...base, status: 'LABEL_PRINTED' })).toMatch(/Void the label/)
    expect(packHeldReason({ ...base, splitting: true })).toMatch(/split/)
    expect(packHeldReason({ ...base, items: [] })).toMatch(/no items/)
    expect(packHeldReason({ ...base, counts: { l1: 1 } })).toBe('Scan 2 more units first.')
    expect(packHeldReason({ ...base, weight: '' })).toBe('Enter the weight first.')
  })

  it('knows which statuses pack and split (the state table)', () => {
    expect(statusBlock('DRAFT')).toBeNull()
    expect(statusBlock('PACKED')).toBeNull()
    expect(statusBlock('SHIPPED')).toBe('This shipment is shipped: it can no longer be packed.')
    expect(canSplit('ON_HOLD')).toBe(true)
    expect(canSplit('LABEL_PRINTED')).toBe(false)
  })

  it('sends the measurements and notes, never packedBy (the API reads the signed-in person)', () => {
    const body = packBody({ weight: '900', length: '30', width: '', height: '0', notes: '  fragile ' }, ITEMS)
    expect(body).toEqual({ weightGrams: 900, lengthCm: 30, widthCm: undefined, heightCm: undefined, notes: 'fragile', verifiedSkus: ['GALE-M', 'HELM'] })
    expect(Object.keys(body)).not.toContain('packedBy')
  })

  it('goes on to Shipments with the order open', () => {
    expect(afterPackHref('o 1')).toBe('/fulfillment/outbound/shipments?drawer=o%201')
    expect(afterPackHref(null)).toBe('/fulfillment/outbound/shipments')
  })
})

describe('split', () => {
  it('holds a typed quantity between 0 and the line', () => {
    expect(clampMove('5', 2)).toBe(2)
    expect(clampMove('-1', 2)).toBe(0)
    expect(clampMove('x', 2)).toBe(0)
  })

  it('moves only lines above 0 and never every unit', () => {
    expect(splitPlan(ITEMS, {})).toMatchObject({ units: 0, heldReason: 'Choose how many units move to the new package.' })
    expect(splitPlan(ITEMS, { l1: 1 })).toEqual({ items: [{ shipmentItemId: 'l1', quantity: 1 }], units: 1, heldReason: undefined })
    expect(splitPlan(ITEMS, { l1: 2, l2: 1 }).heldReason).toBe('Leave at least one unit in this package.')
  })
})

describe('words', () => {
  it('names the shipment and formats money in its own currency', () => {
    expect(shipmentSubtitle({ id: 'abcdef123456', carrierCode: 'SENDCLOUD', status: 'READY_TO_PICK', warehouse: { code: 'MAIN', name: 'Main' } }))
      .toBe('Shipment abcdef12 · SENDCLOUD · MAIN · ready to pick')
    expect(moneyWords(12.5, 'GBP')).toBe('£12.50')
    expect(moneyWords(3, '??')).toBe('3.00 ??')
  })
})
