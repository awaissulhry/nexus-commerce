import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { savedLater } from './savedLater'

describe('a number that saves itself while it is typed', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('goes out once, whole, when the typing rests', () => {
    const save = vi.fn(), box = savedLater(save, 900)
    box.tell(3); vi.advanceTimersByTime(300); box.tell(30); vi.advanceTimersByTime(899)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(save.mock.calls).toEqual([[30]])
  })
  it('goes out at once when the box is left, and then not a second time', () => {
    const save = vi.fn(), box = savedLater(save, 900)
    box.tell(45); box.now(); box.now(); vi.advanceTimersByTime(5000)
    expect(save.mock.calls).toEqual([[45]])
  })
  it('leaving the box without a new number saves nothing', () => { const save = vi.fn(); savedLater(save).now(); expect(save).not.toHaveBeenCalled() })
})
