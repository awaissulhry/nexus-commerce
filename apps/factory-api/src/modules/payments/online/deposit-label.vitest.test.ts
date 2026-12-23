import { describe, expect, it } from 'vitest'
import { depositLabelOf } from './store'

/**
 * owr-s3-11 (plan § 5 walls): a deposit request's words as the customer reads them (GET /portal/payments/open-items, the pay link,
 * the card provider's description) name its order by the customer's own number, else its PO — never the office series (SO-…).
 * A quote's deposit: the customer's own quote number ("Il vostro preventivo 3"), never the office's QT-… series.
 */
describe('depositLabelOf (owr-s3-11)', () => {
  it("an order's deposit: the customer's PO, else the customer's own number, in both languages, never the office series", () => {
    expect(depositLabelOf({ customerSeq: 12, customerRef: 'PO-MADE-UP-7' }, null)).toEqual({ it: 'Acconto per il vostro ordine PO-MADE-UP-7', en: 'Deposit for your order PO-MADE-UP-7' })
    const label = depositLabelOf({ customerSeq: 12, customerRef: ' ' }, null)
    expect(label).toEqual({ it: 'Acconto per il vostro ordine 12', en: 'Deposit for your order 12' })
    expect(JSON.stringify(label)).not.toMatch(/\bSO-\d/)
  })

  it('an order with no number of its own: its PO; with neither: the plain word', () => {
    expect(depositLabelOf({ customerSeq: null, customerRef: 'PO-MADE-UP-7' }, null)).toEqual({ it: 'Acconto per il vostro ordine PO-MADE-UP-7', en: 'Deposit for your order PO-MADE-UP-7' })
    expect(depositLabelOf({ customerSeq: null, customerRef: null }, { customerSeq: 3 })).toEqual({ it: 'Acconto', en: 'Deposit' })
  })

  it("a quote's deposit: the customer's own quote number in both languages, never the office's QT-…", () => {
    const label = depositLabelOf(null, { customerSeq: 3 })
    expect(label).toEqual({ it: 'Acconto per il vostro preventivo 3', en: 'Deposit for your quote 3' })
    expect(JSON.stringify(label)).not.toMatch(/\bQT-\d/)
  })

  it('a quote with no number of its own, or no quote: the plain word', () => {
    expect(depositLabelOf(null, { customerSeq: null })).toEqual({ it: 'Acconto', en: 'Deposit' })
    expect(depositLabelOf(null, null)).toEqual({ it: 'Acconto', en: 'Deposit' })
  })
})
