import { describe, expect, it } from 'vitest'
import { printBackStops, standingPrints, type PrintRow } from './take-back'

const nothing = { begunBaskets: [], begunWorkOrders: [], shared: [] } as const

describe('what stops taking the start of the work back', () => {
  it('nothing begun: it goes', () => {
    expect(printBackStops(nothing)).toEqual([])
    expect(printBackStops({ ...nothing, stuck: [] })).toEqual([])
  })
  it('a work order nobody can cancel is named with the way out, before the press', () => {
    const stops = printBackStops({ ...nothing, stuck: [{ id: 'w-1', number: 'SEED-WO-1', onHold: true }, { id: 'w-2', number: 'SEED-WO-2', onHold: false }] })
    expect(stops.map((stop) => [stop.type, stop.label, stop.words.en, stop.first?.en])).toEqual([
      ['WorkOrder', 'SEED-WO-1', 'SEED-WO-1 is on hold', 'let it go on first'],
      ['WorkOrder', 'SEED-WO-2', 'SEED-WO-2 is finished', 'its work is done: it stays'],
    ])
  })
})

describe('which prints stand', () => {
  const row = (id: string, kind: string, lineIds: readonly string[] = [], takesBackId: string | null = null): PrintRow => ({ id, kind, lineIds, takesBackId })
  const stand = (...rows: PrintRow[]) => standingPrints(rows).map((one) => one.id)
  it('one print: it stands until it is taken back, and what was printed again falls with it; printed anew, the new one stands', () => {
    expect(stand(row('p1', 'FIRST'), row('a1', 'AGAIN', ['l1']))).toEqual(['p1', 'a1'])
    expect(stand(row('p1', 'FIRST'), row('a1', 'AGAIN', ['l1']), row('b1', 'TAKEN_BACK', [], 'p1'))).toEqual([])
    expect(stand(row('p1', 'FIRST'), row('a1', 'AGAIN', ['l1']), row('b1', 'TAKEN_BACK', [], 'p1'), row('p2', 'FIRST'), row('a2', 'AGAIN'))).toEqual(['p2', 'a2'])
  })
  it('two parts: the last one taken back, the first one stands with its own pages; then the first one goes too', () => {
    const parts = [row('black', 'FIRST', ['l1']), row('a1', 'AGAIN', ['l1']), row('white', 'FIRST', ['l2']), row('a2', 'AGAIN', ['l2']), row('a3', 'AGAIN', ['l1', 'l2'])]
    expect(stand(...parts, row('b1', 'TAKEN_BACK', [], 'white'))).toEqual(['black', 'a1', 'a3'])
    expect(stand(...parts, row('b1', 'TAKEN_BACK', [], 'black'))).toEqual(['white', 'a2', 'a3'])
    expect(stand(...parts, row('b1', 'TAKEN_BACK', [], 'white'), row('b2', 'TAKEN_BACK', [], 'black'))).toEqual([])
  })
})
