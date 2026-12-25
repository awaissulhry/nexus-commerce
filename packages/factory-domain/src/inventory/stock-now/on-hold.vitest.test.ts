import { describe, expect, it } from 'vitest'
import { Dec } from '../../tax/decimal'
import { onlyGoodsIn, whoBrought, type PlaceMove } from './on-hold'

const move = (id: string, change: number, returnLineId: string | null = null, reversalOfId: string | null = null): PlaceMove => ({ id, at: new Date(`2026-12-${id.padStart(2, '0')}T09:00:00.000Z`), change: new Dec(change), returnLineId, reversalOfId })
/** Written as it happened; read the newest first. */
const now = (onHand: number, ...moves: PlaceMove[]) => whoBrought([...moves].reverse(), new Dec(onHand))

describe('which return a garment on a hold place may be of', () => {
  it('nothing left, and returns brought all: it is they', () => {
    expect(now(1, move('1', 1, 'first'))).toEqual({ since: new Date('2026-12-01T09:00:00.000Z'), returnLineIds: ['first'], sure: true, more: false })
    expect(now(3, move('1', 1, 'first'), move('2', 2, 'second'))).toMatchObject({ returnLineIds: ['first', 'second'], sure: true })
  })

  it('two brought the same garment and one left: both are named, whichever left', () => {
    expect(now(1, move('1', 1, 'first'), move('2', 1, 'second'), move('3', -1))).toMatchObject({ returnLineIds: ['first', 'second'], sure: false })
  })

  it('Quality said which one left: only the other one is named, and it is sure', () => {
    const [first, second] = [move('1', 1, 'first'), move('2', 1, 'second')]
    expect(now(1, first, second, { ...move('3', -1), ofMoveId: '1' })).toEqual({ since: new Date('2026-12-02T09:00:00.000Z'), returnLineIds: ['second'], sure: true, more: false })
    expect(now(1, first, second, { ...move('3', -1), ofMoveId: '2' })).toEqual({ since: new Date('2026-12-01T09:00:00.000Z'), returnLineIds: ['first'], sure: true, more: false })
    // Two of three pieces of one parcel; and one that was moved on from another hold place is known by what brought it there.
    expect(now(2, move('1', 3, 'parcel'), first, { ...move('3', -2), ofMoveId: '1' })).toMatchObject({ sure: true })
    expect(now(1, { ...move('4', 1, 'first'), ofMoveId: '1' }, move('5', 1, 'second'), { ...move('6', -1), ofMoveId: '1' })).toMatchObject({ returnLineIds: ['second'], sure: true })
    // Another one left without a word, or the named one is not among the moves: as before.
    expect(now(1, first, second, move('3', 1, 'third'), { ...move('4', -1), ofMoveId: '1' }, move('5', -1))).toMatchObject({ returnLineIds: ['second', 'third'], sure: false })
    expect(now(1, first, second, { ...move('3', -1), ofMoveId: '9' })).toMatchObject({ returnLineIds: ['first', 'second'], sure: false })
  })

  it('what lay there before the place was empty is over', () => {
    expect(now(1, move('1', 1, 'first'), move('2', -1), move('3', 1, 'second'))).toEqual({ since: new Date('2026-12-03T09:00:00.000Z'), returnLineIds: ['second'], sure: true, more: false })
  })

  it('a move that was taken back counts for nothing', () => {
    expect(now(1, move('1', 1, 'first'), move('2', -1), move('3', 1, null, '2'))).toMatchObject({ since: new Date('2026-12-01T09:00:00.000Z'), returnLineIds: ['first'], sure: true })
    expect(now(1, move('1', 1, 'first'), move('2', 1, 'second'), move('3', -1, null, '1'))).toMatchObject({ returnLineIds: ['second'], sure: true })
  })

  it('a hand put one there too, or the moves do not reach far enough: not sure', () => {
    expect(now(2, move('1', 1), move('2', 1, 'first'))).toMatchObject({ returnLineIds: ['first'], sure: false })
    expect(now(2, move('2', 1, 'first'))).toMatchObject({ returnLineIds: ['first'], sure: false, more: true })
    expect(now(1, move('1', 1))).toMatchObject({ returnLineIds: [], sure: false })
    expect(now(1)).toEqual({ since: null, returnLineIds: [], sure: false, more: true })
  })
})

describe('only goods from goods-in lie there', () => {
  const line = (change: number, goodsIn = false) => ({ change: new Dec(change), goodsIn })
  const now = (onHand: number, ...moves: ReturnType<typeof line>[]) => onlyGoodsIn([...moves].reverse(), new Dec(onHand))
  it('received, some of it put away since', () => {
    expect(now(3, line(3, true))).toBe(true)
    expect(now(2, line(3, true), line(-1))).toBe(true)
  })
  it('one that came another way among them: no', () => {
    expect(now(4, line(3, true), line(1))).toBe(false)
    // Whichever left: nobody knows which one it was.
    expect(now(3, line(3, true), line(1), line(-1))).toBe(false)
  })
  it('what lay there before the place was empty is over', () => expect(now(3, line(1), line(-1), line(3, true))).toBe(true))
  it('nothing there, or not all of it known: no', () => {
    expect(now(0, line(1, true), line(-1))).toBe(false)
    expect(now(5, line(3, true))).toBe(false)
  })
})
