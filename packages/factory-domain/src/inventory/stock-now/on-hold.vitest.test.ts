import { describe, expect, it } from 'vitest'
import { Dec } from '../../tax/decimal'
import { whoBrought, type PlaceMove } from './on-hold'

const move = (id: string, change: number, returnLineId: string | null = null, reversalOfId: string | null = null): PlaceMove => ({ id, at: new Date(`2026-12-${id.padStart(2, '0')}T09:00:00.000Z`), change: new Dec(change), returnLineId, reversalOfId })
/** Written as it happened; read the newest first. */
const now = (onHand: number, ...moves: PlaceMove[]) => whoBrought([...moves].reverse(), new Dec(onHand))

describe('which return a garment on a hold place may be of', () => {
  it('nothing left, and returns brought all: it is they', () => {
    expect(now(1, move('1', 1, 'first'))).toEqual({ since: new Date('2026-12-01T09:00:00.000Z'), returnLineIds: ['first'], sure: true })
    expect(now(3, move('1', 1, 'first'), move('2', 2, 'second'))).toMatchObject({ returnLineIds: ['first', 'second'], sure: true })
  })

  it('two brought the same garment and one left: both are named, whichever left', () => {
    expect(now(1, move('1', 1, 'first'), move('2', 1, 'second'), move('3', -1))).toMatchObject({ returnLineIds: ['first', 'second'], sure: false })
  })

  it('what lay there before the place was empty is over', () => {
    expect(now(1, move('1', 1, 'first'), move('2', -1), move('3', 1, 'second'))).toEqual({ since: new Date('2026-12-03T09:00:00.000Z'), returnLineIds: ['second'], sure: true })
  })

  it('a move that was taken back counts for nothing', () => {
    expect(now(1, move('1', 1, 'first'), move('2', -1), move('3', 1, null, '2'))).toMatchObject({ since: new Date('2026-12-01T09:00:00.000Z'), returnLineIds: ['first'], sure: true })
    expect(now(1, move('1', 1, 'first'), move('2', 1, 'second'), move('3', -1, null, '1'))).toMatchObject({ returnLineIds: ['second'], sure: true })
  })

  it('a hand put one there too, or the moves do not reach far enough: not sure', () => {
    expect(now(2, move('1', 1), move('2', 1, 'first'))).toMatchObject({ returnLineIds: ['first'], sure: false })
    expect(now(2, move('2', 1, 'first'))).toMatchObject({ returnLineIds: ['first'], sure: false })
    expect(now(1, move('1', 1))).toMatchObject({ returnLineIds: [], sure: false })
    expect(now(1)).toEqual({ since: null, returnLineIds: [], sure: false })
  })
})
