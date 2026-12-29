import { describe, expect, it } from 'vitest'
import { patternProblem } from './format'
import { DOCUMENT_KINDS, isFiscalKind } from './kinds'
import { makesItself, missingStartKinds, START_FISCAL_KINDS, START_KINDS, usualPattern, usualReset } from './start'

/** The series a factory starts with. */
describe('the first number series', () => {
  it('are the papers of one order, its check and the buying of its material, each once; only the DDT and the invoice are fiscal', () => {
    expect(new Set(START_KINDS).size).toBe(START_KINDS.length)
    expect(START_KINDS).toEqual(expect.arrayContaining(['QUOTE', 'SALES_ORDER', 'WORK_ORDER', 'BATCH', 'SHIPMENT', 'DDT', 'INVOICE', 'INSPECTION', 'RELEASE', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'LOT']))
    expect(START_FISCAL_KINDS).toEqual(['DDT', 'INVOICE'])
  })

  it('take the usual shape: a new count every year, a batch and a lot count on', () => {
    expect(usualPattern('INVOICE')).toBe('FT-{YYYY}-{N:5}')
    expect(usualReset('BATCH')).toBe('NEVER')
    expect(usualReset('LOT')).toBe('NEVER')
    for (const kind of START_KINDS) expect(patternProblem(usualPattern(kind), usualReset(kind), isFiscalKind(kind)), kind).toBeNull()
  })

  it('names only the kinds the company has no series of, in the order of the work', () => {
    expect(missingStartKinds([])).toEqual(START_KINDS)
    expect(missingStartKinds([{ kind: 'QUOTE' }, { kind: 'INVOICE' }, { kind: 'SUBCONTRACT' }])).toEqual(START_KINDS.filter((kind) => kind !== 'QUOTE' && kind !== 'INVOICE'))
    expect(missingStartKinds(START_KINDS.map((kind) => ({ kind })))).toEqual([])
  })

  it('every other paper makes its own at its first use, in a shape the window takes; never a paper of the law, the PPE register or a scan code', () => {
    for (const kind of DOCUMENT_KINDS.filter(makesItself)) expect(patternProblem(usualPattern(kind), usualReset(kind), false), kind).toBeNull()
    expect(DOCUMENT_KINDS.filter((kind) => !makesItself(kind)).sort()).toEqual(['CREDIT_NOTE', 'DDT', 'DEPOSIT_INVOICE', 'INVOICE', 'PPE_REGISTER', 'SELF_INVOICE'])
    expect(makesItself('BUNDLE')).toBe(false)
  })
})
