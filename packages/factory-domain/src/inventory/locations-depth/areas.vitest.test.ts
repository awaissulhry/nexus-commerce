import { describe, expect, it } from 'vitest'
import { areaOf, type TreePlace } from './areas'

const places = new Map<string, TreePlace>(
  (
    [
      ['house', 'WAREHOUSE', null],
      ['shelf', 'BIN', 'house'],
      ['hold', 'QUARANTINE', 'house'],
      ['holdShelf', 'BIN', 'hold'],
      ['holdBox', 'BIN', 'holdShelf'],
      ['good', 'FINISHED_GOODS', null],
      ['goodShelf', 'BIN', 'good'],
      ['cage', 'QUARANTINE', 'good'],
      ['cageShelf', 'BIN', 'cage'],
      ['goodInHold', 'FINISHED_GOODS', 'hold'],
      ['round', 'BIN', 'about'],
      ['about', 'BIN', 'round'],
      ['lost', 'BIN', 'nowhere'],
    ] as const
  ).map(([id, kind, parentId]) => [id, { id, kind, parentId }]),
)

describe('what a place is by where it stands', () => {
  it('inside a hold place is on hold, however deep, also when the hold place stands in the finished goods', () => {
    for (const id of ['hold', 'holdShelf', 'holdBox', 'cage', 'cageShelf', 'goodInHold']) expect(areaOf(id, places), id).toEqual({ hold: true, finished: false })
  })
  it('inside the finished goods is one of theirs', () => {
    for (const id of ['good', 'goodShelf']) expect(areaOf(id, places), id).toEqual({ hold: false, finished: true })
  })
  it('anywhere else is neither; a circle and a place that is gone end', () => {
    for (const id of ['house', 'shelf', 'round', 'lost', 'unknown']) expect(areaOf(id, places), id).toEqual({ hold: false, finished: false })
  })
})
