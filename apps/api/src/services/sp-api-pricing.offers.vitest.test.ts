import { describe, expect, it } from 'vitest'
import { readOffers } from './sp-api-pricing.service.js'

const offer = (SellerId: string, Amount: number, IsBuyBoxWinner = false) => ({ SellerId, ListingPrice: { Amount }, IsBuyBoxWinner, IsFulfilledByAmazon: true })
describe('the other sellers of an ASIN', () => {
  it('🔴 our own offer is not the cheapest OTHER seller', () => {
    expect(readOffers([offer('US', 50, true), offer('THEM', 55)], 'US')).toEqual({ lowest: 55, buyBox: 50, buyBoxSellerId: 'US', buyBoxFulfillment: 'FBA', isOurOffer: true })
    expect(readOffers([offer('US', 50, true)], 'US')).toMatchObject({ lowest: null, isOurOffer: true })
  })
  it('lost: the winner and the cheapest other seller', () => {
    expect(readOffers([offer('US', 50), offer('A', 52, true), offer('B', 49)], 'US')).toMatchObject({ lowest: 49, buyBox: 52, buyBoxSellerId: 'A', isOurOffer: false })
  })
})
