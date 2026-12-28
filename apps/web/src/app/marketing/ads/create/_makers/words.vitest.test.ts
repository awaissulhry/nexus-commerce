import { describe, expect, it } from 'vitest'
import { fromTitles, ideasOf } from './words'

describe('ideas for keywords', () => {
  it('pairs and threes of a title, without small words, numbers and the brand', () => {
    expect(fromTitles(['Alfa Gloves for Winter, 2 pz, Leather'], ['Alfa'])).toEqual(['gloves winter', 'winter leather', 'gloves winter leather'])
  })
  it('a search that sold in two ad groups is one idea with both numbers', () => {
    const list = ideasOf([{ text: 'rain jacket', orders: 12, clicks: 90, salesCents: 117000, suggestedBidCents: 69 }, { text: 'warm hat', orders: 0, clicks: 4, suggestedBidCents: 30 }, { text: 'Rain Jacket', orders: 6, clicks: 40, salesCents: 57100, suggestedBidCents: 69 }], false, [], 'EUR')
    expect(list).toEqual([{ text: 'rain jacket', from: 'Sold 18 times, €1,741', bidCents: 69 }, { text: 'warm hat', from: '4 clicks, no sale', bidCents: 30 }])
  })
  it('what sold comes first and says so; the same words of a title are not said twice', () => {
    const list = ideasOf([{ text: 'gloves winter', orders: 3, clicks: 20, salesCents: 9000, suggestedBidCents: 41 }, { text: 'mittens', orders: 0, clicks: 7, suggestedBidCents: 30 }], false, ['Gloves Winter'], 'EUR')
    expect(list).toEqual([{ text: 'gloves winter', from: 'Sold 3 times, €90', bidCents: 41 }, { text: 'mittens', from: '7 clicks, no sale', bidCents: 30 }])
    expect(ideasOf([{ text: 'x', orders: 1, clicks: 1, suggestedBidCents: 1 }], true, [], 'EUR')[0]!.from).toBe('Sold 1 time in your other ads')
  })
})
