import { describe, expect, it } from 'vitest'
import {
  FBA_REMOVAL_FLAT_FILE_COLUMNS,
  FBA_REMOVAL_MAX_LINES,
  FBA_REMOVAL_STATUSES,
  buildFbaRemovalFlatFile,
  fbaRemovalStatusFromAmazon,
  groupFbaRemovalOrderRows,
  groupFbaRemovalShipmentRows,
  isEditableFbaRemoval,
  isOpenFbaRemoval,
  merchantRemovalOrderId,
  parseFbaRemovalOrderReport,
  parseFbaRemovalShipmentReport,
  removalShipmentKey,
  validateFbaRemovalDraft,
  type FbaRemovalDraft,
} from './fba-removal'

// Fake ids, SKUs and addresses only (public repo).
const shipTo = {
  name: 'Test Warehouse', line1: 'Via Esempio 1', line2: 'Unit 4', city: 'Milano', stateOrRegion: 'MI',
  postalCode: '20100', countryCode: 'it', phone: '+39 000 000',
}
const draft = (over: Partial<FbaRemovalDraft> = {}): FbaRemovalDraft => ({
  merchantOrderId: 'NX-TEST0001',
  disposition: 'RETURN',
  shipTo,
  lines: [
    { sku: 'SKU-A', sellableQty: 2, unsellableQty: 1 },
    { sku: 'SKU-B', sellableQty: 0, unsellableQty: 0 },
    { sku: 'SKU-C', sellableQty: 0, unsellableQty: 3 },
  ],
  ...over,
})

describe('flat file (POST_FLAT_FILE_FBA_CREATE_REMOVAL)', () => {
  it('has the 15 Amazon columns in order, one row per SKU with units, order fields repeated', () => {
    const f = buildFbaRemovalFlatFile(draft({ notes: 'fragile\tbox' }))
    expect(f.header).toEqual([
      'AddressName', 'AddressFieldOne', 'AddressFieldTwo', 'AddressFieldThree', 'AddressCity', 'AddressStateOrRegion',
      'AddressPostalCode', 'AddressCountryCode', 'ContactPhoneNumber', 'ShippingNotes', 'MerchantRemovalOrderID',
      'MerchantSKU', 'SellableQuantity', 'UnsellableQuantity', 'RemovalDisposition',
    ])
    expect(f.header).toEqual([...FBA_REMOVAL_FLAT_FILE_COLUMNS])
    expect(f.rows).toEqual([
      ['Test Warehouse', 'Via Esempio 1', 'Unit 4', '', 'Milano', 'MI', '20100', 'IT', '+39 000 000', 'fragile box', 'NX-TEST0001', 'SKU-A', '2', '1', 'Return'],
      ['Test Warehouse', 'Via Esempio 1', 'Unit 4', '', 'Milano', 'MI', '20100', 'IT', '+39 000 000', 'fragile box', 'NX-TEST0001', 'SKU-C', '0', '3', 'Return'],
    ])
    expect(f.tsv.split('\r\n')).toHaveLength(4) // header + 2 rows + trailing ''
    expect(f.tsv.endsWith('\r\n')).toBe(true)
    expect(f.tsv.split('\r\n')[0]).toBe(FBA_REMOVAL_FLAT_FILE_COLUMNS.join('\t'))
  })

  it('DISPOSE leaves the address empty and sends Disposal', () => {
    const f = buildFbaRemovalFlatFile(draft({ disposition: 'DISPOSE', shipTo: null }))
    expect(f.rows[0]).toEqual(['', '', '', '', '', '', '', '', '', '', 'NX-TEST0001', 'SKU-A', '2', '1', 'Disposal'])
  })

  it('refuses to build a draft with a problem', () => {
    expect(() => buildFbaRemovalFlatFile(draft({ shipTo: null }))).toThrow(/address is missing/)
  })
})

