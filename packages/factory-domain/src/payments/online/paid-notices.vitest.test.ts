import { describe, expect, it } from 'vitest'
import { PAID_WORDS, paidRefusal, transferReference } from './paid-notices'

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
  it('an invoice by its number, a deposit by the customer\'s own number of its order, else its PO', () => {
    expect(transferReference({ number: 'FT-118' }, 'en')).toBe('FT-118')
    expect(transferReference({ order: { customerSeq: 14, customerRef: 'PO-7' } }, 'en')).toBe('Deposit, order PO-7')
    expect(transferReference({ order: { customerSeq: 14, customerRef: ' ' } }, 'en')).toBe('Deposit, order 14')
    expect(transferReference({ order: { customerSeq: null, customerRef: ' PO-7 ' } }, 'it')).toBe('Acconto, ordine PO-7')
    expect(transferReference({ order: null }, 'en')).toBe('Deposit')
  })
})
