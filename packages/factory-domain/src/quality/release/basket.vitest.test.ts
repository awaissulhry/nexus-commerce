import { describe, expect, it } from 'vitest'
import { bundleFlow } from '../../production/bundles/split'
import { standingScans, type ScanFact, type ScanOperation } from '../../production/scans/rules'
import { clearedBy, garmentsAtCheck, isPaperWait, nothingToCheckRefusal, quietUndoRefusal, quietUndoStops, releaseWaits } from './basket'
import type { ReleaseCheck } from './rules'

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
