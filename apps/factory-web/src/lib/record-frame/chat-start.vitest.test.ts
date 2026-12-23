import { describe, expect, it } from 'vitest'
import { onFloorStart, startOnFloor, takeFloorStart } from './chat-start'

const ORDER = { type: 'SalesOrder', id: 'so-1' }

describe('a chat opened beside a worker\'s question starts "For the floor"', () => {
  it('is taken once, by the box of that record only, and is gone after a moment', () => {
    expect(takeFloorStart(ORDER)).toBeNull()
    startOnFloor(ORDER, null, 1_000)
    expect(takeFloorStart({ type: 'SalesOrder', id: 'so-2' }, 1_100)).toBeNull()
    expect(takeFloorStart(ORDER, 1_200)).toEqual({ ask: null })
    expect(takeFloorStart(ORDER, 1_300)).toBeNull()
    startOnFloor(ORDER, null, 1_000)
    expect(takeFloorStart(ORDER, 60_000)).toBeNull()
  })

  it('reaches a box that stands on screen already, until it leaves', () => {
    let floor = 0
    const stop = onFloorStart(ORDER, () => {
      if (takeFloorStart(ORDER)) floor += 1
    })
    startOnFloor(ORDER)
    startOnFloor({ type: 'SalesOrder', id: 'so-2' })
    expect(floor).toBe(1)
    stop()
    startOnFloor(ORDER)
    expect(floor).toBe(1)
    expect(takeFloorStart(ORDER)).toEqual({ ask: null })
  })

  it('carries the question it answers', () => {
    const ask = { callId: 'call-1', basket: 'B-0405', what: 'Logo missing' }
    startOnFloor(ORDER, ask)
    expect(takeFloorStart(ORDER)).toEqual({ ask })
  })
})
