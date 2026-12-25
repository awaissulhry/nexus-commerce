/**
 * "Publish products" sends the ticks the server has. A tick that is taken away must be there before anything goes out:
 * the button waits for the save, a failed save holds it, and a row that closes loses nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTickSaver, OTHER_TICKS, TICK_PAUSE_MS, ticksHeld } from './tickSaver'

type Answer = { selectedIds: string[] }
const PATH = '/selection'
const ROWS = [{ id: 'a', name: 'GALE on Amazon · DE' }, { id: 'b', name: 'STORM on eBay · IT' }]

/** A server that answers when the test says so. */
function shop() {
  const calls: Array<{ ids: string[]; answer(ids?: string[]): Promise<void>; fail(words: string): Promise<void> }> = []
  const post = vi.fn((_path: string, ids: string[]) => new Promise<Answer>((done, fail) => {
    const settle = () => vi.advanceTimersByTimeAsync(0).then(() => {})
    calls.push({ ids, answer: (kept = ids) => { done({ selectedIds: kept }); return settle() }, fail: words => { fail(new Error(words)); return settle() } })
  }))
  const onSaved = vi.fn(async () => {})
  return { calls, post, onSaved, saver: createTickSaver<Answer>({ post, onSaved }) }
}
const held = (s: ReturnType<typeof shop>['saver']) => ticksHeld(s.view(), ROWS)?.words ?? null

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('ticks of the many-product Publish window', () => {
  it('holds the button from the press until the server has the tick, and several clicks save once', async () => {
    const { calls, post, onSaved, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    expect(saver.open()).toBe(true)
    expect(held(saver)).toBe('Saving your ticks…')
    await vi.advanceTimersByTimeAsync(TICK_PAUSE_MS - 1)
    saver.change('a', PATH, [], ['title', 'price'])
    await vi.advanceTimersByTimeAsync(TICK_PAUSE_MS - 1)
    expect(post).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.map(c => c.ids)).toEqual([[]])
    expect(saver.open()).toBe(true)
    await calls[0].answer()
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(saver.open()).toBe(false)
    expect(held(saver)).toBeNull()
  })

  it('a row that closes inside the pause saves at once', async () => {
    const { calls, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.write('a')
    expect(calls.map(c => c.ids)).toEqual([['title']])
    await vi.advanceTimersByTimeAsync(TICK_PAUSE_MS * 2)
    expect(calls).toHaveLength(1)
    await calls[0].answer()
    expect(saver.open()).toBe(false)
  })

  it('a failed save keeps the button closed, names the product, keeps the ticks, and Try again writes them', async () => {
    const { calls, saver } = shop()
    saver.change('b', PATH, ['title'], ['title', 'price'])
    saver.write('b')
    await calls[0].fail('The server did not answer.')
    expect(saver.open()).toBe(true)
    expect(saver.view().get('b')).toMatchObject({ state: 'failed', ids: ['title'] })
    expect(ticksHeld(saver.view(), ROWS)).toEqual({ words: 'Your ticks for STORM on eBay · IT are not saved, so nothing is published. The server did not answer.', again: ['b'] })
    // Read again while it failed: the ticks of the person stay, not the old ones of the server.
    saver.read('b')
    expect(saver.view().get('b')?.ids).toEqual(['title'])
    saver.write('b')
    expect(calls[1].ids).toEqual(['title'])
    await calls[1].answer()
    expect(saver.open()).toBe(false)
  })

  it('after a save without a clear answer also the first ticks are written again', async () => {
    const { calls, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.write('a')
    await calls[0].fail('Too slow')
    saver.change('a', PATH, ['title', 'price'], ['title', 'price'])
    saver.write('a')
    expect(calls[1].ids).toEqual(['title', 'price'])
  })

  it('a change made while a save is on its way is written after it; one save at a time', async () => {
    const { calls, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.write('a')
    saver.change('a', PATH, ['price'], ['title', 'price'])
    saver.write('a')
    expect(calls).toHaveLength(1)
    await calls[0].answer()
    expect(calls.map(c => c.ids)).toEqual([['title'], ['price']])
    expect(saver.open()).toBe(true)
    await calls[1].answer()
    expect(saver.open()).toBe(false)
  })

  it('ticked and taken away again: nothing is sent and nothing waits', async () => {
    const { post, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.change('a', PATH, ['price', 'title'], ['title', 'price'])
    await vi.advanceTimersByTimeAsync(TICK_PAUSE_MS)
    expect(post).not.toHaveBeenCalled()
    expect(saver.open()).toBe(false)
  })

  it('an answer that still holds a tick the person took away is not a save', async () => {
    const { calls, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.write('a')
    await calls[0].answer(['title', 'price'])
    expect(saver.view().get('a')).toMatchObject({ state: 'failed', error: OTHER_TICKS })
    expect(saver.open()).toBe(true)
  })

  it('waits for the new counts too, and a failed read of them does not undo the save', async () => {
    const counts: { fail?: () => void } = {}
    const saver = createTickSaver<Answer>({ post: async (_path, ids) => ({ selectedIds: ids }), onSaved: () => new Promise<void>((_done, fail) => { counts.fail = () => fail(new Error('offline')) }) })
    saver.change('a', PATH, [], ['price'])
    saver.write('a')
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.open()).toBe(true)
    counts.fail?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.open()).toBe(false)
  })

  it('another batch: the old changes and a late answer count for nothing', async () => {
    const { calls, onSaved, saver } = shop()
    saver.change('a', PATH, ['title'], ['title', 'price'])
    saver.write('a')
    saver.change('b', PATH, [], ['price'])
    saver.clear()
    await calls[0].answer()
    await vi.advanceTimersByTimeAsync(TICK_PAUSE_MS)
    expect(calls).toHaveLength(1)
    expect(onSaved).not.toHaveBeenCalled()
    expect(saver.open()).toBe(false)
    expect(saver.view().size).toBe(0)
  })

  it('names three products and counts the rest; only rows of this batch count', () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, name: id.toUpperCase() }))
    const all = new Map(rows.map(r => [r.id, { state: 'failed' as const, error: 'No answer.' }]))
    expect(ticksHeld(all, rows)?.words).toBe('Your ticks for A, B, C and 2 more are not saved, so nothing is published. No answer.')
    expect(ticksHeld(all, [{ id: 'x', name: 'X' }])).toBeNull()
  })
})
