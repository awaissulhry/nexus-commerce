import { describe, expect, it } from 'vitest'
import { CUSTOMER_FILE_GROUP_WORDS, CUSTOMER_FILE_GROUPS, groupOfEntry } from './files'

/**
 * owr-s2-28 (look round 3, M-40 Files; prototype files.js FILE_GROUPS `['money', 'Invoices & credit notes']`): the customer's Files tab
 * filed the order's DEPOSIT INVOICE (its XML) under "SHIPMENTS". The cause: the portal read put every FINANCE entry of the library in
 * SHIPMENTS ("Shipments & invoices"), and the web splits invoices off only by `from.type === 'Invoice'` — but an invoice of an order
 * names the ORDER as what it is for (portal-documents/library invoiceEntry), so it never moved. The read now says the group itself.
 * The pure rule here; the read's groups and their words: portal-files.pg.vitest.test.ts.
 */
const entry = (group: 'DELIVERY' | 'CONFORMITY' | 'FINANCE' | 'ORDERS' | 'OTHER', type: string | null) => ({ group, for: type ? { type, id: '0190f0e2-5151-7000-8000-000000000001', label: null, order: null } : null })

describe('owr-s2-28: the customer’s file groups — an invoice is never a shipment', () => {
  it('a deposit invoice / invoice / credit note of the order (FINANCE, for the order or the credited invoice) → INVOICES', () => {
    expect(groupOfEntry(entry('FINANCE', 'SalesOrder'))).toBe('INVOICES')
    expect(groupOfEntry(entry('FINANCE', 'Invoice'))).toBe('INVOICES')
    expect(groupOfEntry(entry('FINANCE', null))).toBe('INVOICES')
    // A document of another group that is for an invoice still goes with the invoices.
    expect(groupOfEntry(entry('OTHER', 'Invoice'))).toBe('INVOICES')
  })

  it('delivery papers stay with the shipments; the rest by what they are for, as before', () => {
    expect(groupOfEntry(entry('DELIVERY', 'Shipment'))).toBe('SHIPMENTS')
    expect(groupOfEntry(entry('DELIVERY', 'SalesOrder'))).toBe('SHIPMENTS')
    expect(groupOfEntry(entry('OTHER', 'Shipment'))).toBe('SHIPMENTS')
    expect(groupOfEntry(entry('CONFORMITY', 'SalesOrderLine'))).toBe('LINES')
    expect(groupOfEntry(entry('OTHER', 'Complaint'))).toBe('RETURNS')
    expect(groupOfEntry(entry('OTHER', 'OrderChangeRequest'))).toBe('REQUESTS')
    expect(groupOfEntry(entry('ORDERS', 'SalesOrder'))).toBe('ORDER')
  })

  it('the groups in the design’s order (Shipments, then Invoices & credit notes) with their words in both languages', () => {
    expect(CUSTOMER_FILE_GROUPS).toEqual(['ORDER', 'LINES', 'REQUESTS', 'SHIPMENTS', 'INVOICES', 'RETURNS'])
    expect(CUSTOMER_FILE_GROUP_WORDS.INVOICES).toEqual({ it: 'Fatture e note di credito', en: 'Invoices & credit notes' })
    expect(CUSTOMER_FILE_GROUP_WORDS.SHIPMENTS).toEqual({ it: 'Spedizioni', en: 'Shipments' })
    for (const key of CUSTOMER_FILE_GROUPS) expect(CUSTOMER_FILE_GROUP_WORDS[key].en.length * CUSTOMER_FILE_GROUP_WORDS[key].it.length).toBeGreaterThan(0)
    // Never the old mixed words.
    expect(JSON.stringify(CUSTOMER_FILE_GROUP_WORDS)).not.toContain('Shipments & invoices')
  })
})
