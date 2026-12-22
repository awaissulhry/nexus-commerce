import { describe, expect, it } from 'vitest'
import { bundleFlow } from '../../production/bundles/split'
import { standingScans, type ScanFact, type ScanOperation } from '../../production/scans/rules'
import { clearedBy, garmentsAtCheck, goesWithoutLabel, isPaperWait, LABEL_REASONS, LABEL_WAITS, labelReasonWords, labelsMissing, labelWaitOf, nothingToCheckRefusal, quietUndoRefusal, quietUndoStops, releaseWaits, releaseWaitsAhead, waitPassedBy } from './basket'
import type { LabelCause, LabelRefusal } from '../../production/serials/rules'
import type { ReleaseCheck, ReleaseFacts } from './rules'

/** One basket passed and released in one press, and its quick undo: what the release waits for, and what ends the undo. Made-up data. */

const check = (code: ReleaseCheck['code'], state: ReleaseCheck['state']): ReleaseCheck => ({ code, state, message: `${code} is ${state}`, fix: 'Do it.' })

describe('what the release waits for', () => {
  it('the open checks, without the labels and serials the press prints itself', () => {
    const waits = releaseWaits([check('CERTIFICATE', 'OK'), check('DOCUMENTS', 'OPEN'), check('LABELS', 'OPEN'), check('SERIALS', 'OPEN'), check('SECOND_PERSON', 'OPEN')])
    expect(waits.map((wait) => wait.code)).toEqual(['DOCUMENTS', 'SECOND_PERSON'])
    expect(waits.map((wait) => isPaperWait(wait.code))).toEqual([true, false])
  })

  it('a paper is for its keeper, anything else for who may release', () => {
    expect(clearedBy('DOCUMENTS')).toBe('compliance.declarations.manage')
    expect(clearedBy('CERTIFICATE')).toBe('compliance.certificates.manage')
    expect(clearedBy('SECOND_PERSON')).toBe('quality.garments.release')
  })
})

describe('what the release would wait for, asked before the check is signed', () => {
  const facts: ReleaseFacts = {
    workOrder: { number: 'WO-1', status: 'IN_PROGRESS' },
    inspection: null,
    cell: { label: 'RED 50', pieces: 2, netReleased: 0 },
    quantity: null,
    tracking: 'SERIAL',
    serials: { named: 0, problems: [], available: 0 },
    labels: { printed: 0 },
    certificate: { allowed: true, words: 'Certificate CERT-1 covers it.' },
    documents: [],
    lotsOnHold: [],
    maker: null,
    secondPerson: { reasons: ['CUSTOMER'], releaserIsInspector: null },
  }
  const codes = (over: Partial<ReleaseFacts>, garments = 1) => releaseWaitsAhead({ ...facts, ...over }, garments).map((wait) => wait.code)

  it('nothing while all is there: no check signed yet, no label printed yet and the second person are not said here', () => {
    expect(codes({})).toEqual([])
    expect(codes({ maker: { made: true, words: 'You made it.' } })).toEqual([])
  })

  it('the paper that is missing, garments over the plan, work that is not released', () => {
    expect(codes({ certificate: { allowed: false, words: 'No certificate covers it.' } })).toEqual(['CERTIFICATE'])
    expect(codes({ documents: [{ code: 'DOC', message: 'The declaration is missing.' }] })).toEqual(['DOCUMENTS'])
    expect(codes({}, 3)).toEqual(['QUANTITY'])
    expect(codes({ workOrder: { number: 'WO-1', status: 'ON_HOLD' } })).toEqual(['WORK_ORDER'])
  })

  it('whether the press has labels to print', () => {
    expect([labelsMissing(facts, 1), labelsMissing({ ...facts, serials: { ...facts.serials, available: 1 } }, 1)]).toEqual([true, false])
    const batch: ReleaseFacts = { ...facts, tracking: 'BATCH', cell: { ...facts.cell, netReleased: 1 }, labels: { printed: 2 } }
    expect([labelsMissing(batch, 1), labelsMissing(batch, 2)]).toEqual([false, true])
  })
})