describe('draft rules', () => {
  it('a good draft has no problem', () => {
    expect(validateFbaRemovalDraft(draft())).toEqual([])
  })

  it('names each missing address part for RETURN and refuses a bad country', () => {
    expect(validateFbaRemovalDraft(draft({ shipTo: { ...shipTo, city: ' ', postalCode: '' } })))
      .toEqual([{ sku: null, message: 'The return warehouse address is missing: city, postcode.' }])
    expect(validateFbaRemovalDraft(draft({ shipTo: { ...shipTo, countryCode: 'Italy' } }))[0]!.message).toMatch(/two-letter/)
  })

  it('refuses no units, duplicate SKUs, fractions, a bad order id and more than the limit of lines', () => {
    expect(validateFbaRemovalDraft(draft({ lines: [{ sku: 'SKU-A', sellableQty: 0, unsellableQty: 0 }] })).map((p) => p.message))
      .toEqual(['Add at least one SKU with a quantity.'])
    expect(validateFbaRemovalDraft(draft({ lines: [{ sku: 'SKU-A', sellableQty: 1, unsellableQty: 0 }, { sku: 'SKU-A', sellableQty: 1, unsellableQty: 0 }] })))
      .toEqual([{ sku: 'SKU-A', message: 'This SKU is on the removal twice: one line per SKU.' }])
    expect(validateFbaRemovalDraft(draft({ lines: [{ sku: 'SKU-A', sellableQty: 1.5, unsellableQty: 0 }] }))[0]!.message).toMatch(/whole numbers/)
    expect(validateFbaRemovalDraft(draft({ merchantOrderId: 'bad id!' }))[0]!.message).toMatch(/letters, digits/)
    const many = Array.from({ length: FBA_REMOVAL_MAX_LINES + 1 }, (_, i) => ({ sku: `SKU-${i}`, sellableQty: 1, unsellableQty: 0 }))
    expect(validateFbaRemovalDraft(draft({ lines: many })).map((p) => p.message)).toEqual([`A removal may carry at most ${FBA_REMOVAL_MAX_LINES} SKUs; split it.`])
    expect(validateFbaRemovalDraft(draft({ lines: many.slice(0, FBA_REMOVAL_MAX_LINES) }))).toEqual([])
  })

  it('checks quantities against what Amazon holds per condition', () => {
    const available = new Map([['SKU-A', { sellable: 1, unsellable: 5 }]])
    expect(validateFbaRemovalDraft(draft(), available)).toEqual([
      { sku: 'SKU-A', message: 'Only 1 sellable units can be removed.' },
      { sku: 'SKU-C', message: 'Amazon holds no units of this SKU in this marketplace.' },
    ])
  })

  it('makes our order id from the row id', () => {
    expect(merchantRemovalOrderId('clx9abc-def123456')).toBe('NX-EF123456')
    expect(() => merchantRemovalOrderId('---')).toThrow()
  })
})

describe('words', () => {
  it('maps Amazon order-status to ours; unknown → null', () => {
    expect(fbaRemovalStatusFromAmazon('Pending')).toBe('PENDING')
    expect(fbaRemovalStatusFromAmazon('Processing')).toBe('IN_PROGRESS')
    expect(fbaRemovalStatusFromAmazon('Completed')).toBe('COMPLETED')
    expect(fbaRemovalStatusFromAmazon('Canceled')).toBe('CANCELLED')
    expect(fbaRemovalStatusFromAmazon('Something new')).toBeNull()
    expect(FBA_REMOVAL_STATUSES).toContain('REJECTED')
  })
  it('open and editable statuses', () => {
    expect(['SENT', 'PENDING', 'IN_PROGRESS'].every(isOpenFbaRemoval)).toBe(true)
    expect(isOpenFbaRemoval('DRAFT')).toBe(false)
    expect(isEditableFbaRemoval('REJECTED')).toBe(true)
    expect(isEditableFbaRemoval('SENT')).toBe(false)
  })
})

// Fixture rows in the report's documented column order (fake ids).
const ORDER_REPORT = [
  'request-date\torder-id\torder-source\torder-type\tservice-speed\torder-status\tlast-updated-date\tsku\tfnsku\tdisposition\trequested-quantity\tcancelled-quantity\tdisposed-quantity\tshipped-quantity\tin-process-quantity\tremoval-fee\tcurrency',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\tSeller-initiated Manual Removal\tReturn\tStandard\tPending\t2026-12-01T10:00:00+00:00\tSKU-A\tX00TEST0A\tSellable\t2\t0\t0\t0\t2\t\tEUR',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\tSeller-initiated Manual Removal\tReturn\tStandard\tCompleted\t2026-12-03T08:00:00+00:00\tSKU-A\tX00TEST0A\tUnsellable\t1\t0\t0\t1\t0\t0,50\tEUR',
  '2026-11-20T09:00:00+00:00\tSCTEST999\tSeller-initiated Manual Removal\tDisposal\tStandard\tCompleted\t2026-11-22T09:00:00+00:00\tSKU-Z\t\tUnsellable\t4\t0\t4\t0\t0\t1.20\tEUR',
  '\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t',
].join('\r\n')

