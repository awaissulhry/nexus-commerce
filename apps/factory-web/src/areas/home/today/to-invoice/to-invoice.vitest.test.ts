import { describe, expect, it } from 'vitest'
import { readsToInvoice, toInvoiceHref, TO_INVOICE_RIGHTS } from './model'

describe('Today: "Shipped, not invoiced"', () => {
  it('is only for who may issue the invoice and sees its price', () => {
    expect(readsToInvoice(TO_INVOICE_RIGHTS)).toBe(true)
    for (const right of TO_INVOICE_RIGHTS) expect(readsToInvoice(TO_INVOICE_RIGHTS.filter((held) => held !== right))).toBe(false)
  })
  it('leads to the goods picked on the page Invoices, or to the draft that holds them', () => {
    expect(toInvoiceHref('/w/SEED', { pick: 'ddt|1', draftId: null })).toBe('/w/SEED/finance/invoices?tab=todo&pick=ddt%7C1')
    expect(toInvoiceHref('/w/SEED', { pick: 'ddt|1', draftId: 'd1' })).toBe('/w/SEED/finance/invoices/d1')
  })
})
