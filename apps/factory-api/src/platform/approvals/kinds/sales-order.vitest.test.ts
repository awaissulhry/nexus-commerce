import { describe, expect, it } from 'vitest'
import '../engine' // first, as in the program: the kinds stand in the engine's list before one of them is read
import { pricesAsked } from './sales-order'

/** What a second person was asked about: how many pieces of what at which price. The same pieces said in another way are the same question. */
describe('the prices a second person was asked about', () => {
  const line = { id: 'line-1', kind: 'SIZE_GRID', styleId: 'style-1', colourwayId: 'black', quantity: 2, unitPrice: '700' } as never
  const size = (name: string, quantity: number, unitPrice: string | null = null) => ({ lineId: 'line-1', size: name, quantity, unitPrice })
  it('an older line with no size gets its word "to measure" at the print: nobody is asked again', () => {
    expect(pricesAsked([line], [size('MTM', 2)])).toEqual(pricesAsked([line], []))
    expect(pricesAsked([line], [size('MTM', 1)])).toEqual(pricesAsked([line], []))
  })
  it('a real size, or a price of its own, is another question', () => {
    expect(pricesAsked([line], [size('52', 2)])).not.toEqual(pricesAsked([line], []))
    expect(pricesAsked([line], [size('MTM', 2, '650')])).not.toEqual(pricesAsked([line], []))
  })
})
