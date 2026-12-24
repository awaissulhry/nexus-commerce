import { describe, expect, it, vi } from 'vitest'
import type { Ask } from './model'
import { yesDoor, type YesDoor } from './yes-door'

const DESIGN = { id: 'ask-1', kind: 'ARTWORK' } as unknown as Ask
const OTHER = { id: 'ask-2', kind: 'SAMPLE' } as unknown as Ask

function page(over: Partial<YesDoor> = {}) {
  const open = vi.fn<YesDoor['open']>()
  const read = vi.fn<YesDoor['read']>(async () => [OTHER, DESIGN])
  const older = vi.fn<() => void>()
  const failed = vi.fn<() => void>()
  const door: YesDoor = { known: [], read, mayRead: true, open, reading: { current: false }, ...over }
  return { door, open, read, older, failed }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the press for one question opens the one window of every yes', () => {
  it('at once where the page knows the question, and reads nothing', () => {
    const { door, open, read, older, failed } = page({ known: [OTHER, DESIGN] })
    yesDoor(door, 'ask-1', older, failed)!()
    expect(open).toHaveBeenCalledExactlyOnceWith([DESIGN])
    expect(read).not.toHaveBeenCalled()
    expect(older).not.toHaveBeenCalled()
  })

  it('also for a press that comes before the list of what waits: it is read first, and the older window without a way back stays shut', async () => {
    const { door, open, read, older, failed } = page()
    yesDoor(door, 'ask-1', older, failed)!()
    expect(open).not.toHaveBeenCalled()
    await settled()
    expect(read).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledExactlyOnceWith([DESIGN])
    expect(older).not.toHaveBeenCalled()
  })

  it('two quick presses are one press: the window opens once, and what is typed in it stays; later a press counts again', async () => {
    const { door, open, read, older, failed } = page()
    const press = yesDoor(door, 'ask-1', older, failed)!
    press()
    press()
    await settled()
    expect(read).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledOnce()
    press()
    await settled()
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('the older window is only for a question this person may not answer', async () => {
    const { door, open, older, failed } = page({ read: async () => [OTHER] })
    yesDoor(door, 'ask-1', older, failed)!()
    await settled()
    expect(older).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })

  it('a list that cannot be read is said, and no other window takes the yes; the next press tries again', async () => {
    for (const read of [async () => null, async () => Promise.reject(new Error('made up'))]) {
      const { door, open, older, failed } = page({ read })
      const press = yesDoor(door, 'ask-1', older, failed)!
      press()
      await settled()
      press()
      await settled()
      expect(failed).toHaveBeenCalledTimes(2)
      expect(older).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
    }
  })

  it('who may not read what waits gets the older window at once; no question or no window is no press', () => {
    const { door, read, older, failed } = page({ mayRead: false })
    expect(yesDoor(door, 'ask-1', older, failed)).toBe(older)
    expect(yesDoor(door, null, older, failed)).toBe(older)
    expect(yesDoor(door, 'ask-1', null, failed)).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })
})
