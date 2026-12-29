import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { endOnUncaught } from './uncaught'

const world = (close: () => Promise<unknown>) => {
  const from = new EventEmitter()
  const log = { error: vi.fn() }
  const exit = vi.fn()
  endOnUncaught({ log, close, exit, from, graceMs: 30 })
  return { from, log, exit }
}

describe('an error that nothing caught', () => {
  it('is written, what runs is closed, and the process ends once', async () => {
    const close = vi.fn(async () => undefined)
    const { from, log, exit } = world(close)
    const error = new Error('Seed: thrown in a callback')
    from.emit('uncaughtException', error)
    from.emit('uncaughtException', 'a word')
    await vi.waitFor(() => expect(exit).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(log.error.mock.calls.map(([fields]) => (fields as { err: Error }).err.message)).toEqual([error.message, 'a word'])
    expect(close).toHaveBeenCalledTimes(1)
    expect(exit.mock.calls).toEqual([[1]])
  })

  it('ends all the same when the closing fails, or never comes to its end', async () => {
    const failing = world(() => Promise.reject(new Error('Seed: the database is away')))
    const hanging = world(() => new Promise(() => undefined))
    for (const { from, exit } of [failing, hanging]) {
      from.emit('uncaughtException', new Error('Seed'))
      await vi.waitFor(() => expect(exit.mock.calls).toEqual([[1]]))
    }
  })
})
