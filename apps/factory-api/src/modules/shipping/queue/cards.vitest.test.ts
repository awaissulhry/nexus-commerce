import { describe, expect, it } from 'vitest'
import { carrierCards, dayTiles, type DueRow } from './cards'

/** N33: Ship today's cards and tiles count the rows they are given, and nothing else. */

const cutOff = (at: string): DueRow['cutOff'] => ({ time: '17:30', at, source: 'CARRIER', minutesLeft: 75, passed: false }) as DueRow['cutOff']
const row = (over: Partial<DueRow> = {}): DueRow => ({ carrierKey: 'gls', transportBy: 'CARRIER', carrierCode: 'gls', carrierName: 'GLS', cutOff: cutOff('2026-12-17T16:30:00.000Z'), status: 'PACKED', parcels: 2, labelled: 2, garments: 6, risk: 'DUE_TODAY', willMiss: false, held: false, ...over })
const van = { carrierKey: 'SENDER', transportBy: 'SENDER', carrierCode: null, carrierName: null, cutOff: null } as const

describe('carrierCards', () => {
  it('one card per carrier with its own rows, the next cut-off first, none set last', () => {
    const cards = carrierCards([row({ ...van }), row(), row({ status: 'DRAFT', parcels: 0, labelled: 0, garments: 4, held: true, willMiss: true, risk: 'HELD' })])
    expect(cards.map((card) => [card.key, card.shipments, card.packed, card.toPack, card.labelled, card.held, card.willMiss, card.parcels, card.garments])).toEqual([
      ['gls', 2, 1, 1, 1, 1, 1, 2, 10],
      ['SENDER', 1, 1, 0, 1, 0, 0, 2, 6],
    ])
    expect(carrierCards([])).toEqual([])
  })

  it('a carrier at two sites (both picked in the bar) shows the earlier cut-off', () => {
    expect(carrierCards([row({ cutOff: null }), row({ cutOff: cutOff('2026-12-17T17:00:00.000Z') }), row()])[0]!.cutOff?.at).toBe('2026-12-17T16:30:00.000Z')
  })
})

describe('dayTiles', () => {
  it('adds up to its cards', () => {
    const due = [row({ ...van }), row(), row({ status: 'DRAFT', risk: 'LATE', willMiss: true })]
    expect(dayTiles(due, 5)).toEqual({ dueToday: 3, toPack: 1, packed: 2, held: 0, atRisk: 1, willMiss: 1, late: 1, notDue: 2 })
    expect(carrierCards(due).reduce((sum, card) => sum + card.shipments, 0)).toBe(3)
  })
})
