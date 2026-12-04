import { describe, expect, it } from 'vitest'
import { firstPieceHold, type FirstPieceRow } from '../../quality/inprocess/rules'
import { isOpenFor } from '../scans/rules'
import { declarationOf, mayPassAny, passChecksOf, passedStops, type PassRow, type StandingStop } from './pass'

// owr-s5-c15-fold (BLOCKS.md C12, C13, C19): a hold passed for one basket, a first piece's run let go on — the pure rules.
describe('owr-s5-c15-fold: the passes of a basket', () => {
  const qualityHold: StandingStop = { kind: 'QUALITY_HOLD', recordId: 'h1', words: 'Work order WO-1 is on hold (Quality check).' }
  const productionHold: StandingStop = { kind: 'PRODUCTION_HOLD', recordId: 'p1', words: 'Work order WO-1 is on hold (Material late).' }
  const brand: StandingStop = { kind: 'BRAND', recordId: 'b1', words: 'Work order WO-1 is on hold (The customer asked to pause).' }
  const noRecord: StandingStop = { kind: 'PRODUCTION_HOLD', recordId: null, words: 'Work order WO-1 is on hold.' }
  const pass = (kind: PassRow['kind'], recordId: string, bundleId: string | null, reason = 'Customer agreed by phone.'): PassRow => ({ kind, recordId, bundleId, reason })

  it('a pass covers ONLY its record for ITS basket; another basket and a later hold stay open', () => {
    const passes = [pass('QUALITY_HOLD', 'h1', 'B1')]
    expect(passedStops([qualityHold], passes, 'B1')).toEqual({ open: [], covering: passes })
    expect(passedStops([qualityHold], passes, 'B2').open).toEqual([qualityHold])
    const later: StandingStop = { kind: 'QUALITY_HOLD', recordId: 'h2', words: 'A later hold.' }
    expect(passedStops([qualityHold, later], passes, 'B1').open).toEqual([later])
  })

  it('a customer pause (BRAND) and an ON_HOLD with no record are never covered, whatever pass stands', () => {
    expect(passedStops([brand, noRecord], [pass('PRODUCTION_HOLD', 'b1', 'B1')], 'B1').open).toEqual([brand, noRecord])
  })

  it('a first-piece pass names no basket: it covers the run for every basket', () => {
    const run: StandingStop = { kind: 'FIRST_PIECE', recordId: 'fp1', words: 'Waiting for first-piece approval.' }
    expect(passedStops([run], [pass('FIRST_PIECE', 'fp1', null)], 'B7').open).toEqual([])
  })

  it('the act: one check per code, overridable only for a reader with that right; CUSTOMER_PAUSE never', () => {
    const may = (kind: string) => kind === 'QUALITY_HOLD'
    expect(passChecksOf([qualityHold, productionHold, brand], may)).toEqual([
      { code: 'QUALITY_HOLD', words: qualityHold.words, overridable: true },
      { code: 'WORK_ORDER_ON_HOLD', words: productionHold.words, overridable: false },
      { code: 'CUSTOMER_PAUSE', words: brand.words, overridable: false },
    ])
    expect(passChecksOf([productionHold, noRecord], () => true)).toEqual([{ code: 'WORK_ORDER_ON_HOLD', words: `${productionHold.words} ${noRecord.words}`, overridable: false }])
    expect(mayPassAny([brand, noRecord], () => true)).toBe(false)
    expect(mayPassAny([qualityHold], () => false)).toBe(false)
    expect(mayPassAny([qualityHold], () => true)).toBe(true)
  })

  it('an act of work declares the covering passes: the codes, the reasons once each', () => {
    expect(declarationOf([])).toBeNull()
    expect(declarationOf([pass('QUALITY_HOLD', 'h1', 'B1', 'Checked by Q.'), pass('PRODUCTION_HOLD', 'p1', 'B1', 'Checked by Q.'), pass('FIRST_PIECE', 'f1', null, 'Run on.')])).toEqual({
      codes: ['FIRST_PIECE_PENDING', 'QUALITY_HOLD', 'WORK_ORDER_ON_HOLD'],
      reason: 'Checked by Q. · Run on.',
    })
    expect(declarationOf([pass('QUALITY_HOLD', 'h1', 'B1', 'x'.repeat(400)), pass('QUALITY_HOLD', 'h2', 'B1', 'y'.repeat(400))])?.reason.length).toBe(500)
  })

  it('a work order ON_HOLD takes the basket\'s work only when its holds are passed (C13)', () => {
    expect(isOpenFor('ON_HOLD', false)).toBe(false)
    expect(isOpenFor('ON_HOLD', true)).toBe(true)
    expect(isOpenFor('COMPLETED', true)).toBe(false)
    expect(isOpenFor('IN_PROGRESS', false)).toBe(true)
  })

  it('the first-piece hold (C19): every first piece holding the run passed → it goes on; one asked after the pass holds it again', () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 4, 8, minutes))
    const row = (id: string, extra: Partial<FirstPieceRow> = {}): FirstPieceRow => ({ id, status: 'OPEN', outcome: null, bundleId: 'b1', workOrderOperationId: 'op30', createdAt: at(0), ...extra })
    const rejected = row('fp1', { status: 'DECIDED', outcome: 'REJECTED' })
    expect(firstPieceHold([rejected], { bundleId: 'b2', workOrderOperationId: 'op30' })).toMatchObject({ held: true, passed: false, holdingIds: ['fp1'] })
    expect(firstPieceHold([rejected], { bundleId: 'b2', workOrderOperationId: 'op30' }, new Set(['fp1']))).toMatchObject({ held: false, passed: true })
    expect(firstPieceHold([rejected, row('fp2', { createdAt: at(5) })], { bundleId: 'b2', workOrderOperationId: 'op30' }, new Set(['fp1']))).toMatchObject({ held: true, passed: false })
  })
})
