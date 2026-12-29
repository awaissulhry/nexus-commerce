import { describe, expect, it } from 'vitest'
import { draftChecksOf, oneCheckPerCode, passableHold, passedHolds, SOURCE_NOT_APPROVED, SUPPLIER_NOT_ACTIVE, type DraftHoldFacts } from './draft-overrides'

const facts = (over: Partial<DraftHoldFacts>): DraftHoldFacts => ({ hold: null, supplierName: 'Conceria Demo', materialCode: 'MAT-1', notApproved: false, supplierOverride: false, ...over })
const notApproved = { code: 'NOT_APPROVED' as const, message: 'Conceria Demo is not an approved source of MAT-1: pick one of its sources, or add this supplier to them first.' }
const onHold = { code: 'SUPPLIER_BLOCKED' as const, message: 'Conceria Demo is on hold as a supplier: no new purchase order goes to it; pick another approved source.' }

describe('owr-ov-f2: the holds of a Draft PO a person passes with a reason (BLOCKS F1, F9)', () => {
  it('no approved source: anyone who may draft; the standing: only with purchasing.supplier.override; the rest never', () => {
    expect(passableHold(facts({ hold: notApproved }))).toBe(true)
    expect(passableHold(facts({ hold: onHold }))).toBe(false)
    expect(passableHold(facts({ hold: onHold, supplierOverride: true }))).toBe(true)
    for (const code of ['SUPPLIER_ARCHIVED', 'NOT_A_SUPPLIER', 'NO_SUPPLIER', 'MATERIAL_ARCHIVED', 'NOT_OPEN', 'PLAN_REPLACED', 'NOT_NEEDED', 'WAITING_APPROVAL'] as const) {
      expect(passableHold(facts({ hold: { code, message: 'x' }, supplierOverride: true })), code).toBe(false)
    }
    expect(draftChecksOf(facts({ hold: { code: 'SUPPLIER_ARCHIVED', message: 'x' }, supplierOverride: true }))).toEqual([])
    expect(draftChecksOf(facts({}))).toEqual([])
  })

  it('a standing that hides "not an approved source" asks both; each code once, its requests’ words together', () => {
    expect(draftChecksOf(facts({ hold: notApproved, notApproved: true }))).toEqual([{ code: SOURCE_NOT_APPROVED, words: notApproved.message, said: { en: notApproved.message, it: 'Conceria Demo is not an approved source of MAT-1: pick one of its sources, or add this supplier to them first.' }, overridable: true }])
    expect(draftChecksOf(facts({ hold: onHold, supplierOverride: true, notApproved: true }))).toEqual([
      { code: SUPPLIER_NOT_ACTIVE, words: onHold.message, said: { en: onHold.message, it: 'Conceria Demo is on hold as a supplier: no new purchase order goes to it; pick another approved source.' }, overridable: true },
      { code: SOURCE_NOT_APPROVED, words: notApproved.message, said: { en: notApproved.message, it: 'Conceria Demo non è una fonte approvata di MAT-1: scegli una delle sue fonti, oppure prima aggiungi questo fornitore.' }, overridable: true },
    ])
    const checks = [...draftChecksOf(facts({ hold: notApproved })), ...draftChecksOf(facts({ hold: notApproved })), ...draftChecksOf(facts({ hold: { ...notApproved, message: 'Other is not an approved source of MAT-2.' } }))]
    expect(oneCheckPerCode(checks)).toEqual([{ code: SOURCE_NOT_APPROVED, words: `${notApproved.message} Other is not an approved source of MAT-2.`, said: { en: 'Conceria Demo is not an approved source of MAT-1: pick one of its sources, or add this supplier to them first. Other is not an approved source of MAT-2.', it: 'Conceria Demo is not an approved source of MAT-1: pick one of its sources, or add this supplier to them first. Other is not an approved source of MAT-2.' }, overridable: true }])
    expect(passedHolds(oneCheckPerCode(draftChecksOf(facts({ hold: onHold, supplierOverride: true, notApproved: true }))))).toEqual(['SUPPLIER_BLOCKED', 'NOT_APPROVED'])
  })
})
