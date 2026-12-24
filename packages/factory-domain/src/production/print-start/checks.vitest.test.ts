import { describe, expect, it } from 'vitest'
import { RELEASE_CHECKS, type ReleaseCheck, type ReleaseChecklist } from '../work-orders/release'
import { RELEASE_OVERRIDE_CODES } from '../work-orders/release-overrides'
import { CHECK_CLASS, makingSiteInactiveWords, makingSiteWords, PRINT_EXTRA_CHECKS, printProblems, revisionObsoleteWords, sameSizeTwice, sameSizeTwiceWords, stopsThePrint, WORK_ORDER_SERIES_WORDS, workOrderRefusedWords } from './checks'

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

describe('what stands before the print, for every page that says it', () => {
  it('what refuses it, and a wish of the customer; never a short material or a price that waits for a second yes', () => {
    const stops = (Object.keys(CHECK_CLASS) as (keyof typeof CHECK_CLASS)[]).filter((code) => stopsThePrint({ code, class: CHECK_CLASS[code] }))
    expect(stops).toEqual(expect.arrayContaining(['CUSTOMER_ASKS', 'CERTIFICATE', 'REVISION', 'CREDIT_HOLD', 'HOLDS']))
    for (const code of ['MATERIAL', 'PRICE_YES_WAITS', 'CREDIT_WARN', 'SIZES_TO_FOLLOW'] as const) expect(stops).not.toContain(code)
    expect(stops.filter((code) => CHECK_CLASS[code] === 'WARN')).toEqual(['CUSTOMER_ASKS'])
  })
})