describe('order-detail report', () => {
  it('parses each row and skips blank ones', () => {
    const rows = parseFbaRemovalOrderReport('﻿' + ORDER_REPORT)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ orderId: 'NX-TEST0001', disposition: 'RETURN', status: 'PENDING', sku: 'SKU-A', unsellable: false, requestedQty: 2, inProcessQty: 2, feeCents: null, currency: 'EUR' })
    expect(rows[1]).toMatchObject({ unsellable: true, shippedQty: 1, feeCents: 50, status: 'COMPLETED' })
    expect(rows[2]).toMatchObject({ orderId: 'SCTEST999', disposition: 'DISPOSE', fnsku: null, disposedQty: 4, feeCents: 120 })
  })

  it('groups per order and SKU: sellable and unsellable summed, latest status wins, fees summed', () => {
    const orders = groupFbaRemovalOrderRows(parseFbaRemovalOrderReport(ORDER_REPORT))
    expect(orders).toHaveLength(2)
    expect(orders[0]).toMatchObject({ orderId: 'NX-TEST0001', status: 'COMPLETED', orderStatus: 'Completed', feeCents: 50, currency: 'EUR' })
    expect(orders[0]!.lines).toEqual([{ sku: 'SKU-A', fnsku: 'X00TEST0A', sellableQty: 2, unsellableQty: 1, requestedQty: 3, cancelledQty: 0, disposedQty: 0, shippedQty: 1, inProcessQty: 2, feeCents: 50 }])
    expect(orders[1]!.lines[0]).toMatchObject({ sku: 'SKU-Z', unsellableQty: 4, disposedQty: 4 })
  })
})

const SHIPMENT_REPORT = [
  'request-date\torder-id\tshipment-date\tsku\tfnsku\tdisposition\tshipped-quantity\tcarrier\ttracking-number\tremoval-order-type',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\t2026-12-03T08:00:00+00:00\tSKU-A\tX00TEST0A\tSellable\t1\tTEST_CARRIER\tTRK0001\tReturn',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\t2026-12-03T09:30:00+00:00\tSKU-A\tX00TEST0A\tUnsellable\t1\tTEST_CARRIER\tTRK0001\tReturn',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\t2026-12-03T09:30:00+00:00\tSKU-A\tX00TEST0A\tSellable\t1\tTEST_CARRIER\tTRK0001\tReturn',
  '2026-12-01T10:00:00+00:00\tNX-TEST0001\t2026-12-04T08:00:00+00:00\tSKU-C\t\tUnsellable\t3\tTEST_CARRIER\tTRK0002\tReturn',
].join('\n')

describe('shipment-detail report', () => {
  it('parses rows with carrier and tracking', () => {
    const rows = parseFbaRemovalShipmentReport(SHIPMENT_REPORT)
    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatchObject({ orderId: 'NX-TEST0001', sku: 'SKU-A', shippedQty: 1, carrier: 'TEST_CARRIER', trackingNumber: 'TRK0001', unsellable: false })
  })

  it('groups into parcels by key (same tracking + day = one parcel), lines per SKU and condition', () => {
    const parcels = groupFbaRemovalShipmentRows(parseFbaRemovalShipmentReport(SHIPMENT_REPORT))
    expect(parcels).toHaveLength(2)
    expect(parcels[0]!.lines).toEqual([
      { sku: 'SKU-A', fnsku: 'X00TEST0A', condition: 'SELLABLE', qty: 2 },
      { sku: 'SKU-A', fnsku: 'X00TEST0A', condition: 'UNSELLABLE', qty: 1 },
    ])
    expect(parcels[1]).toMatchObject({ trackingNumber: 'TRK0002', lines: [{ sku: 'SKU-C', fnsku: null, condition: 'UNSELLABLE', qty: 3 }] })
  })

  it('the parcel key is stable, 16 hex digits, and ignores case, spaces and the time of day', () => {
    const k = removalShipmentKey({ orderId: 'NX-TEST0001', carrier: 'TEST_CARRIER', trackingNumber: 'TRK0001', shipmentDate: '2026-12-03T08:00:00.000Z' })
    expect(k).toMatch(/^[0-9a-f]{16}$/)
    expect(removalShipmentKey({ orderId: 'nx-test0001 ', carrier: 'test_carrier', trackingNumber: 'TRK 0001', shipmentDate: '2026-12-03T23:00:00.000Z' })).toBe(k)
    expect(removalShipmentKey({ orderId: 'NX-TEST0001', carrier: 'TEST_CARRIER', trackingNumber: 'TRK0002', shipmentDate: '2026-12-03T08:00:00.000Z' })).not.toBe(k)
  })
})
