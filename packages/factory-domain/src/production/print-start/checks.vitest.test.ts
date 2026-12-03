import { describe, expect, it } from 'vitest'
import { RELEASE_CHECKS, type ReleaseCheck, type ReleaseChecklist } from '../work-orders/release'
import { CHECK_CLASS, isMeasurementProblem, PRINT_EXTRA_CHECKS, printProblems } from './checks'

// Made-up facts: work order numbers and words are invented for the test.
const check = (code: ReleaseCheck['code'], state: ReleaseCheck['state'] = 'BLOCKED', message = `${code} is not ready.`): ReleaseCheck => ({ code, state, message, problems: state === 'BLOCKED' ? [{ path: `checks/${code}`, message }] : [] })
const list = (...checks: ReleaseCheck[]): ReleaseChecklist => ({ checks, releasable: checks.every((entry) => entry.state !== 'BLOCKED'), blockers: checks.flatMap((entry) => (entry.state === 'BLOCKED' ? entry.problems : [])) })

describe('every release check has a class (settle L1)', () => {
  it('structure, law, money, hold refuse; material and a credit warning warn', () => {
    for (const code of [...RELEASE_CHECKS, ...PRINT_EXTRA_CHECKS]) expect(CHECK_CLASS[code], code).toBeDefined()
    expect(['REVISION', 'LABEL_TEMPLATE', 'WORK_CENTRES', 'BOM', 'CELLS', 'BATCH_NUMBER'].map((code) => CHECK_CLASS[code as keyof typeof CHECK_CLASS])).toEqual(Array(6).fill('STRUCTURE'))
    expect([CHECK_CLASS.CERTIFICATE, CHECK_CLASS.COMPLIANCE_GATE]).toEqual(['LAW', 'LAW'])
    expect(CHECK_CLASS.CREDIT_HOLD).toBe('MONEY')
    expect(CHECK_CLASS).not.toHaveProperty('DEPOSIT') // owr-s2-f15dep: the print never waits for the deposit
    expect(CHECK_CLASS.HOLDS).toBe('HOLD')
    expect([CHECK_CLASS.MATERIAL, CHECK_CLASS.CREDIT_WARN, CHECK_CLASS.MEASUREMENTS]).toEqual(['WARN', 'WARN', 'WARN'])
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
    expect(answer).toMatchObject({ refused: true, needsMaterialReason: true, needsMeasurementReason: false })
  })

  it('a material shortage alone (and a credit warning) goes on, asking a reason for the material', () => {
    const answer = printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check('MATERIAL'), check('HOLDS', 'OK')) }], [{ code: 'CREDIT_WARN', workOrderNumber: null, words: 'Over the credit limit (a warning).' }])
    expect(answer).toMatchObject({ refused: false, needsMaterialReason: true })
    expect(answer.problems.map((problem) => problem.class)).toEqual(['WARN', 'WARN'])
  })

  it('a hold, a certificate, a credit hold or the gate refuse; nothing blocked: nothing listed', () => {
    for (const code of ['HOLDS', 'CERTIFICATE'] as const) expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check(code)) }]).refused, code).toBe(true)
    for (const code of ['CREDIT_HOLD', 'COMPLIANCE_GATE'] as const) expect(printProblems([], [{ code, workOrderNumber: null, words: 'No.' }]).refused, code).toBe(true)
    expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(check('REVISION', 'OK'), check('MATERIAL', 'OVERRIDDEN')) }])).toEqual({ problems: [], refused: false, needsMaterialReason: false, needsMeasurementReason: false })
  })
})

// owr-print-override (the Owner, 2026-12-04: "I should be able to print anyway … everything should be able to be overridden").
describe('a made-to-measure unit without its measurements warns (MEASUREMENTS), asking a reason; any other CELLS problem still refuses', () => {
  const cells = (...problems: { path: string; message: string }[]): ReleaseCheck => ({ code: 'CELLS', state: 'BLOCKED', message: problems.map((problem) => problem.message).join(' '), problems })
  const noTemplate = { path: 'cells/c-1/mtm', message: 'BLK 52 (made to measure for Test Rider): SEED-T-01 has no measurement template: choose the template its made-to-measure units are measured with.' }
  const waits = { path: 'cells/c-1/measures', message: "BLK 52: Test Rider's JACKET measures (revision 1) wait for the factory review; the unit is released once they are confirmed (Sales › Made-to-measure)." }

  it('only the unit’s own paths are measurement problems', () => {
    expect([noTemplate, waits].map(isMeasurementProblem)).toEqual([true, true])
    expect(['cells/c-1/size', 'cells/c-1/scope', 'cells/c-1/certificate', 'checks/CELLS', 'cells/c-1/mtm/x'].map((path) => isMeasurementProblem({ path }))).toEqual([false, false, false, false, false])
  })

  it('no template and measures waiting: two warnings, not refused, a reason asked; with a material shortage both reasons are asked', () => {
    const answer = printProblems([{ workOrderNumber: null, checklist: list(check('REVISION', 'OK'), cells(noTemplate, waits)) }])
    expect(answer.problems).toEqual([
      { code: 'MEASUREMENTS', class: 'WARN', workOrderNumber: null, words: noTemplate.message },
      { code: 'MEASUREMENTS', class: 'WARN', workOrderNumber: null, words: waits.message },
    ])
    expect(answer).toMatchObject({ refused: false, needsMaterialReason: false, needsMeasurementReason: true })
    expect(printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(cells(noTemplate), check('MATERIAL')) }])).toMatchObject({ refused: false, needsMaterialReason: true, needsMeasurementReason: true })
  })

  it('a size out of range beside the unit’s problem still refuses as STRUCTURE', () => {
    const answer = printProblems([{ workOrderNumber: 'WO-T-1', checklist: list(cells({ path: 'cells/c-1/size', message: 'BLK 60: the size is not in the style’s size range.' }, noTemplate)) }])
    expect(answer.problems.map((problem) => [problem.code, problem.class])).toEqual([
      ['CELLS', 'STRUCTURE'],
      ['MEASUREMENTS', 'WARN'],
    ])
    expect(answer.refused).toBe(true)
  })
})
