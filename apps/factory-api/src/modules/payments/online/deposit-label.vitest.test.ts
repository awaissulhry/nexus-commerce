import { describe, expect, it } from 'vitest'
import { depositLabelOf } from './store'

/**
 * owr-s3-11 (plan § 5 walls): a deposit request's words as the customer reads them (GET /portal/payments/open-items, the pay link,
 * the card provider's description) name its order by the customer's own number, else its PO — never the office series (SO-…).
 * A quote's deposit keeps the quote's document.
 */
describe('depositLabelOf (owr-s3-11)', () => {
  it("an order's deposit: the customer's own number in both languages, never the office series", () => {
    const label = depositLabelOf({ customerSeq: 12, customerRef: 'PO-MADE-UP-7' }, null)
    expect(label).toEqual({ it: 'Acconto per il vostro ordine 12', en: 'Deposit for your order 12' })
    expect(JSON.stringify(label)).not.toMatch(/\bSO-\d/)
  })

  it('an order with no number of its own: its PO; with neither: the plain word', () => {
    expect(depositLabelOf({ customerSeq: null, customerRef: 'PO-MADE-UP-7' }, null)).toEqual({ it: 'Acconto per il vostro ordine PO-MADE-UP-7', en: 'Deposit for your order PO-MADE-UP-7' })
    expect(depositLabelOf({ customerSeq: null, customerRef: null }, 'QT-2026-0003 v2')).toEqual({ it: 'Acconto', en: 'Deposit' })
  })

  it("a quote's deposit: the quote's document, as before; none: the plain word", () => {
    expect(depositLabelOf(null, 'QT-2026-0003 v2')).toEqual({ it: "Acconto per l'offerta QT-2026-0003 v2", en: 'Deposit for quote QT-2026-0003 v2' })
    expect(depositLabelOf(null, null)).toEqual({ it: 'Acconto', en: 'Deposit' })
  })
})
