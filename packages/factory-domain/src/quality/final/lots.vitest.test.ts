import { describe, expect, it } from 'vitest'
import { afterPass, basketsOfLot, lookedAt, lotBasketsOf } from './lots'

/** Made-up baskets that wait at the quality step. */
const waiting = [{ bundleId: 'a', garments: 10 }, { bundleId: 'b', garments: 12 }, { bundleId: 'c', garments: 5 }]
const ids = (choice: ReturnType<typeof basketsOfLot>) => (choice.ok ? choice.baskets.map((basket) => (basket as { bundleId: string }).bundleId) : choice.why)

describe('which baskets an inspection of a lot looks at, when it is opened', () => {
  it('the ones the inspector names; never one that is not there, never more garments than the lot', () => {
    expect(ids(basketsOfLot({ lotSize: 12, past: 0, waiting, named: ['b'] }))).toEqual(['b'])
    expect(ids(basketsOfLot({ lotSize: 17, past: 0, waiting, named: ['c', 'b'] }))).toEqual(['b', 'c'])
    expect(ids(basketsOfLot({ lotSize: 12, past: 0, waiting, named: ['b', 'gone'] }))).toBe('NOT_HERE')
    expect(ids(basketsOfLot({ lotSize: 12, past: 0, waiting, named: ['a', 'b'] }))).toBe('MORE_THAN_LOT')
    // A lot larger than its baskets (and what had gone on before) would release garments that nobody looked at.
    expect([0, 3].map((past) => ids(basketsOfLot({ lotSize: 13, past, waiting, named: ['a'] })))).toEqual(['LESS_THAN_LOT', ['a']])
  })

  it('nobody named any: all that waits, when the lot is as many with what went on unchecked; a smaller lot names none', () => {
    expect(ids(basketsOfLot({ lotSize: 27, past: 0, waiting }))).toEqual(['a', 'b', 'c'])
    expect(ids(basketsOfLot({ lotSize: 26, past: 0, waiting }))).toEqual([])
    expect(ids(basketsOfLot({ lotSize: 27, past: 1, waiting }))).toEqual([])
    expect(ids(basketsOfLot({ lotSize: 3, past: 3, waiting: [] }))).toEqual([])
  })
})

describe('did the inspection look at this basket as it stands now?', () => {
  const lot = [{ bundleId: 'b', garments: 12, at: '2026-12-10T09:00:00.000Z' }]
  const at = (bundleId: string, garments: number, since: string | null = null) => lookedAt(lot, { bundleId, garments, since: since === null ? null : new Date(since) })

  it('it names it, with as many garments or more; a basket it does not name was seen by nobody, whatever its size', () => {
    expect([at('b', 12), at('b', 11), at('a', 12), at('c', 1)]).toEqual([true, true, false, false])
    expect(at('b', 13)).toBe(false)
  })

  it('sent back to be mended since: what was changed in it nobody saw', () => {
    expect(at('b', 12, '2026-12-10T10:00:00.000Z')).toBe(false)
    expect(at('b', 12, '2026-12-09T10:00:00.000Z')).toBe(true)
  })

  it('an inspection of before the baskets were kept names none, and a broken row is none', () => {
    expect([lotBasketsOf(null), lotBasketsOf({}), lotBasketsOf([{ bundleId: 'b' }, null, 7])]).toEqual([[], [], []])
    expect(lotBasketsOf(lot)).toEqual(lot)
  })
})

describe('what became of the baskets a passed inspection looked at', () => {
  const two = [{ bundleId: 'a', garments: 4 }, { bundleId: 'b', garments: 4 }]
  const of = (released: number, takenBack = 0) => [...afterPass(two, { released, takenBack }).values()]

  it('released from the first on; one that is released in part still waits', () => {
    expect([of(0), of(4), of(6), of(8)]).toEqual([['RELEASE', 'RELEASE'], ['RELEASED', 'RELEASE'], ['RELEASED', 'RELEASE'], ['RELEASED', 'RELEASED']])
  })

  it('a release that was taken back: somebody looks at as many again, and no other basket waits for that', () => {
    expect([of(4, 4), of(8, 4), of(8, 8), of(8, 1)]).toEqual([['AGAIN', 'RELEASE'], ['RELEASED', 'AGAIN'], ['AGAIN', 'AGAIN'], ['RELEASED', 'AGAIN']])
  })
})
