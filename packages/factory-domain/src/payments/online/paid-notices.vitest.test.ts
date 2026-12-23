import { describe, expect, it } from 'vitest'
import { orderTransferReference, PAID_WORDS, paidRefusal, portalDepositReference } from './paid-notices'

describe('"I paid it": what may be told', () => {
  it('a paper that is not there, told already, or of no order is refused in words of both languages', () => {
    expect(paidRefusal(undefined)).toBe('NOT_FOUND')
    expect(paidRefusal({ orderId: 'o', told: true })).toBe('TOLD')
    expect(paidRefusal({ orderId: null, told: false })).toBe('NO_ORDER')
    expect(paidRefusal({ orderId: 'o', told: false })).toBeNull()
    for (const words of Object.values(PAID_WORDS)) for (const locale of ['en', 'it'] as const) expect(words[locale].length).toBeGreaterThan(10)
  })
})

describe('what to write in the transfer', () => {
  it('what is left of an order: the order in its own words, then the papers it pays, three at most', () => {
    expect(orderTransferReference({ customerSeq: 14, customerRef: 'PO-7' }, ['FT-118', 'D00000042'], 'en')).toBe('Order PO-7 FT-118 D00000042')
    expect(orderTransferReference({ customerSeq: 14, customerRef: ' ' }, [], 'it')).toBe('Ordine 14')
    expect(orderTransferReference({ customerSeq: null, customerRef: ' PO#7 & co ' }, ['1', '2', '3', '4'], 'it')).toBe('Ordine PO 7 co 1 2 3')
    expect(orderTransferReference(null, ['FT-118'], 'en')).toBe('FT-118')
  })

  it('a deposit paid from the portal: the order in its customer’s words, then the deposit’s code; never an office number', () => {
    const id = '0190f0e2-1111-7000-8000-00000000002a'
    expect(portalDepositReference(id, { customerRef: null, customerSeq: 14 }, 'en')).toBe('Deposit order 14 D00000042')
    expect(portalDepositReference(id, { customerRef: 'PO-7', customerSeq: 14 }, 'it')).toBe('Acconto ordine PO-7 D00000042')
    expect(portalDepositReference(id, null, 'it')).toBe('Acconto D00000042')
  })
})
