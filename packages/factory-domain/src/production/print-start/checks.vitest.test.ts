import { describe, expect, it } from 'vitest'
import { RELEASE_CHECKS, type ReleaseCheck, type ReleaseChecklist } from '../work-orders/release'
import { RELEASE_OVERRIDE_CODES } from '../work-orders/release-overrides'
import { CHECK_CLASS, PRINT_EXTRA_CHECKS, printProblems } from './checks'

// Made-up facts: work order numbers and words are invented for the test.
const check = (code: ReleaseCheck['code'], state: ReleaseCheck['state'] = 'BLOCKED', message = `${code} is not ready.`): ReleaseCheck => ({ code, state, message, problems: state === 'BLOCKED' ? [{ path: `checks/${code}`, message }] : [] })
const list = (...checks: ReleaseCheck[]): ReleaseChecklist => ({ checks, releasable: checks.every((entry) => entry.state !== 'BLOCKED'), blockers: checks.flatMap((entry) => (entry.state === 'BLOCKED' ? entry.problems : [])) })

describe('every release check has a class (settle L1)', () => {
  it('structure, law, money, hold refuse; material and a credit warning warn', () => {
    for (const code of [...RELEASE_CHECKS, ...PRINT_EXTRA_CHECKS, ...RELEASE_OVERRIDE_CODES]) expect(CHECK_CLASS[code], code).toBeDefined()
    expect(['REVISION', 'LABEL_TEMPLATE', 'WORK_CENTRES', 'BOM', 'CELLS', 'BATCH_NUMBER'].map((code) => CHECK_CLASS[code as keyof typeof CHECK_CLASS])).toEqual(Array(6).fill('STRUCTURE'))
    expect([CHECK_CLASS.CERTIFICATE, CHECK_CLASS.COMPLIANCE_GATE]).toEqual(['LAW', 'LAW'])
    expect(CHECK_CLASS.CREDIT_HOLD).toBe('MONEY')
    expect(CHECK_CLASS).not.toHaveProperty('DEPOSIT') // owr-s2-f15dep: the print never waits for the deposit
    expect(CHECK_CLASS.HOLDS).toBe('HOLD')
    expect([CHECK_CLASS.MATERIAL, CHECK_CLASS.CREDIT_WARN, ...RELEASE_OVERRIDE_CODES.map((code) => CHECK_CLASS[code])]).toEqual(Array(2 + RELEASE_OVERRIDE_CODES.length).fill('WARN'))
    expect([CHECK_CLASS.WORK_ORDERS, CHECK_CLASS.BASKETS]).toEqual(['STRUCTURE', 'STRUCTURE'])
  })
})

describe('printProblems: only WARN rows let it go on', () => {
  it('lists every problem of every work order with its class and number', () => {
    const answer = printProblems([
      { workOrderNumber: 'WO-T-1', checklist: list(check('REVISION', 'OK'), check('BOM'), check('MATERIAL')) },
      { workOrderNumber: 'WO-T-2', checklist: list(check('HOLDS')) },
    ])
    expect(answer.problems).toEqual([
      { code: 'BOM', class: 'STRUCTURE', workOrderNumber: 'WO-T-1', words: 'BOM is not ready.' },
      { code: 'MATERIAL', class: 'WARN', workOrderNumber: 'WO-T-1', words: 'MATERIAL is not ready.' },
      { code: 'HOLDS', class: 'HOLD', workOrderNumber: 'WO-T-2', words: 'HOLDS is not ready.' },
    ])
    expect(answer).toMatchObject({ refused: true, needsMaterialReason: true, overrideCodes: [] })
  })

  it('a material shortage alone (and a credit warning) goes on, asking a reason for the material', () => {
    const answer = printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check('MATERIAL'), check('HOLDS', 'OK')) }], [{ code: 'CREDIT_WARN', workOrderNumber: null, words: 'Over the credit limit (a warning).' }])
    expect(answer).toMatchObject({ refused: false, needsMaterialReason: true })
    expect(answer.problems.map((problem) => problem.class)).toEqual(['WARN', 'WARN'])
  })

  it('a hold, a certificate, a credit hold or the gate refuse; nothing blocked: nothing listed', () => {
    for (const code of ['HOLDS', 'CERTIFICATE'] as const) expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check(code)) }]).refused, code).toBe(true)
    for (const code of ['CREDIT_HOLD', 'COMPLIANCE_GATE'] as const) expect(printProblems([], [{ code, workOrderNumber: null, words: 'No.' }]).refused, code).toBe(true)
    expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check('REVISION', 'OK'), check('MATERIAL', 'OVERRIDDEN')) }])).toEqual({ problems: [], refused: false, needsMaterialReason: false, overrideCodes: [] })
  })
})

