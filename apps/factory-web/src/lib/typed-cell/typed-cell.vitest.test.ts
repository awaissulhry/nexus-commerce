import { describe, expect, it, vi } from 'vitest'
import { begunCells, inTurns, OWN_SAVE_MS, TURN_MS } from './model'

describe('what a cell said when a person began to type in it', () => {
  const at = (start = 0) => {
    let now = start
    return { cells: begunCells(() => now), wait: (ms: number) => void (now += ms) }
  }
  it('says that somebody else wrote the cell while it was typed in', () => {
    const { cells } = at()
    cells.began('row|price', '100')
    expect(cells.ended('row|price', '90')).toEqual({ changed: true, seen: ['100'] })
  })
  it('stops nobody when the cell says what it said: another cell of the row may have changed', () => {
    const { cells } = at()
    cells.began('row|price', '100')
    cells.began('row|words', 'Jacket')
    expect(cells.ended('row|price', '100').changed).toBe(false)
    expect(cells.ended('row|words', 'Trousers').changed).toBe(true)
  })
  it('asks once for each typing: opened again, the cell is begun from what it says then', () => {
    const { cells } = at()
    cells.began('c', 'a')
    expect(cells.ended('c', 'b').changed).toBe(true)
    cells.began('c', 'b')
    expect(cells.ended('c', 'b').changed).toBe(false)
  })
  it('a cell that no editor opened (a paste, a fill, Delete) is never changed meanwhile', () => {
    expect(at().cells.ended('c', 'b')).toEqual({ changed: false, seen: ['b'] })
  })
  it('a cell opened and closed again without a word is forgotten: what is written in it later begins anew', () => {
    const { cells } = at()
    cells.began('c', 'a')
    cells.closed('c')
    expect(cells.ended('c', 'b')).toEqual({ changed: false, seen: ['b'] })
  })
  it('what a person was just told is no news at their next Enter, also when the row on the screen comes later', () => {
    const { cells } = at()
    cells.began('c', 'a')
    cells.knows('c', 'theirs')
    expect(cells.ended('c', 'theirs').changed).toBe(false)
  })
  it('one’s own save that arrives while one types there again is no news', () => {
    const { cells } = at()
    cells.began('c', 'a')
    cells.ended('c', 'a')
    cells.knows('c', 'b') // on its way, on a slow line
    cells.began('c', 'a')
    expect(cells.ended('c', 'b').changed).toBe(false)
    // … but what somebody else wrote is.
    cells.began('c', 'a')
    expect(cells.ended('c', 'x').changed).toBe(true)
  })
  it('an own save that arrived, or is long ago, excuses nothing any more', () => {
    const { cells, wait } = at()
    cells.knows('c', 'b')
    cells.began('c', 'b') // it arrived
    cells.ended('c', 'b')
    cells.began('c', 'other')
    expect(cells.ended('c', 'b').changed).toBe(true)
    cells.knows('d', 'b')
    cells.began('d', 'other')
    wait(OWN_SAVE_MS)
    expect(cells.ended('d', 'b').changed).toBe(true)
  })
})

describe('the saves of one record go one after the other', () => {
  const later = () => {
    let done!: (value: string) => void
    let fail!: (error: Error) => void
    const promise = new Promise<string>((yes, no) => ((done = yes), (fail = no)))
    return { promise, done, fail }
  }
  const tick = () => new Promise((next) => setTimeout(next, 0))
  it('each starts when the one before it is answered, and knows that it waited; another record waits for nobody', async () => {
    const turns = inTurns()
    const first = later()
    const started: string[] = []
    const one = turns('a', (waited) => (started.push(`a1 ${waited}`), first.promise))
    const two = turns('a', async (waited) => (started.push(`a2 ${waited}`), 'two'))
    void turns('b', async (waited) => (started.push(`b1 ${waited}`), 'b'))
    await tick()
    expect(started).toEqual(['a1 false', 'b1 false'])
    first.done('one')
    expect([await one, await two]).toEqual(['one', 'two'])
    expect(started).toEqual(['a1 false', 'b1 false', 'a2 true'])
    await tick()
    await turns('a', async (waited) => (started.push(`a3 ${waited}`), 'three'))
    expect(started.at(-1)).toBe('a3 false')
  })
  it('one that fails tells its own caller, and the next goes on', async () => {
    const turns = inTurns()
    const first = later()
    const one = turns('a', () => first.promise)
    const two = turns('a', async () => 'two')
    first.fail(new Error('no connection'))
    await expect(one).rejects.toThrow('no connection')
    expect(await two).toBe('two')
  })
  it('one that is never answered holds the next back for a while only', async () => {
    vi.useFakeTimers()
    try {
      const turns = inTurns()
      void turns('a', () => new Promise<string>(() => undefined))
      const next = turns('a', async (waited) => `went ${waited}`)
      await vi.advanceTimersByTimeAsync(TURN_MS)
      expect(await next).toBe('went true')
    } finally {
      vi.useRealTimers()
    }
  })
})
