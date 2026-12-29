import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepsPage } from './unfinished'

describe('work that must not be cut in the middle', () => {
  const held = new Set<unknown>()
  beforeEach(() => vi.stubGlobal('window', { addEventListener: (_: string, on: unknown) => held.add(on), removeEventListener: (_: string, on: unknown) => held.delete(on) }))
  afterEach(() => vi.unstubAllGlobals())
  const leaving = () => {
    const event = { preventDefault: vi.fn(), returnValue: undefined as unknown }
    for (const on of held) (on as (event: unknown) => void)(event)
    return event.preventDefault.mock.calls.length > 0
  }

  it('the browser asks while it runs, until the last of several is over, and no longer: also when it fails', async () => {
    expect(leaving()).toBe(false)
    let endFirst = (): void => undefined
    let failSecond = (_: Error): void => undefined
    const first = keepsPage(() => new Promise<string>((done) => (endFirst = () => done('first'))))
    const second = keepsPage(() => new Promise<string>((_, no) => (failSecond = no)))
    expect(leaving()).toBe(true)
    endFirst()
    expect(await first).toBe('first')
    expect(leaving()).toBe(true)
    failSecond(new Error('no'))
    await expect(second).rejects.toThrow('no')
    expect(leaving()).toBe(false)
  })
})
