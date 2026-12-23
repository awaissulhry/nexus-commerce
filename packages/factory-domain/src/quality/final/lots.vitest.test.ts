import { describe, expect, it } from 'vitest'
import { afterPass, basketsOfLot, garmentsLookedAt, inspectionOfReport, lookedAt, lotBasketsOf, numberLookedAt, reportOfInspection } from './lots'

/** Made-up baskets that wait at the quality step. */
const waiting = [{ bundleId: 'a', garments: 10 }, { bundleId: 'b', garments: 12 }, { bundleId: 'c', garments: 5 }]
const ids = (choice: ReturnType<typeof basketsOfLot>) => (choice.ok ? choice.baskets.map((basket) => (basket as { bundleId: string }).bundleId) : choice.why)

describe('which baskets an inspection of a lot looks at, when it is opened', () => {
  const lot = (lotSize: number, named?: readonly string[], here = waiting) => ids(basketsOfLot({ lotSize, here, named }))

  it('the ones the inspector names are the lot, no more and no less; never one that is not there', () => {
    expect([lot(12, ['b']), lot(17, ['c', 'b'])]).toEqual([['b'], ['b', 'c']])
    expect(lot(12, ['b', 'gone'])).toBe('NOT_HERE')
    // A lot larger than its baskets would release garments that nobody looked at.
    expect([lot(12, ['a', 'b']), lot(13, ['b'])]).toEqual(['MORE_THAN_LOT', 'LESS_THAN_LOT'])
  })

  it('a basket that another open inspection looks at is refused, named or not; the ones beside it are free', () => {
    const of = (lotSize: number, taken: readonly string[], named?: readonly string[]) => ids(basketsOfLot({ lotSize, here: waiting, named, taken: new Set(taken) }))
    expect([of(10, ['a'], ['a']), of(22, ['a'], ['a', 'b']), of(12, ['a'], ['b'])]).toEqual(['TAKEN', 'TAKEN', ['b']])
    expect([of(17, ['a']), of(27, ['a', 'b', 'c'])]).toEqual([['b', 'c'], 'TAKEN'])
  })

  it('nobody named any: all of them; a smaller lot is asked which ones; where no basket is, it names none', () => {
    expect([lot(27), lot(30)]).toEqual([['a', 'b', 'c'], ['a', 'b', 'c']])
    expect(lot(26)).toBe('NAME_THEM')
    expect(lot(3, undefined, [])).toEqual([])
  })
})

describe('did the inspection look at this basket as it stands now?', () => {
  const lot = [{ bundleId: 'b', garments: 12, at: '2026-12-10T09:00:00.000Z' }]
  const at = (bundleId: string, garments: number, since: string | null = null) => lookedAt(lot, { bundleId, garments, since: since === null ? null : new Date(since) })

  it('it names it, with as many garments or more; a basket it does not name was seen by nobody, whatever its size', () => {
    expect([at('b', 12), at('b', 11), at('a', 12), at('c', 1)]).toEqual([true, true, false, false])
    expect(at('b', 13)).toBe(false)
  })

  it('split off after the look, its garments were looked at in the basket they were in; split off before, they were not', () => {
    const child = (at: string, garments = 2) => lookedAt(lot, { bundleId: 'x', garments, since: null, from: [{ bundleId: 'b', at: new Date(at) }] })
    expect([child('2026-12-10T10:00:00.000Z'), child('2026-12-10T08:00:00.000Z'), child('2026-12-10T10:00:00.000Z', 13)]).toEqual([true, false, false])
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

describe('did somebody look at the garment that has this number?', () => {
  const nine = new Date('2026-12-10T09:00:00.000Z')
  const split = (bundleId: string, from: string, at: string) => ({ bundleId, from: [{ bundleId: from, at: new Date(at) }] })
  const of = (bundleId: string | null, looked: readonly string[], baskets: Parameters<typeof numberLookedAt>[1] = [{ bundleId: 'a' }, { bundleId: 'b' }]) => numberLookedAt({ bundleId, at: nine }, baskets, new Set(looked))

  it('only when its own basket was looked at; a number of no basket is for a person to read', () => {
    expect([of('a', ['a']), of('b', ['a']), of('a', []), of(null, ['a'])]).toEqual(['YES', 'NO', 'NO', 'SOME'])
  })

  it('garments that left its basket after the number was given took some numbers along, and nobody wrote which', () => {
    const later = [{ bundleId: 'a' }, split('x', 'a', '2026-12-10T10:00:00.000Z')]
    expect([of('a', ['a', 'x'], later), of('a', ['a'], later), of('a', ['x'], later), of('a', [], later)]).toEqual(['YES', 'SOME', 'SOME', 'NO'])
    // They left before it was given: it is on a garment that stayed.
    const before = [{ bundleId: 'a' }, split('x', 'a', '2026-12-10T08:00:00.000Z')]
    expect([of('a', ['a'], before), of('a', ['x'], before), of('x', ['x'], before)]).toEqual(['YES', 'NO', 'YES'])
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

describe('how many garments somebody looked at', () => {
  const look = (bundleId: string, garments: number, at = '2026-12-10T09:00:00.000Z') => [{ bundleId, garments, at }]

  it('each once, whatever number of inspections named its basket; a basket nobody named counts for none', () => {
    const baskets = [{ bundleId: 'a', garments: 5 }, { bundleId: 'b', garments: 5 }]
    expect([garmentsLookedAt(baskets, [look('a', 5)]), garmentsLookedAt(baskets, [look('a', 5), look('a', 5)]), garmentsLookedAt(baskets, [look('a', 5), look('b', 5)]), garmentsLookedAt(baskets, [])]).toEqual([5, 5, 10, 0])
  })

  it('as many as are good now, and never more than there were; the parts of a split basket are its garments, once', () => {
    expect([garmentsLookedAt([{ bundleId: 'a', garments: 4 }], [look('a', 5)]), garmentsLookedAt([{ bundleId: 'a', garments: 6 }], [look('a', 5)])]).toEqual([4, 5])
    const parts = [{ bundleId: 'a', garments: 3 }, { bundleId: 'x', garments: 2, from: [{ bundleId: 'a', at: new Date('2026-12-10T10:00:00.000Z') }] }]
    expect([garmentsLookedAt(parts, [look('a', 5)]), garmentsLookedAt(parts, [look('a', 5), look('x', 2, '2026-12-11T09:00:00.000Z')])]).toEqual([5, 5])
  })
})

describe('the Done that an inspection writes', () => {
  const [inspection, basket] = ['01a2a0eb-8de6-7745-8cd4-64d6baa5efb6', '01a2a0eb-8de6-7744-9fbc-1d1050cdd50e']

  it('says which inspection wrote it, for that very basket only', () => {
    const name = reportOfInspection(inspection, basket)
    expect(name.length).toBeLessThanOrEqual(64)
    expect(inspectionOfReport(name, basket)).toBe(inspection)
    expect([inspectionOfReport(name, inspection), inspectionOfReport('tablet-3.000112', basket), inspectionOfReport(`not-an-id.${basket.slice(-12)}`, basket)]).toEqual([null, null, null])
  })
})
