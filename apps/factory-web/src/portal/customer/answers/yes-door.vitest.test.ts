import { describe, expect, it, vi } from 'vitest'
import type { Ask } from './model'
import { yesDoor, type YesDoor } from './yes-door'

const DESIGN = { id: 'ask-1', kind: 'ARTWORK' } as unknown as Ask
const OTHER = { id: 'ask-2', kind: 'SAMPLE' } as unknown as Ask

function page(over: Partial<YesDoor> = {}) {
  const open = vi.fn<YesDoor['open']>()
  const read = vi.fn<YesDoor['read']>(async () => [OTHER, DESIGN])
  const older = vi.fn<() => void>()
  const door: YesDoor = { known: [], read, mayRead: true, open, ...over }
  return { door, open, read, older }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the press for one question opens the one window of every yes', () => {
  it('at once where the page knows the question, and reads nothing', () => {
    const { door, open, read, older } = page({ known: [OTHER, DESIGN] })
    yesDoor(door, 'ask-1', older)!()
    expect(open).toHaveBeenCalledExactlyOnceWith([DESIGN])
    expect(read).not.toHaveBeenCalled()
    expect(older).not.toHaveBeenCalled()
  })

  it('also for a press that comes before the list of what waits: it is read first, and the older window without a way back stays shut', async () => {
    const { door, open, read, older } = page()
    yesDoor(door, 'ask-1', older)!()
    expect(open).not.toHaveBeenCalled()
    await settled()
    expect(read).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledExactlyOnceWith([DESIGN])
    expect(older).not.toHaveBeenCalled()
  })

  it('the older window is for a question this person may not answer, and for a list that cannot be read', async () => {
    for (const read of [async () => [OTHER], async () => null, async () => Promise.reject(new Error('made up'))]) {
      const { door, open, older } = page({ read })
      yesDoor(door, 'ask-1', older)!()
      await settled()
      expect(older).toHaveBeenCalledOnce()
      expect(open).not.toHaveBeenCalled()
    }
  })

  it('who may not read what waits gets the older window at once; no question or no window is no press', () => {
    const { door, read, older } = page({ mayRead: false })
    expect(yesDoor(door, 'ask-1', older)).toBe(older)
    expect(yesDoor(door, null, older)).toBe(older)
    expect(yesDoor(door, 'ask-1', null)).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })
})