// owr-print-override + owr-ov-b1 (the Owner, 2026-12-04: "I should be able to print anyway … everything should be able to be overridden").
describe('a release stop this person may pass warns under its own code, asking the kit’s reason; a hard one still refuses', () => {
  const cells = (...problems: { path: string; message: string }[]): ReleaseCheck => ({ code: 'CELLS', state: 'BLOCKED', message: problems.map((problem) => problem.message).join(' '), problems })
  const noTemplate = { path: 'cells/c-1/mtm', message: 'BLK 52 (made to measure for Test Rider): SEED-T-01 has no measurement template: choose the template its made-to-measure units are measured with.' }
  const waits = { path: 'cells/c-1/measures', message: "BLK 52: Test Rider's JACKET measures (revision 1) wait for the factory review; the unit is released once they are confirmed (Sales › Made-to-measure)." }
  const size = { path: 'cells/c-2/size', message: 'BLK 60: the size is not in the style’s size range.' }
  const scope = { path: 'cells/c-3/scope', message: 'RED 52: not released yet (revision 2 is released for BLK in 50–54 only).' }
  const bom = (...problems: { path: string; message: string }[]): ReleaseCheck => ({ code: 'BOM', state: 'BLOCKED', message: 'The BOM does not cover a cell.', problems })
  const gap = { path: 'cells/c-2/bom/l-9', message: 'BLK 60: line 9 (Leather) has no quantity for size 60.' }

  it('no template and measures waiting: two MEASUREMENTS warnings, not refused, the kit’s reason asked; with a material shortage both are asked', () => {
    const answer = printProblems([{ workOrderNumber: null, checklist: list(check('REVISION', 'OK'), cells(noTemplate, waits)) }])
    expect(answer.problems).toEqual([
      { code: 'MEASUREMENTS', class: 'WARN', workOrderNumber: null, words: noTemplate.message },
      { code: 'MEASUREMENTS', class: 'WARN', workOrderNumber: null, words: waits.message },
    ])
    expect(answer).toMatchObject({ refused: false, needsMaterialReason: false, overrideCodes: ['MEASUREMENTS'] })
    expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(cells(noTemplate), check('MATERIAL')) }])).toMatchObject({ refused: false, needsMaterialReason: true, overrideCodes: ['MEASUREMENTS'] })
  })

  it('B13 + B14: a BOM gap and a size out of range warn; a cell outside the released scope warns only with product.bom.release', () => {
    const entry = { workOrderNumber: 'WO-T-1', checklist: list(bom(gap), cells(size, scope)) }
    const sales = printProblems([entry])
    expect(sales.problems.map((problem) => [problem.code, problem.class])).toEqual([
      ['BOM_GAP', 'WARN'],
      ['SIZE_RANGE', 'WARN'],
      ['CELLS', 'STRUCTURE'],
    ])
    expect(sales).toMatchObject({ refused: true, overrideCodes: ['BOM_GAP', 'SIZE_RANGE'] })
    const keeper = printProblems([entry], [], { scope: true })
    expect(keeper).toMatchObject({ refused: false, overrideCodes: ['BOM_GAP', 'SIZE_RANGE', 'RELEASE_SCOPE'] })
  })

  // owr-ov-b3 (BLOCKS B9): the product's own release of a DRAFT revision the print releases first — a stop it may pass under its own code.
  it('B9: a draft revision warns (REVISION_DRAFT) with product.bom.release; the product’s stops: its own code when it may pass it, else a stop', () => {
    const draft = { code: 'REVISION' as const, state: 'BLOCKED' as const, message: 'Revision 2 is DRAFT.', problems: [{ path: 'checks/REVISION/draft', message: 'Revision 2 is DRAFT.' }] }
    const entry = { workOrderNumber: null, checklist: list(draft) }
    expect(printProblems([entry]).refused).toBe(true)
    const keeper = printProblems([entry], [{ code: 'PRODUCT_RELEASE', workOrderNumber: null, words: 'The routing has no step.', override: 'NO_STEPS' }], { scope: true, revision: true })
    expect(keeper.problems.map((problem) => [problem.code, problem.class])).toEqual([
      ['REVISION_DRAFT', 'WARN'],
      ['NO_STEPS', 'WARN'],
    ])
    expect(keeper).toMatchObject({ refused: false, overrideCodes: ['REVISION_DRAFT', 'NO_STEPS'] })
    expect(printProblems([entry], [{ code: 'PRODUCT_RELEASE', workOrderNumber: null, words: 'A sub-assembly is a draft.' }], { scope: true, revision: true })).toMatchObject({ refused: true, overrideCodes: ['REVISION_DRAFT'] })
  })

  it('a work order with no cell, and too many baskets, still refuse as STRUCTURE', () => {
    expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check('CELLS')) }]).problems.map((problem) => problem.class)).toEqual(['STRUCTURE'])
    expect(printProblems([], [{ code: 'BASKETS', workOrderNumber: null, words: 'Too many baskets.' }])).toMatchObject({ refused: true, overrideCodes: [] })
  })
})
