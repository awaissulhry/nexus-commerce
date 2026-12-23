import { describe, expect, it } from 'vitest'
import { orderTransferReference, PAID_WORDS, paidRefusal } from './paid-notices'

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
  it('what is left of an order: the papers it pays, each by its own text, three at most; none yet: the order in its customer’s words', () => {
    expect(orderTransferReference({ customerSeq: 14, customerRef: 'PO-7' }, ['Deposit quotation QT-2026-00001 v1 D00000042'], 'en')).toBe('Deposit quotation QT-2026-00001 v1 D00000042')
    expect(orderTransferReference({ customerSeq: 14, customerRef: 'PO-7' }, ['FT-118', 'FT-119', 'FT-120', 'FT-121'], 'it')).toBe('FT-118 FT-119 FT-120')
    expect(orderTransferReference({ customerSeq: 14, customerRef: ' ' }, [], 'it')).toBe('Ordine 14')
    expect(orderTransferReference({ customerSeq: null, customerRef: ' PO#7 & co ' }, [], 'en')).toBe('Order PO 7 co')
    expect(orderTransferReference(null, ['FT-118'], 'en')).toBe('FT-118')
  })
})
