import { describe, expect, it } from 'vitest'
import { standingKey, type ScanFact, type ScanOperation } from '../scans/rules'
import { basketPlace, redoMoveOf, reopenedByRedo, sentBackOf, standingForStart, type MoveFact } from './place'

/**
 * owr-s5-13 (look row W-93, design walk 93; the Owner's yes of 2026-11-30: "After Work again, the step may start again … Moved by
 * mistake stays blocked") — the pure rule the terminal's START reads (and the database holds, …_production_redo_start_guards): a REDO
 * move reopens the reported steps it went back over for a new round. Written, not run (Owner rule: checks at the end).
 */

const op = (id: string, seq: number, kind: ScanOperation['workCentreKind']): ScanOperation => ({ id, seq, code: id.toUpperCase(), name: id, scanRequired: true, workCentreKind: kind })
const OPS: readonly ScanOperation[] = [op('cut', 10, 'CUTTING'), op('sew', 20, 'SEWING'), op('qc', 30, 'INSPECTION'), op('pack', 40, 'PACKING')]
const B = 'bundle-1'
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 30, 9, minute))
const report = (operationId: string, minute: number, bundleId = B): ScanFact => ({
  id: `scan-${bundleId}-${operationId}-${minute}`,
  kind: 'REPORT',
  bundleId,
  workOrderOperationId: operationId,
  correctsId: null,
  goodQuantity: 4,
  scrapQuantity: 0,
  reworkQuantity: 0,
  workerId: null,
  stationId: null,
  deviceId: null,
  clientScanId: `c-${bundleId}-${operationId}-${minute}`,
  deviceTime: null,
  serverTime: at(minute),
})
const standingOf = (...reports: ScanFact[]) => new Map(reports.map((row) => [standingKey(row.bundleId, row.workOrderOperationId), row]))
const move = (id: string, kind: MoveFact['kind'], from: string | null, to: string | null, minute: number, reason: MoveFact['reason'] = null, undoesId: string | null = null): MoveFact => ({ id, kind, fromOperationId: from, toOperationId: to, undoesId, serverTime: at(minute), reason })

// Reported at cut (minute 1) and sew (minute 2); the basket waits at qc.
const twoDone = standingOf(report('cut', 1), report('sew', 2))

describe('redoMoveOf — the REDO move that opens steps', () => {
  it('the newest counting BACK move with the reason REDO', () => {
    const redo = move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')
    expect(redoMoveOf([redo])).toBe(redo)
    // Forward moves after it (the round's second Dones) keep it.
    expect(redoMoveOf([redo, move('m2', 'FORWARD', 'cut', 'sew', 6)])).toBe(redo)
  })

  it('"Moved by mistake" and "Other" open nothing; a later BACK for another reason closes the REDO', () => {
    expect(redoMoveOf([move('m1', 'BACK', 'qc', 'cut', 5, 'MISTAKE')])).toBeNull()
    expect(redoMoveOf([move('m1', 'BACK', 'qc', 'cut', 5, 'OTHER')])).toBeNull()
    expect(redoMoveOf([move('m1', 'BACK', 'qc', 'sew', 5, 'REDO'), move('m2', 'BACK', 'sew', 'cut', 6, 'MISTAKE')])).toBeNull()
  })

  it('the Undo of the REDO move closes it again; a move read without its reason opens nothing', () => {
    expect(redoMoveOf([move('m1', 'BACK', 'qc', 'cut', 5, 'REDO'), move('u1', 'UNDO', 'cut', 'qc', 6, null, 'm1')])).toBeNull()
    const { reason: _reason, ...unread } = move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')
    expect(redoMoveOf([unread])).toBeNull()
    expect(redoMoveOf([])).toBeNull()
  })
})

