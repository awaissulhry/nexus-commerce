import { describe, expect, it } from 'vitest'
import { patternProblem } from './format'
import { isFiscalKind } from './kinds'
import { missingStartKinds, START_FISCAL_KINDS, START_KINDS, usualPattern, usualReset } from './start'

/** The series a factory starts with. */
describe('the first number series', () => {
  it('are the papers of one order and its check, each once; only the DDT and the invoice are fiscal', () => {
    expect(new Set(START_KINDS).size).toBe(START_KINDS.length)
    expect(START_KINDS).toEqual(expect.arrayContaining(['QUOTE', 'SALES_ORDER', 'WORK_ORDER', 'BATCH', 'SHIPMENT', 'DDT', 'INVOICE', 'INSPECTION', 'RELEASE']))
    expect(START_FISCAL_KINDS).toEqual(['DDT', 'INVOICE'])
  })

  it('take the usual shape: a new count every year, a batch counts on', () => {
    expect(usualPattern('INVOICE')).toBe('FT-{YYYY}-{N:5}')
    expect(usualReset('BATCH')).toBe('NEVER')
    for (const kind of START_KINDS) expect(patternProblem(usualPattern(kind), usualReset(kind), isFiscalKind(kind)), kind).toBeNull()
  })

  it('names only the kinds the company has no series of, in the order of the work', () => {
    expect(missingStartKinds([])).toEqual(START_KINDS)
    expect(missingStartKinds([{ kind: 'QUOTE' }, { kind: 'INVOICE' }, { kind: 'PURCHASE_ORDER' }])).toEqual(START_KINDS.filter((kind) => kind !== 'QUOTE' && kind !== 'INVOICE'))
    expect(missingStartKinds(START_KINDS.map((kind) => ({ kind })))).toEqual([])
  })
})
