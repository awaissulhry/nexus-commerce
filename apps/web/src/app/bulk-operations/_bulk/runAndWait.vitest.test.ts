import { describe, expect, it, vi } from 'vitest'
import { CellSaveTracker } from '@/design-system/grid/editors/roundTrip'
import { answerKey } from './catalogueBulkSource'
import { runAndWait } from './runAndWait'

const changes = [
  { rowId: 'a', colId: 'basePrice', before: 10, after: 11 },
  { rowId: 'b', colId: 'basePrice', before: 20, after: 21 },
]

describe('runAndWait — one operation, then each cell\'s own answer', () => {
  it('writes once and answers when every cell has a new mark: saved, refused with its reason', async () => {
    const tracker = new CellSaveTracker()
    tracker.set('b', 'basePrice', 'refused', 'an old refusal', 0) // older than the Apply: never this change's answer
    const apply = vi.fn((_changes: unknown) => {
      tracker.set('a', 'basePrice', 'saving'); tracker.set('b', 'basePrice', 'saving')
      setTimeout(() => { tracker.set('a', 'basePrice', 'saved'); tracker.set('b', 'basePrice', 'refused', 'Changed elsewhere. Refresh to see the stored value.') }, 5)
    })
    const sends = { queued: 1, held: 0, refused: 0, listings: 1, markets: 1 }
    const report = await runAndWait(changes, apply, tracker, () => sends)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0]![0]).toEqual(changes)
    expect(report.cells.get(answerKey('a', 'basePrice'))).toEqual({ state: 'saved' })
    expect(report.cells.get(answerKey('b', 'basePrice'))).toEqual({ state: 'refused', reason: 'Changed elsewhere. Refresh to see the stored value.' })
    expect(report.sends).toBe(sends)
  })

  it('a cell with no answer by the time limit is unknown', async () => {
    const tracker = new CellSaveTracker()
    const report = await runAndWait(changes, () => { tracker.set('a', 'basePrice', 'saved') }, tracker, () => null, { timeoutMs: 20 })
    expect(report.cells.get(answerKey('a', 'basePrice'))).toEqual({ state: 'saved' })
    expect(report.cells.get(answerKey('b', 'basePrice'))).toEqual({ state: 'unknown' })
  })

  it('nothing to write answers at once and writes nothing', async () => {
    const apply = vi.fn()
    const report = await runAndWait([], apply, new CellSaveTracker(), () => null)
    expect(apply).not.toHaveBeenCalled()
    expect(report.cells.size).toBe(0)
  })
})