describe('printProblems: only WARN rows let it go on', () => {
  it('a product without steps: never "no work place"; said once, and the press names the code that the release reads', () => {
    const product = { id: 'p-1', code: 'T-1', name: 'Made-up jacket' }
    const none: ReleaseCheck = { code: 'WORK_CENTRES', state: 'BLOCKED', message: 'No step.', problems: [{ path: 'checks/WORK_CENTRES/none', message: 'No step.' }] }
    // In use without steps: its own words, about the product.
    const alone = printProblems([{ workOrderNumber: null, product, checklist: list(none) }])
    expect(alone.overrideCodes).toEqual(['NO_WORK_CENTRE'])
    expect(alone.problems).toMatchObject([{ code: 'NO_WORK_CENTRE', class: 'WARN', params: { noSteps: 1 }, said: { en: 'The product has no steps yet: nothing of it is scanned on its way through the factory.' } }])
    // Put in use by this press: the product's own stop says it, and gives it the usual way.
    const release = { code: 'PRODUCT_RELEASE' as const, workOrderNumber: null, product, words: 'The routing has no operation yet.', override: 'NO_STEPS' }
    const both = printProblems([{ workOrderNumber: null, product, checklist: list(none) }], [release])
    expect(both.problems.map((problem) => problem.code)).toEqual(['NO_STEPS'])
    expect(both.overrideCodes).toEqual(['NO_WORK_CENTRE', 'NO_STEPS'])
    // Another product's stop says nothing about this one; and a place that is really missing is still said.
    expect(printProblems([{ workOrderNumber: null, product, checklist: list(none) }], [{ ...release, product: { ...product, id: 'p-2' } }]).problems.map((problem) => problem.code)).toEqual(['NO_WORK_CENTRE', 'NO_STEPS'])
    const missing: ReleaseCheck = { ...none, problems: [{ path: 'checks/WORK_CENTRES/SEWING', message: 'No sewing place.' }] }
    expect(printProblems([{ workOrderNumber: null, product, checklist: list(missing) }], [release]).problems[0]).toMatchObject({ code: 'NO_WORK_CENTRE', words: 'No sewing place.' })
  })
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
  const waits = { path: 'cells/c-1/measures', message: "BLK 52: Test Rider's JACKET measures (version 1) wait for the factory review; the unit is released once they are confirmed (Sales › Made-to-measure)." }
  const size = { path: 'cells/c-2/size', message: 'BLK 60: the size is not in the style’s size range.' }
  const scope = { path: 'cells/c-3/scope', message: 'RED 52: not released yet (version 2 is released for BLK in 50–54 only).' }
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
    const draft = { code: 'REVISION' as const, state: 'BLOCKED' as const, message: 'Version 2 is DRAFT.', problems: [{ path: 'checks/REVISION/draft', message: 'Version 2 is DRAFT.' }] }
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

// vid PR-17 (found while scripting OFF-10, 2026-12-20): the preview said ONE WORK_ORDERS for every refusal of the work orders, which the
// window read as "a making site or a number series is missing" — even for "Size 52 is not in the style's size range.".
describe('vid PR-17 — each refusal of the print\'s work orders its own code; a size out of the range warns per line', () => {
  it('MAKING_SITE, WORK_ORDER_SERIES and SAME_SIZE_TWICE refuse (STRUCTURE), each in its own words with the way to fix it', () => {
    expect([CHECK_CLASS.MAKING_SITE, CHECK_CLASS.WORK_ORDER_SERIES, CHECK_CLASS.SAME_SIZE_TWICE, CHECK_CLASS.WORK_ORDERS]).toEqual(Array(4).fill('STRUCTURE'))
    expect(makingSiteWords('SEED-T-01')).toBe('Choose the making site of SEED-T-01 in Make work orders… first: its lines name no site and the company has several plants.')
    expect(WORK_ORDER_SERIES_WORDS).toBe('The company has no active work order number series: an administrator sets one up in Admin › Documents & numbering.')
    expect(sameSizeTwiceWords('SEED-T-01', [2, 3], '52')).toBe("Lines 2, 3 are the same colour and size 52 of SEED-T-01: one work order holds one cell per colour and size. Make one of them its own work order first: Make work orders… in that line's menu.")
    expect(workOrderRefusedWords('SEED-T-01', 'Version 2 is OBSOLETE.')).toBe('The work order of SEED-T-01 cannot be made: Version 2 is OBSOLETE.')
    const answer = printProblems([], [{ code: 'WORK_ORDER_SERIES', workOrderNumber: null, words: WORK_ORDER_SERIES_WORDS }, { code: 'SAME_SIZE_TWICE', workOrderNumber: null, words: 'Lines 2, 3 …', params: { style: 'SEED-T-01', lines: '2, 3', size: '52' } }])
    expect(answer.problems).toEqual([
      { code: 'WORK_ORDER_SERIES', class: 'STRUCTURE', workOrderNumber: null, words: WORK_ORDER_SERIES_WORDS },
      { code: 'SAME_SIZE_TWICE', class: 'STRUCTURE', workOrderNumber: null, words: 'Lines 2, 3 …', params: { style: 'SEED-T-01', lines: '2, 3', size: '52' } },
    ])
    expect(answer).toMatchObject({ refused: true, overrideCodes: [] })
  })

  it('a size out of the range: SIZE_RANGE, a warning, with its line, size and range by the problem\'s path; other problems carry none', () => {
    const cells: ReleaseCheck = {
      code: 'CELLS',
      state: 'BLOCKED',
      message: 'BLK 52, BLK 60 are no longer in the style’s size range.',
      problems: [
        { path: 'cells/c-1/size', message: 'BLK 52: the size is not in the style’s size range.' },
        { path: 'cells/c-2/size', message: 'BLK 60: the size is not in the style’s size range.' },
      ],
    }
    const params = { 'cells/c-1/size': { line: 2, size: '52', range: '44, 46, 48, 50' }, 'cells/c-2/size': { line: 3, size: '60', range: '44, 46, 48, 50' } }
    const answer = printProblems([{ workOrderNumber: null, checklist: list(cells, check('BOM')), params }])
    expect(answer.problems).toEqual([
      { code: 'SIZE_RANGE', class: 'WARN', workOrderNumber: null, words: 'BLK 52: the size is not in the style’s size range.', params: params['cells/c-1/size'] },
      { code: 'SIZE_RANGE', class: 'WARN', workOrderNumber: null, words: 'BLK 60: the size is not in the style’s size range.', params: params['cells/c-2/size'] },
      { code: 'BOM', class: 'STRUCTURE', workOrderNumber: null, words: 'BOM is not ready.' },
    ])
    expect(printProblems([{ workOrderNumber: null, checklist: list(cells), params }])).toMatchObject({ refused: false, overrideCodes: ['SIZE_RANGE'] })
  })

  it('sameSizeTwice: the colour and size two lines of one work order would both make, with the lines in order; none when they differ', () => {
    const blk = 'colour-blk'
    const red = 'colour-red'
    expect(
      sameSizeTwice([
        { seq: 3, colourwayId: blk, sizes: [{ size: '52', quantity: 1 }] },
        { seq: 1, colourwayId: blk, sizes: [{ size: '50', quantity: 1 }, { size: '52', quantity: 2 }] },
        { seq: 2, colourwayId: red, sizes: [{ size: '52', quantity: 1 }] },
        { seq: 4, colourwayId: blk, sizes: [{ size: '50', quantity: 0 }] },
      ]),
    ).toEqual([{ lines: [1, 3], size: '52' }])
    expect(sameSizeTwice([{ seq: 1, colourwayId: blk, sizes: [{ size: '52', quantity: 1 }] }, { seq: 2, colourwayId: red, sizes: [{ size: '52', quantity: 1 }] }])).toEqual([])
  })
})

// FR-2 (R2 #16): the two rare causes of a work order the print cannot make were WORK_ORDERS with the API's English inside the Italian
// words. Each has its own code now (picked by the refusal's path in the API), its words and the names the window says them with.
describe('FR-2 — a making site that is not active and an obsolete revision: their own codes, never WORK_ORDERS', () => {
  it('both refuse (STRUCTURE) and are print checks of their own', () => {
    expect(PRINT_EXTRA_CHECKS).toContain('MAKING_SITE_INACTIVE')
    expect(PRINT_EXTRA_CHECKS).toContain('REVISION_OBSOLETE')
    expect([CHECK_CLASS.MAKING_SITE_INACTIVE, CHECK_CLASS.REVISION_OBSOLETE]).toEqual(['STRUCTURE', 'STRUCTURE'])
  })

  it('each in its own words, with the way on and who can; the names travel as params', () => {
    expect(makingSiteInactiveWords('SEED-T-01')).toBe('The making site of SEED-T-01 is not an active plant: choose another one in Make work orders… first.')
    expect(revisionObsoleteWords('SEED-T-01', 2)).toBe('The order lines of SEED-T-01 are made to version 2, which is obsolete: a person who manages the products decides which version they are made to.')
    const answer = printProblems([], [
      { code: 'MAKING_SITE_INACTIVE', workOrderNumber: null, words: makingSiteInactiveWords('SEED-T-01'), params: { style: 'SEED-T-01' } },
      { code: 'REVISION_OBSOLETE', workOrderNumber: null, words: revisionObsoleteWords('SEED-T-02', 2), params: { style: 'SEED-T-02', revision: 2 } },
    ])
    expect(answer.problems).toEqual([
      { code: 'MAKING_SITE_INACTIVE', class: 'STRUCTURE', workOrderNumber: null, words: makingSiteInactiveWords('SEED-T-01'), params: { style: 'SEED-T-01' } },
      { code: 'REVISION_OBSOLETE', class: 'STRUCTURE', workOrderNumber: null, words: revisionObsoleteWords('SEED-T-02', 2), params: { style: 'SEED-T-02', revision: 2 } },
    ])
    expect(answer).toMatchObject({ refused: true, overrideCodes: [] })
  })
})
