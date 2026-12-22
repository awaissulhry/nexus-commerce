import { describe, expect, it } from 'vitest'
import { printBackStops } from './take-back'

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
