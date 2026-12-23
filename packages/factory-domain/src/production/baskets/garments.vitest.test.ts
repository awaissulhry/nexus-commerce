import { describe, expect, it } from 'vitest'
import type { ScanFact, ScanOperation } from '../scans/rules'
import { cameBackCounts, garmentsAt, newCountNote } from './garments'

/** Made-up basket of twelve: cut, stitched, printed, checked, packed. */
const op = (id: string, seq: number, workCentreKind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: id, name: id, scanRequired: true, workCentreKind })
const route = [op('cut', 10, 'CUTTING'), op('sew', 20, 'SEWING'), op('patch', 30, 'SEWING'), op('qc', 40, 'INSPECTION'), op('pack', 50, 'PACKING')]
const basket = { id: 'b1', code: 'B-1' }
type Count = readonly [step: string, good: number, scrap: number, rework: number, at: number, kind?: 'REPORT' | 'CORRECTION']
const flow = (counts: readonly Count[], quantity = 12) => ({
  quantity,
  standing: new Map(
    counts.map(([step, goodQuantity, scrapQuantity, reworkQuantity, at, kind = 'REPORT']): [string, ScanFact] => [
      `b1|${step}`,
      { id: step, kind, bundleId: 'b1', workOrderOperationId: step, correctsId: null, goodQuantity, scrapQuantity, reworkQuantity, workerId: null, stationId: null, deviceId: null, clientScanId: step, deviceTime: null, serverTime: new Date(at) },
    ]),
  ),
})
const at = (step: string | null, counts: readonly Count[]) => garmentsAt(basket, route, step, flow(counts))

describe('how many garments are at a step', () => {
  it('twelve cut, one bad at Stitching: eleven from there to the end', () => {
    const counts: Count[] = [['cut', 12, 0, 0, 1]]
    expect([at('cut', []), at('sew', counts)]).toEqual([12, 12])
    counts.push(['sew', 11, 1, 0, 2])
    expect(at('patch', counts)).toBe(11)
    counts.push(['patch', 11, 0, 0, 3], ['qc', 11, 0, 0, 4], ['pack', 11, 0, 0, 5])
    expect(at(null, counts)).toBe(11)
  })

  it('back at Stitching: what was found bad there and later did not come back with it', () => {
    const counts: Count[] = [['cut', 12, 0, 0, 1], ['sew', 11, 1, 0, 2], ['patch', 10, 1, 0, 3]]
    expect(at('qc', counts)).toBe(10)
    expect(at('sew', counts)).toBe(10)
  })

  it('a loss corrected in after a later step was reported comes off there too', () => {
    // Twelve; Stitching 11 + 1; Print 10 + 1; back at Stitching one more is bad: Stitching is corrected to 9 good.
    const counts: Count[] = [['cut', 12, 0, 0, 1], ['sew', 9, 2, 0, 9, 'CORRECTION'], ['patch', 10, 1, 0, 3]]
    expect([at('patch', counts), at('qc', counts)]).toEqual([8, 8])
    // A later step reported after the correction counted what was really there.
    expect(at('qc', [['cut', 12, 0, 0, 1], ['sew', 9, 2, 0, 9, 'CORRECTION'], ['patch', 9, 0, 0, 12]])).toBe(9)
    // The later step had nothing bad and took no more than what is left.
    expect(at('qc', [['cut', 12, 0, 0, 1], ['sew', 10, 2, 0, 9, 'CORRECTION'], ['patch', 10, 0, 0, 3]])).toBe(10)
  })

  it('moved by hand past a step nobody reported: the basket\'s garments; a step it does not have: the same', () => {
    expect(at('qc', [['cut', 12, 0, 0, 1]])).toBe(12)
    expect(at('elsewhere', [['cut', 9, 3, 0, 1]])).toBe(12)
  })
})

