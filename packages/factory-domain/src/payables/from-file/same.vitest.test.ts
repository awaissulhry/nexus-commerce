import { describe, expect, it } from 'vitest'
import { asHere, saysOther } from './same'

const IBAN = 'IT60X0542811101000000123456'
const said = {
  kind: 'INVOICE' as const, currency: 'EUR', netTotal: 4_000, vatTotal: 880, grossTotal: 4_880, withholdingAmount: null,
  vatSummary: [{ rate: '22.00', nature: null, taxable: 4_000, vat: 880 }],
  paymentTerms: { condition: 'TP02', installments: [{ method: 'MP05', amount: 4_880, dueDate: '2026-12-31', iban: IBAN }] },
}

describe('the same number and day again', () => {
  it('is the same invoice when it says the same: however its rows were kept', () => {
    expect(saysOther(asHere(said), said)).toBeNull()
    const kept = { ...asHere(said), withholdingAmount: 0, vatSummary: [{ vat: 880, taxable: 4_000, nature: null, rate: '22' }], paymentTerms: { installments: [{ iban: ` ${IBAN.toLowerCase().slice(0, 4)} ${IBAN.slice(4)}`, amount: 4_880 }] } }
    expect(saysOther(kept, said)).toBeNull()
  })
  it('is another one with any other sum, kind or currency', () => {
    for (const other of [{ grossTotal: 488_000 }, { netTotal: 4_001 }, { vatTotal: 0 }, { currency: 'CHF' }, { kind: 'CREDIT_NOTE' as const }, { withholdingAmount: 800 }, { vatSummary: [{ rate: null, nature: 'N6.1', taxable: 4_000, vat: 880 }] }]) expect(saysOther(asHere(said), { ...said, ...other }), JSON.stringify(other)).toBe('OTHER_SUM')
  })
  it('the same sums on another account are said by themselves: that is how money goes astray', () => {
    const paid = (iban: string | null) => ({ ...said, paymentTerms: { condition: 'TP02', installments: [{ method: 'MP05', amount: 4_880, dueDate: '2026-12-31', iban }] } })
    expect(saysOther(asHere(said), paid('DE89370400440532013000'))).toBe('OTHER_ACCOUNT')
    expect(saysOther(asHere(paid(null)), said)).toBe('OTHER_ACCOUNT')
    expect(saysOther(asHere({ ...said, paymentTerms: null }), paid(null))).toBeNull()
  })
  it('one that somebody typed knows its sums and no more', () => {
    const typed = { ...asHere(said), fromXml: false, vatSummary: [], paymentTerms: null }
    expect([saysOther(typed, said), saysOther({ ...typed, grossTotal: 4_881 }, said)]).toEqual([null, 'OTHER_SUM'])
  })
})