describe('a garment label nobody can print', () => {
  const without = (reason: string, codes: readonly string[] = ['GARMENT_LABELS_OUTSIDE']) => ({ reason, codes })

  it('is passed with a reason, for a style traced by batch only, and nothing else is passed with it', () => {
    expect([waitPassedBy('LABELS', 'BATCH', 'NO_PRINTER'), waitPassedBy('LABELS', 'SERIAL', 'NO_PRINTER'), waitPassedBy('CERTIFICATE', 'BATCH', null)]).toEqual(['GARMENT_LABELS_OUTSIDE', null, null])
    const goes = (tracking: 'BATCH' | 'SERIAL', override?: ReturnType<typeof without>) => goesWithoutLabel(tracking, 'NO_PRINTER', override)
    expect([goes('BATCH', without('It is on it.')), goes('SERIAL', without('It is on it.')), goes('BATCH', without(' a ')), goes('BATCH', without('It is on it.', ['RELEASE_OVER_CELL'])), goes('BATCH')]).toEqual([true, false, false, false, false])
  })

  it('no reason passes a certificate, a rule of the label, or something nobody has a name for', () => {
    expect(LABEL_WAITS.filter((label) => waitPassedBy('LABELS', 'BATCH', label) === null)).toEqual(['CERTIFICATE', 'RULE', 'NOT_PRINTABLE'])
    for (const label of ['CERTIFICATE', 'RULE', 'NOT_PRINTABLE'] as const) expect(goesWithoutLabel('BATCH', label, without('It goes on before it leaves.')), label).toBe(false)
    // Said first, also of an order without a label: the certificate is of the garment, not of the paper.
    expect(labelWaitOf({ code: 'CERTIFICATE' }, false)).toBe('CERTIFICATE')
  })

  it('says why there is none', () => {
    const refused = (code: LabelRefusal['code'], cause?: LabelCause) => ({ code, ...(cause ? { why: { cause } } : {}) })
    expect([labelWaitOf(refused('LABEL_NOT_PRINTABLE'), false), labelWaitOf(refused('NO_PRINTER'), true), labelWaitOf(refused('LABEL_NOT_PRINTABLE'), true)]).toEqual(['NO_TEMPLATE', 'NO_PRINTER', 'NOT_PRINTABLE'])
    // Each thing that can be put right is said by its own name, never only "it cannot be printed".
    expect((['PRINTER', 'MEASURES', 'TO_CHECK', 'PERSON', 'PERSON_NO_POINT', 'PERSON_TO_CHECK', 'PERSON_CHANGED', 'LANGUAGE', 'ROOM', 'RULE'] as const).map((cause) => labelWaitOf(refused('LABEL_NOT_PRINTABLE', cause), true))).toEqual(['PRINTER_TOO_SMALL', 'NO_MEASURES', 'MEASURES_TO_CHECK', 'NO_PERSON_MEASURES', 'PERSON_NO_POINT', 'PERSON_TO_CHECK', 'PERSON_CHANGED', 'NO_LANGUAGE', 'NO_ROOM', 'RULE'])
    expect(labelWaitOf(refused('TEMPLATE_NOT_ACTIVE'), true)).toBe('RETIRED')
  })

  it('a fixed reason is read in the language of the reader; own words stay as they were written', () => {
    expect(labelReasonWords(LABEL_REASONS[0]!.words.en, 'it')).toBe("L'etichetta è già sul capo.")
    expect(labelReasonWords('Sewn on by hand', 'ur')).toBe('Sewn on by hand')
  })
})

