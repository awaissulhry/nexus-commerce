import { describe, expect, it } from 'vitest'
import { moves, photoOrder, reorder } from './order'

/** s4 (N30): the order of a record's photos (StoredFile.seq, 0 = main). */
describe('the order of a record’s photos', () => {
  const at = (minute: number) => `2026-12-17T10:${String(minute).padStart(2, '0')}:00.000Z`
  const photos = [
    { id: 'e', seq: null, createdAt: at(5) },
    { id: 'c', seq: 1, createdAt: at(9) },
    { id: 'd', seq: null, createdAt: at(2) },
    { id: 'a', seq: 0, createdAt: at(8) },
    { id: 'b', seq: null, createdAt: new Date(at(2)) },
  ]

  it('shows the placed first by their place, then the unplaced oldest first, then by id', () => {
    expect(photoOrder(photos).map((photo) => photo.id)).toEqual(['a', 'c', 'b', 'd', 'e'])
    // A new array: the rows as read stay as they were.
    expect(photos.map((photo) => photo.id)).toEqual(['e', 'c', 'd', 'a', 'b'])
    expect(photoOrder([])).toEqual([])
  })

  it('puts the named photos first, in their order, and keeps the rest after in their present order', () => {
    const current = ['a', 'c', 'b', 'd', 'e']
    expect(reorder(current, ['d', 'a'])).toEqual(['d', 'a', 'c', 'b', 'e'])
    // Make main: one id moves to the front, the others keep their order.
    expect(reorder(current, ['b'])).toEqual(['b', 'a', 'c', 'd', 'e'])
    // An id named twice keeps its first place; an id not of the record is left out (the API refuses it before).
    expect(reorder(current, ['e', 'x', 'e', 'c'])).toEqual(['e', 'c', 'a', 'b', 'd'])
    expect(reorder(current, current)).toEqual(current)
  })

  it('moves only the photos whose place changes, and places the unplaced', () => {
    const ordered = reorder(photoOrder(photos).map((photo) => photo.id), ['c'])
    expect(ordered).toEqual(['c', 'a', 'b', 'd', 'e'])
    expect(moves(photos, ordered)).toEqual([
      { id: 'c', seq: 0 },
      { id: 'a', seq: 1 },
      { id: 'b', seq: 2 },
      { id: 'd', seq: 3 },
      { id: 'e', seq: 4 },
    ])
    const placed = ordered.map((id, seq) => ({ id, seq }))
    expect(moves(placed, ordered)).toEqual([])
    expect(moves(placed, ['c', 'b', 'a', 'd', 'e'])).toEqual([
      { id: 'b', seq: 1 },
      { id: 'a', seq: 2 },
    ])
  })
})
