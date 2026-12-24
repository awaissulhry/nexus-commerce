import { describe, expect, it, vi } from 'vitest'

import { PLACE_WORDS, changePlaceWhenSaved, placeHeldReason, placeIsFree, type PlaceGuard, type RegisteredPlaceGuard } from './placeChange'
import type { StudioSaveState } from './types'

const idle: StudioSaveState = { kind: 'idle' }
const entry = (guard: PlaceGuard, holdsRecord = true): RegisteredPlaceGuard => ({ guard, holdsRecord })
const change = (over: Partial<Parameters<typeof changePlaceWhenSaved>[0]> = {}) => {
  const said: string[] = []
  const go = vi.fn()
  return { said, go, run: () => changePlaceWhenSaved({ isFree: () => true, settle: async () => undefined, reason: () => PLACE_WORDS.refused, isLatest: () => true, go, say: message => { said.push(message) }, patienceMs: 5, ...over }) }
}

describe('changing the place while an edit is not stored', () => {
  it('sends the edits first, then opens the place by itself', async () => {
    let stored = false
    const c = change({ isFree: () => stored, settle: async () => { stored = true } })
    await c.run()
    expect(c.go).toHaveBeenCalledOnce()
    expect(c.said).toEqual([])
  })

  it('a refused edit keeps the page, and the page says why — a click is never dead', async () => {
    const c = change({ isFree: () => false })
    await c.run()
    expect(c.go).not.toHaveBeenCalled()
    expect(c.said).toEqual([PLACE_WORDS.refused])
  })

  it('a slow save says that the page waits', async () => {
    const c = change({ settle: () => new Promise(resolve => setTimeout(resolve, 25)) })
    await c.run()
    expect(c.said).toEqual([PLACE_WORDS.waiting])
    expect(c.go).toHaveBeenCalledOnce()
  })

  it('a later choice wins: the earlier one neither opens nor speaks', async () => {
    const c = change({ isLatest: () => false, isFree: () => false })
    await c.run()
    expect(c.go).not.toHaveBeenCalled()
    expect(c.said).toEqual([])
  })

  it('a failed settle is not a free place', async () => {
    const c = change({ isFree: () => false, settle: async () => { throw new Error('offline') } })
    await c.run()
    expect(c.said).toEqual([PLACE_WORDS.refused])
  })
})

describe('the guards', () => {
  it('words hold the place and are its reason', () => {
    const guards = [entry(() => true), entry(() => PLACE_WORDS.open)]
    expect(placeIsFree(guards)).toBe(false)
    expect(placeHeldReason(guards, idle)).toBe(PLACE_WORDS.open)
  })

  it('a guard without words falls back to the save state', () => {
    const guards = [entry(() => false)]
    expect(placeHeldReason(guards, { kind: 'error', failed: 2, pending: 0, message: 'x' })).toBe(PLACE_WORDS.refused)
    expect(placeHeldReason(guards, { kind: 'saving', pending: 1 })).toBe(PLACE_WORDS.saving)
    expect(placeHeldReason(guards, idle)).toBe(PLACE_WORDS.editor)
  })

  it('a refused cell on the sheet never holds the record panel open', () => {
    const guards = [entry(() => PLACE_WORDS.refused, false), entry(() => true)]
    expect(placeIsFree(guards)).toBe(false)
    expect(placeIsFree(guards, true)).toBe(true)
    expect(placeIsFree([...guards, entry(() => false)], true)).toBe(false)
  })
})