describe('what is found bad in a basket that came back', () => {
  const lines = (list: readonly [('SCRAP' | 'REWORK'), string, number][]) => list.map(([kind, reason, quantity]) => ({ kind, reason, quantity }))
  const found = (step: string, counts: readonly Count[], bad: ReturnType<typeof lines>, before: ReturnType<typeof lines> = []) => {
    const now = flow(counts)
    return cameBackCounts({ basket, route, stepId: step, flow: now, standing: now.standing.get(`b1|${step}`)!, standingLines: before, found: bad })
  }
  /** The leader said yes: the count of the step is corrected, later than every report that stands. */
  const yes = (step: string, counts: readonly Count[], asked: ReturnType<typeof found>): Count[] => counts.map((count) => (count[0] === step ? [step, asked.good, asked.scrap, asked.rework, 100 + counts.length, 'CORRECTION'] : count))

  it('is taken off the good of the count that stands, beside what was bad before', () => {
    expect(found('sew', [['cut', 12, 0, 0, 1], ['sew', 11, 1, 0, 2]], lines([['SCRAP', 'TORN', 1], ['REWORK', 'SEAM', 2]]), lines([['SCRAP', 'TORN', 1]]))).toEqual({
      good: 8,
      scrap: 2,
      rework: 2,
      lines: lines([['SCRAP', 'TORN', 2], ['REWORK', 'SEAM', 2]]),
      left: 8,
    })
  })

  it('a later step found another one bad before: this step’s own count stays true, and every page says what is left, once', () => {
    // Twelve printed; Stitching eleven and one bad; back at Print one more is bad: twelve less one are Print's eleven, ten are in the basket.
    const counts: Count[] = [['cut', 12, 0, 0, 1], ['sew', 12, 0, 0, 2], ['patch', 11, 1, 0, 3]]
    const asked = found('sew', counts, lines([['SCRAP', 'TORN', 1]]))
    expect([asked.good, asked.scrap, asked.left]).toEqual([11, 1, 10])
    const after = yes('sew', counts, asked)
    expect([at('sew', after), at('patch', after), at('qc', after), at(null, after)]).toEqual([10, 10, 10, 10])
    // The torn one of Stitching is mended: it is a garment again.
    expect(at('qc', after.map((count) => (count[0] === 'patch' ? ['patch', 12, 0, 0, 3] : count)))).toBe(11)
  })

  it('two later steps found one each: both come off; a second round takes only its own', () => {
    const counts: Count[] = [['cut', 12, 0, 0, 1], ['sew', 12, 0, 0, 2], ['patch', 11, 1, 0, 3], ['qc', 10, 1, 0, 4]]
    const asked = found('sew', counts, lines([['SCRAP', 'TORN', 1]]))
    expect([asked.good, asked.left]).toEqual([11, 9])
    const after = yes('sew', counts, asked)
    expect([at('sew', after), at('qc', after), at(null, after)]).toEqual([9, 9, 9])
    const again = found('sew', after, lines([['SCRAP', 'TORN', 1]]), asked.lines)
    expect([again.good, again.scrap, again.left]).toEqual([10, 2, 8])
    expect(at(null, yes('sew', after, again))).toBe(8)
  })

  it('a later step passed on less and said no reason: the count goes down until what is left is right; never below none', () => {
    const counts: Count[] = [['cut', 12, 0, 0, 1], ['sew', 12, 0, 0, 2], ['patch', 11, 0, 0, 3]]
    const asked = found('sew', counts, lines([['SCRAP', 'TORN', 1]]))
    expect([asked.good, asked.left]).toEqual([10, 10])
    expect(at('qc', yes('sew', counts, asked))).toBe(10)
    expect(found('sew', [['cut', 1, 0, 0, 1], ['sew', 1, 0, 0, 2]], lines([['SCRAP', 'TORN', 2]]))).toMatchObject({ good: 0, left: 0 })
  })
})

describe('the call to a new count', () => {
  it('says the numbers with signs, each reason in English and in the words of who counted, once where they are the same', () => {
    const labels: Record<string, string[]> = { TORN: ['Tear or hole', 'Strappo'], SEAM: ['Seam', 'Seam'] }
    expect(newCountNote({ good: 7 }, [{ kind: 'SCRAP', reason: 'TORN', quantity: 2 }, { kind: 'REWORK', reason: 'SEAM', quantity: 1 }], (line) => labels[line.reason]!)).toBe('✓ 7 · ✗ 2 Tear or hole / Strappo · ↻ 1 Seam')
  })
})
