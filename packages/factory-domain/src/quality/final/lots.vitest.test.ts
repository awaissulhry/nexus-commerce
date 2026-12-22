import { describe, expect, it } from 'vitest'
import { lotCovers, lotTakes } from './lots'

/** Made-up lots of one work order: baskets of ten, and inspections that looked at a number of garments. */
const lot = (lotSize: number, day: number) => ({ lotSize, decidedAt: new Date(Date.UTC(2026, 11, day)) })

describe('is a basket one of the garments a passed inspection looked at?', () => {
  it('no inspection yet: no; one of all that went on and of this basket: yes; one that is used up by the others: no', () => {
    expect(lotCovers({ lots: [], since: null, others: 0, garments: 10 })).toBe(false)
    expect(lotCovers({ lots: [lot(20, 1)], since: null, others: 10, garments: 10 })).toBe(true)
    expect(lotCovers({ lots: [lot(20, 1)], since: null, others: 20, garments: 10 })).toBe(false)
    expect(lotCovers({ lots: [lot(20, 1), lot(10, 3)], since: null, others: 20, garments: 10 })).toBe(true)
  })

  it('it came back to be mended: only an inspection signed since speaks of what its garments are now', () => {
    const since = new Date(Date.UTC(2026, 11, 2))
    expect(lotCovers({ lots: [lot(30, 1)], since, others: 10, garments: 10 })).toBe(false)
    expect(lotCovers({ lots: [lot(20, 1), lot(10, 3)], since, others: 10, garments: 10 })).toBe(true)
  })
})

describe('which baskets a passed inspection takes along', () => {
  const baskets = [{ id: 'a', garments: 10 }, { id: 'b', garments: 12 }, { id: 'c', garments: 5 }]
  const takes = (lotSize: number, looked = 0) => lotTakes(lotSize, looked, baskets).map((basket) => basket.id)

  it('the oldest first, whole baskets only, as far as its number goes', () => {
    expect(takes(27)).toEqual(['a', 'b', 'c'])
    expect(takes(16)).toEqual(['a', 'c'])
    expect(takes(4)).toEqual([])
  })

  it('garments that had gone on before, unchecked, are looked at first', () => {
    expect(takes(27, 12)).toEqual(['a', 'c'])
    expect(takes(27, 27)).toEqual([])
  })
})
