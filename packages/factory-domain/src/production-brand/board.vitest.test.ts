import { describe, expect, it } from 'vitest'
import { brandBoardOf, laneOrderOf, mostAtOnce, type BoardBasket, type BoardOrder, placeForCustomer } from './board'
import { BRAND_STAGES } from './stages'

/** N20: the customer's board, pure (made-up ids). */
const order = (id: string, more: Partial<BoardOrder> = {}): BoardOrder => ({ id, stage: 'SEWING', pieces: 12, shipped: 0, ...more })
const ROUTE = ['pattern', 'cutting', 'stitching', 'quality']
const basket = (orderId: string, at: string | 'READY' | null, pieces: number, route: readonly string[] = ROUTE): BoardBasket => ({ orderId, departmentId: at === 'READY' ? null : at, ready: at === 'READY', route, pieces })
const shape = (board: ReturnType<typeof brandBoardOf>) => board.lanes.map((lane) => [lane.departmentId ?? lane.key, lane.cards.map((card) => [card.orderId, card.pieces])])

describe('brandBoardOf from + Progress on', () => {
  it('one card per order and department with pieces there now, Ready to ship last; an empty department is no lane', () => {
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order('a'), order('b', { pieces: 4 })], baskets: [basket('a', 'stitching', 5), basket('a', 'quality', 4), basket('a', 'READY', 3), basket('b', 'stitching', 4)] })
    expect(shape(board)).toEqual([
      ['stitching', [['a', 5], ['b', 4]]],
      ['quality', [['a', 4]]],
      ['READY', [['a', 3]]],
    ])
    expect(board.lanes.map((lane) => lane.key)).toEqual(['d1', 'd2', 'READY'])
    expect(board.unplaced).toEqual([])
  })

  it('reads the baskets of the orders given only: another order makes no lane and no card', () => {
    const board = brandBoardOf({ level: 'QUALITY', orders: [order('a')], baskets: [basket('a', 'cutting', 12), basket('theirs', 'molding', 40, ['molding'])] })
    expect(shape(board)).toEqual([['cutting', [['a', 12]]]])
  })

  it('never says more pieces than the order has (sleeves and bodies of the same garments)', () => {
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order('a')], baskets: [basket('a', 'cutting', 12), basket('a', 'cutting', 12)] })
    expect(shape(board)).toEqual([['cutting', [['a', 12]]]])
  })

  it('pieces that left are not in Ready to ship; an order made without baskets stands there once it is ready', () => {
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order('a', { shipped: 8 }), order('gone', { shipped: 12 }), order('plain', { stage: 'READY', shipped: 2 })], baskets: [basket('a', 'READY', 12), basket('gone', 'READY', 12)] })
    expect(shape(board)).toEqual([['READY', [['a', 4], ['plain', 10]]]])
    expect(board.unplaced).toEqual(['gone'])
  })

  it('an order with no basket, or with its work outside any department, is in no lane', () => {
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order('new', { stage: 'PREPARING' }), order('outside')], baskets: [basket('outside', null, 12)] })
    expect(board).toEqual({ lanes: [], unplaced: ['new', 'outside'] })
  })

  it('a lane and a card hold these keys only', () => {
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order('a')], baskets: [basket('a', 'cutting', 12)] })
    expect(Object.keys(board.lanes[0]!).sort()).toEqual(['cards', 'departmentId', 'key', 'stage'])
    expect(Object.keys(board.lanes[0]!.cards[0]!).sort()).toEqual(['orderId', 'pieces'])
  })
})

describe('brandBoardOf at Status', () => {
  it('the five stages, always all of them, no department and no count', () => {
    const board = brandBoardOf({ level: 'STATUS', orders: [order('a'), order('b', { stage: 'READY' }), order('c', { stage: null })], baskets: [basket('a', 'cutting', 12)] })
    expect(board.lanes.map((lane) => lane.key)).toEqual([...BRAND_STAGES])
    expect(board.lanes.every((lane) => lane.departmentId === null)).toBe(true)
    expect(board.lanes.flatMap((lane) => lane.cards)).toEqual([{ orderId: 'a', pieces: null }, { orderId: 'b', pieces: null }])
    expect(board.unplaced).toEqual(['c'])
  })
})

