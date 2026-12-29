import { describe, expect, it } from 'vitest'
import { sellingSentence, stillOnSaleWords } from './sellingNow'

describe('still on sale', () => {
  it('one product: the sentence says it stays on sale until the listings end', () => {
    expect(sellingSentence({ products: 1, channels: ['AMAZON', 'EBAY'], listings: 11 }, 1))
      .toBe('This product is live on 2 channels (Amazon, eBay: 11 listings). It stays on sale there until you end the listings.')
  })
  it('several: how many of them', () => {
    expect(sellingSentence({ products: 1, channels: ['EBAY'], listings: 1 }, 3)).toMatch(/^One of these products is live on 1 channel \(eBay: 1 listing\)\. It stays/)
    expect(sellingSentence({ products: 2, channels: ['EBAY'], listings: 9 }, 3)).toMatch(/^2 of these products are live/)
    expect(sellingSentence({ products: 3, channels: ['EBAY'], listings: 9 }, 3)).toMatch(/^These products are live .* They stay on sale/)
  })
  it('nothing sells: nothing is said', () => {
    expect(sellingSentence({ products: 0, channels: [], listings: 0 }, 1)).toBeNull()
    expect(stillOnSaleWords(0)).toBeNull()
    expect(stillOnSaleWords(4)).toBe('Still on sale: 4 listings')
  })
})
