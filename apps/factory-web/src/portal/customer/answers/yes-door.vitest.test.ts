import { describe, expect, it, vi } from 'vitest'
import type { Ask } from './model'
import { READ_WAITS_MS, yesDoor, type YesDoor } from './yes-door'

const DESIGN = { id: 'ask-1', kind: 'ARTWORK' } as unknown as Ask
const OTHER = { id: 'ask-2', kind: 'SAMPLE' } as unknown as Ask

function page(over: Partial<YesDoor> = {}) {
  const open = vi.fn<YesDoor['open']>()
  const read = vi.fn<YesDoor['read']>(async () => [OTHER, DESIGN])
  const older = vi.fn<() => void>()
  const failed = vi.fn<() => void>()
  const door: YesDoor = { known: [], read, mayRead: true, open, reading: { current: null }, ...over }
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

  it('the list comes while a press is still reading, and the next press opens the window: the first one\'s late answer never starts it anew', async () => {
    for (const late of [[DESIGN], [OTHER], null]) {
      let come: (asks: readonly Ask[] | null) => void = () => undefined
      const { door, open, older, failed } = page({ read: () => new Promise((resolve) => (come = resolve)) })
      yesDoor(door, 'ask-1', older, failed)!()
      yesDoor({ ...door, known: [DESIGN] }, 'ask-1', older, failed)!() // the page drew the list; the person presses again, and writes
      come(late)
      await settled()
      expect(open).toHaveBeenCalledExactlyOnceWith([DESIGN])
      expect(older).not.toHaveBeenCalled()
      expect(failed).not.toHaveBeenCalled()
      yesDoor(door, 'ask-1', older, failed)!() // and later a press counts again
      come([DESIGN])
      await settled()
      expect(open).toHaveBeenCalledTimes(2)
    }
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

  it('what was said about a press that did not work goes when the next one does, also where the page knows the question by then', async () => {
    const answers: (readonly Ask[] | null)[] = [null, [DESIGN]]
    const worked = vi.fn<() => void>()
    const { door, open, older, failed } = page({ read: async () => answers.shift() ?? null, worked })
    const press = yesDoor(door, 'ask-1', older, failed)!
    press()
    await settled()
    expect([failed.mock.calls.length, worked.mock.calls.length]).toEqual([1, 0])
    press()
    await settled()
    expect([failed.mock.calls.length, worked.mock.calls.length, open.mock.calls.length]).toEqual([1, 1, 1])
    yesDoor({ ...door, known: [DESIGN] }, 'ask-1', older, failed)!()
    expect(worked).toHaveBeenCalledTimes(2)
  })

  it('a list that does not come in ten seconds cannot be read: it is said, the next press counts, and the late answer opens nothing', async () => {
    vi.useFakeTimers()
    try {
      let come: (asks: readonly Ask[]) => void = () => undefined
      const { door, open, older, failed } = page({ read: () => new Promise((resolve) => (come = resolve)) })
      yesDoor(door, 'ask-1', older, failed)!()
      await vi.advanceTimersByTimeAsync(READ_WAITS_MS - 1)
      expect(failed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(failed).toHaveBeenCalledOnce()
      expect(door.reading.current).toBeNull()
      come([DESIGN])
      await vi.advanceTimersByTimeAsync(0)
      expect(open).not.toHaveBeenCalled()
      expect(older).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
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
