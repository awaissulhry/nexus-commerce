import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evenAnswer } from './service'

/** The time of a refused sign-in tells nothing of what was looked up: every answer lands on the same step. */
describe('evenAnswer', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }))
  afterEach(() => void vi.useRealTimers())

  const answeredAfter = async (workMs: number): Promise<number> => {
    vi.setSystemTime(0)
    vi.setSystemTime(workMs)
    const done = evenAnswer(0, 400).then(() => Date.now())
    await vi.runAllTimersAsync()
    return done
  }

  it('answers after two steps for every quick work, and after the next whole step for a slow one', async () => {
    expect(await answeredAfter(3)).toBe(800)
    expect(await answeredAfter(160)).toBe(800)
    expect(await answeredAfter(790)).toBe(800)
    expect(await answeredAfter(810)).toBe(1200)
  })
  it('does not wait in tests that ask for no wait', async () => {
    await expect(evenAnswer(0, 0)).resolves.toBeUndefined()
  })
})
