import { describe, expect, it } from 'vitest'
import { bestFor, changeIn, changeOut, leftWords, movesOf, sureWord, whenWords, type FamilySize, type FamilyView, type LooseGroup } from './model'

const z = (id: string, size: string): FamilySize => ({ id, sku: `T-${id}`, size, ownPage: null, places: [], here: 0, amazon: 0 })
const loose = (id: string, fits: string | null, sizes: FamilySize[]): LooseGroup => ({ id, name: `Loose ${id}`, sku: id, colour: 'Red', photo: null, brand: null, sizes, guessed: true, fits: fits ? { id: fits, sku: fits } : null, single: false })

describe('Families: what a person collects', () => {
  it('the family that everything ticked fits jumps up; two different ones: none does', () => {
    const list = [loose('a', 'F1', [z('1', 'S')]), loose('b', 'F2', [z('2', 'M')]), loose('c', null, [z('3', 'L')])]
    expect([bestFor(list, new Set()), bestFor(list, new Set(['1'])), bestFor(list, new Set(['3'])), bestFor(list, new Set(['1', '2']))]).toEqual([undefined, 'F1', null, undefined])
  })
  it('🔴 sends where the person saw each product, and never the word "one size" as a size', () => {
    const family: FamilyView = { id: 'F1', name: 'Family', sku: 'F1', photo: null, brand: null, type: null, status: 'ACTIVE', sizeCount: 1, colours: [{ key: 'red', name: 'Red', photo: null, sizes: [z('9', 'S')] }] }
    const changes = [changeIn(loose('a', null, []), z('1', 'one size'), 'new:a'), changeOut(family, family.colours[0], z('9', 'S'))]
    expect(movesOf(changes, { a: { sku: 'T-NEW', name: 'New' } })).toEqual({
      moves: [{ productId: '1', kind: 'IN', to: 'new:a', colour: 'Red', size: '', seenParentId: null }, { productId: '9', kind: 'OUT', seenParentId: 'F1' }],
      makes: [{ key: 'a', sku: 'T-NEW', name: 'New' }],
    })
  })
  it('says how sure, how long and when in words', () => {
    const now = Date.parse('2026-12-24T11:00:00Z')
    expect([sureWord(90), sureWord(89), sureWord(60)]).toEqual(['Very sure', 'Sure', 'Look first'])
    expect([leftWords(new Date(now + 47.5 * 3_600_000).toISOString(), now), leftWords(new Date(now + 90_000).toISOString(), now)]).toEqual(['47 h left', '1 min left'])
    expect([whenWords('2026-12-24T07:40:00Z', now), whenWords('2026-12-23T15:12:00Z', now), whenWords('2026-12-21T10:20:00Z', now), whenWords('2026-12-21T10:20:00Z', now, false)]).toEqual(['Today 08:40', 'Yesterday 16:12', 'Mon 21 Dec 11:20', 'Mon 21 Dec'])
  })
})