describe('reopenedByRedo — a report the REDO move reopened', () => {
  const redo = move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')
  it('at the step it went back to and every later one, when the report is not newer than the move', () => {
    expect(reopenedByRedo(OPS, redo, 'cut', report('cut', 1))).toBe(true)
    expect(reopenedByRedo(OPS, redo, 'sew', report('sew', 2))).toBe(true)
    // At the move's own moment: older (basketPlace's rule).
    expect(reopenedByRedo(OPS, redo, 'cut', report('cut', 5))).toBe(true)
  })

  it('a report newer than the move, a step before the one it went back to, or no REDO move: not reopened', () => {
    expect(reopenedByRedo(OPS, redo, 'cut', report('cut', 9))).toBe(false)
    expect(reopenedByRedo(OPS, move('m2', 'BACK', 'qc', 'sew', 5, 'REDO'), 'cut', report('cut', 1))).toBe(false)
    expect(reopenedByRedo(OPS, null, 'cut', report('cut', 1))).toBe(false)
    expect(reopenedByRedo(OPS, redo, 'not-a-step', report('not-a-step', 1))).toBe(false)
  })
})

describe('standingForStart — what the START is judged on', () => {
  it('no move: the same reports (today\'s ALREADY_REPORTED stays)', () => {
    expect([...standingForStart(OPS, twoDone, B, []).keys()]).toEqual([...twoDone.keys()])
  })

  it('after Work again to cut: cut and sew start again; the basket\'s place is cut', () => {
    const moves = [move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')]
    expect(standingForStart(OPS, twoDone, B, moves).size).toBe(0)
    expect(basketPlace(OPS, twoDone, B, moves)).toEqual({ operationId: 'cut', how: 'MOVE' })
  })

  it('the round goes on: after the second Done at cut (a FORWARD move), sew still starts again', () => {
    const moves = [move('m1', 'BACK', 'qc', 'cut', 5, 'REDO'), move('m2', 'FORWARD', 'cut', 'sew', 7)]
    expect(standingForStart(OPS, twoDone, B, moves).has(standingKey(B, 'sew'))).toBe(false)
    expect(basketPlace(OPS, twoDone, B, moves)).toEqual({ operationId: 'sew', how: 'MOVE' })
  })

  it('"Moved by mistake", the REDO move undone, or a report newer than it: the report still stands for the START', () => {
    expect(standingForStart(OPS, twoDone, B, [move('m1', 'BACK', 'qc', 'cut', 5, 'MISTAKE')]).size).toBe(2)
    expect(standingForStart(OPS, twoDone, B, [move('m1', 'BACK', 'qc', 'cut', 5, 'REDO'), move('u1', 'UNDO', 'cut', 'qc', 6, null, 'm1')]).size).toBe(2)
    const newer = standingOf(report('cut', 9), report('sew', 2))
    const left = standingForStart(OPS, newer, B, [move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')])
    expect([...left.keys()]).toEqual([standingKey(B, 'cut')])
  })

  it('another bundle\'s reports are never touched', () => {
    const mixed = standingOf(report('cut', 1), report('cut', 1, 'bundle-2'))
    const left = standingForStart(OPS, mixed, B, [move('m1', 'BACK', 'qc', 'cut', 5, 'REDO')])
    expect([...left.keys()]).toEqual([standingKey('bundle-2', 'cut')])
  })
})

describe('sentBackOf — the basket came back to be worked again', () => {
  const said = (row: MoveFact, note: string | null = null) => ({ ...row, note })
  const back = said(move('m1', 'BACK', 'qc', 'sew', 5, 'REDO'), 'Loose thread')

  it('with what Quality wrote; the leader\'s "Work again" has no words', () => {
    expect(sentBackOf([back], false)).toEqual({ note: 'Loose thread' })
    expect(sentBackOf([said(move('m1', 'BACK', 'qc', 'sew', 5, 'REDO'), '  ')], false)).toEqual({ note: null })
  })

  it('it ends when the basket goes on, is checked again, or the move is undone; "Moved by mistake" is none', () => {
    expect(sentBackOf([back], true)).toBeNull()
    expect(sentBackOf([back, said(move('m2', 'FORWARD', 'sew', 'qc', 6))], false)).toBeNull()
    expect(sentBackOf([back, said(move('m2', 'UNDO', 'sew', 'qc', 6, null, 'm1'))], false)).toBeNull()
    expect(sentBackOf([said(move('m1', 'BACK', 'qc', 'sew', 5, 'MISTAKE'))], false)).toBeNull()
    expect(sentBackOf([], false)).toBeNull()
  })
})