describe('laneOrderOf', () => {
  it('keeps each route’s order; a new department goes in front of the next one already there', () => {
    expect(laneOrderOf([ROUTE, ['design', 'pattern', 'print', 'stitching', 'packing']])).toEqual(['design', 'pattern', 'cutting', 'print', 'stitching', 'quality', 'packing'])
    expect(laneOrderOf([])).toEqual([])
  })

  it('the fixed departments always have a lane, empty ones too, and Ready to ship with them; another department only with a card', () => {
    const always = ['pattern', 'cutting', 'patch', 'stitching', 'quality', 'packing']
    const order = { id: 'a', stage: 'SEWING' as const, pieces: 5, shipped: 0 }
    const basket = (departmentId: string, pieces: number) => ({ orderId: 'a', departmentId, ready: false, route: ['design', 'pattern', 'cutting', 'stitching', 'moulding', 'packing'], pieces })
    const empty = brandBoardOf({ level: 'PROGRESS', orders: [], baskets: [], always })
    expect(shape(empty)).toEqual([...always.map((id) => [id, []]), ['READY', []]])
    const board = brandBoardOf({ level: 'PROGRESS', orders: [order], baskets: [basket('design', 2), basket('stitching', 3)], always })
    // 'design' stands where the route puts it; 'moulding' has no piece, so it is never named
    expect(shape(board)).toEqual([['design', [['a', 2]]], ['pattern', []], ['cutting', []], ['patch', []], ['stitching', [['a', 3]]], ['quality', []], ['packing', []], ['READY', []]])
    // at Status nothing changes: no department at all
    expect(brandBoardOf({ level: 'STATUS', orders: [order], baskets: [], always }).lanes.map((lane) => lane.key)).toEqual([...BRAND_STAGES])
  })
})

describe('ready to send, for the customer', () => {
  const done = { ready: true, waitsRelease: false, qualityDone: true, departmentId: null, route: ['stitching', 'quality', 'packing'], farthest: null } as const
  it('released by quality; else it stands in the last department of its way', () => {
    expect(placeForCustomer(done)).toEqual({ ready: true, departmentId: null })
    expect(placeForCustomer({ ...done, qualityDone: null })).toEqual({ ready: true, departmentId: null })
    for (const over of [{ waitsRelease: true }, { qualityDone: false }]) expect(placeForCustomer({ ...done, ...over }), JSON.stringify(over)).toEqual({ ready: false, departmentId: 'packing' })
    expect(placeForCustomer({ ...done, ready: false, departmentId: 'quality' })).toEqual({ ready: false, departmentId: 'quality' })
  })
  it('never walks back: one that goes back to be mended stays at the farthest place it reached, also Ready to send', () => {
    const mended = { ...done, ready: false, departmentId: 'stitching', qualityDone: false }
    expect(placeForCustomer({ ...mended, farthest: { ready: false, departmentId: 'quality', released: false } })).toEqual({ ready: false, departmentId: 'quality' })
    expect(placeForCustomer({ ...mended, farthest: { ready: true, departmentId: null, released: true } })).toEqual({ ready: true, departmentId: null })
    // It was past its last step and quality never let it go: Ready was never said, and is not said now.
    expect(placeForCustomer({ ...mended, farthest: { ready: true, departmentId: null, released: false } })).toEqual({ ready: false, departmentId: 'packing' })
    // The second time round it waits for its release: Ready stays.
    expect(placeForCustomer({ ...done, waitsRelease: true, farthest: { ready: true, departmentId: null, released: true } })).toEqual({ ready: true, departmentId: null })
  })
  it('the most that was let go at one time: a release taken back takes nothing off, given again it is not counted twice', () => {
    const change = (at: number, quantity: number) => ({ at, quantity })
    expect(mostAtOnce([change(1, 5), change(2, -5), change(3, 5)])).toBe(5)
    expect(mostAtOnce([change(1, 3), change(2, 4), change(3, -2)])).toBe(7)
    expect(mostAtOnce([])).toBe(0)
  })
})