describe('how many garments of a basket the check signs', () => {
  const op = (id: string, seq: number, workCentreKind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: id, name: id, scanRequired: true, workCentreKind })
  const route = [op('cut', 10, 'CUTTING'), op('sew', 20, 'SEWING'), op('qc', 30, 'INSPECTION'), op('pack', 40, 'PACKING')]
  const basket = { id: 'b1', code: 'B-1', quantity: 10, createdAt: new Date(0) }
  type Count = readonly [step: string, good: number, scrap?: number, rework?: number]
  const scan = ([step, good, scrap = 0, rework = 0]: Count, index: number): ScanFact => ({ id: `${step}-${index}`, kind: 'REPORT', bundleId: 'b1', workOrderOperationId: step, correctsId: null, goodQuantity: good, scrapQuantity: scrap, reworkQuantity: rework, workerId: null, stationId: null, deviceId: null, clientScanId: `${step}-${index}`, deviceTime: null, serverTime: new Date(1_000 + index) })
  const signs = (counts: readonly Count[], more: { readonly children?: readonly number[]; readonly done?: { readonly at: string; readonly quantity: number; readonly good: number } } = {}) =>
    garmentsAtCheck(
      basket,
      route,
      'qc',
      bundleFlow({
        bundle: basket,
        operations: route,
        standing: standingScans(counts.map(scan)),
        children: (more.children ?? []).map((quantity) => ({ quantity, status: 'ACTIVE' as const })),
        reworks: more.done ? [{ id: 'r1', status: 'DONE' as const, quantity: more.done.quantity, goodQuantity: more.done.good, reasonCode: 'RESTITCH', foundAtOperationId: more.done.at, reworkAtOperationId: 'sew', sourceScanId: `${more.done.at}-3`, createdAt: new Date(2_000) }] : [],
        parent: null,
      }),
    )
  const sewn: readonly Count[] = [['cut', 10], ['sew', 10]]

  it('the first time: what the step before passed on', () => {
    expect(signs(sewn)).toBe(10)
    expect(signs([['cut', 10], ['sew', 9, 1]])).toBe(9)
    // Moved here by hand, the step before not reported: the garments of the basket.
    expect(signs([['cut', 10]])).toBe(10)
  })

  it('back from Packing with two found bad: the other eight; found bad at the quality step itself: the same', () => {
    expect(signs([...sewn, ['qc', 10], ['pack', 8, 2]])).toBe(8)
    expect(signs([...sewn, ['qc', 10], ['pack', 8, 0, 2]])).toBe(8)
    expect(signs([...sewn, ['qc', 8, 2]])).toBe(8)
    expect(signs([...sewn, ['qc', 9, 1], ['pack', 8, 1]])).toBe(8)
  })

  it('a finished rework gives its good garments back; the bad ones split off are not taken off twice', () => {
    expect(signs([...sewn, ['qc', 10], ['pack', 8, 0, 2]], { done: { at: 'pack', quantity: 2, good: 2 } })).toBe(10)
    expect(signs([...sewn, ['qc', 10], ['pack', 8, 0, 2]], { done: { at: 'pack', quantity: 2, good: 1 } })).toBe(9)
    expect(signs([...sewn, ['qc', 10], ['pack', 8, 2]], { children: [2] })).toBe(8)
  })

  it('none is left: said in words, with what to do', () => {
    expect(signs([...sewn, ['qc', 10], ['pack', 0, 10]])).toBe(0)
    expect(nothingToCheckRefusal('B-1')).toMatchObject({ code: 'NOTHING_TO_CHECK', message: expect.stringMatching(/no garment is left to pass/), fix: expect.stringMatching(/count corrected/) })
  })
})

describe('the quick undo', () => {
  it('is of one\'s own release, once', () => {
    expect(quietUndoRefusal({ basket: 'B-1', own: true, reversed: false })).toBeNull()
    expect(quietUndoRefusal({ basket: 'B-1', own: false, reversed: false })?.code).toBe('NOT_YOURS')
    expect(quietUndoRefusal({ basket: 'B-1', own: true, reversed: true })?.code).toBe('RELEASE_UNDO_LATE')
  })

  it('ends when the basket goes on or its garments leave; the words name the way that is left', () => {
    const basket = { id: 'b1', code: 'B-1' }
    expect(quietUndoStops({ basket, movedOn: false, gone: false })).toEqual([])
    const [moved] = quietUndoStops({ basket, movedOn: true, gone: false })
    expect(moved).toMatchObject({ type: 'Bundle', id: 'b1', label: 'B-1' })
    expect(moved!.words.en).toBe('Basket B-1 went on after its check')
    expect(moved!.first?.en).toMatch(/in the office/)
    expect(quietUndoStops({ basket, movedOn: true, gone: true })).toHaveLength(2)
  })
})
