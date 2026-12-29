import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readBlocks, writeBlocks } from './blocksMemory'

const specs = [{ id: 'sums', label: 'The numbers', locked: true }, { id: 'days', label: 'Day by day' }, { id: 'left', label: 'What is left' }, { id: 'kinds', label: 'By kind of ad', defaultHidden: true }] as never
const kept = new Map<string, string>()
beforeEach(() => { kept.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }) })
afterEach(() => vi.unstubAllGlobals())

it('🔴 a block that was taken away stays away after a new load', () => {
  writeBlocks('b', { order: ['sums', 'days'], widths: {} }, specs)
  expect(readBlocks('b', specs).order).toEqual(['sums', 'days'])
})
it('a block that Nexus got since then is there, and what stands hidden at first can be taken in', () => {
  writeBlocks('b', { order: ['sums', 'days', 'kinds'], widths: {} }, specs)
  expect(readBlocks('b', [...(specs as object[]), { id: 'new', label: 'A new one' }] as never).order).toEqual(['sums', 'days', 'kinds', 'new'])
})
it('what was kept before this, or cannot be read, works as it did; a locked block is never away', () => {
  kept.set('b', JSON.stringify({ order: ['days', 'sums'], widths: {} })); expect(readBlocks('b', specs).order).toEqual(['days', 'sums', 'left'])
  kept.set('b', '{'); expect(readBlocks('b', specs).order).toEqual(['sums', 'days', 'left'])
  kept.set('b', JSON.stringify({ order: ['days'], widths: {}, hidden: ['sums', 'left'] })); expect(readBlocks('b', specs).order).toEqual(['sums', 'days'])
})
