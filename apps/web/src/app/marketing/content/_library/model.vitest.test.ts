import { describe, expect, it } from 'vitest'
import { addressOf, askOf, backWords, EVERYTHING, filtersOf, folderTree, markOf, tickTo, type Folder } from './model'

describe('the address of the library', () => {
  it('keeps what a person looks at, and only that', () => {
    expect(addressOf(EVERYTHING)).toBe('')
    const f = { ...EVERYTHING, folder: 'f1', problem: 'alt' as const, text: ' jacket ', since: 'week' as const }
    expect(filtersOf(new URLSearchParams(addressOf(f)))).toEqual({ ...f, text: 'jacket' })
    expect(filtersOf(new URLSearchParams('kind=nonsense&problem=x&productId=p1'))).toEqual({ ...EVERYTHING, product: 'p1' })
  })
  it('asks for whole hours, so the same list is asked the same way', () => { const now = Date.parse('2026-12-24T09:41:07Z'); expect(askOf({ ...EVERYTHING, since: 'day' }, now).since).toBe('2026-12-23T09:00:00.000Z') })
})
it('folders stand under their folder; one whose folder is gone stands at the top', () => {
  const f = (id: string, parentId: string | null): Folder => ({ id, name: id, parentId, count: 0 })
  expect(folderTree([f('b', 'a'), f('a', null), f('c', 'b'), f('lost', 'gone')]).map(x => `${x.id}${x.depth}`)).toEqual(['a0', 'b1', 'c2', 'lost0'])
})
it('ticks one, or with Shift everything between', () => { const ids = ['a', 'b', 'c', 'd']; expect(tickTo(ids, [], 'b', null, false)).toEqual(['b']); expect(tickTo(ids, ['b'], 'd', 'b', true)).toEqual(['b', 'c', 'd']); expect(tickTo(ids, ['b'], 'b', null, false)).toEqual([]) })
it('a tile says the one thing to repair', () => { expect(markOf({ problems: ['small', 'twin'], width: 480, height: 300 })).toBe('480 px, too small'); expect(markOf({ problems: ['unused'], width: 1, height: 1 })).toBeNull() })
it('🔴 out of the bin: it says "its place" only when it is true, and what did not come back', () => {
  expect(backWords({ restored: 1, placesLeft: 0, words: null })).toBe('1 file back in its place.')
  expect(backWords({ restored: 2, placesLeft: 1, words: '1 photo set was changed after the delete.' })).toBe('2 files back in the library. 1 photo set was changed after the delete.')
})
