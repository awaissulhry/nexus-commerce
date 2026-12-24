import { describe, expect, it } from 'vitest'
import { askTitle, chosenIds, leftOut, partValue, placeWord, resultTitle, resultWords, sendButton, shownWords, type SendAgainAnswer, type SendAgainLine, type SendAgainPart } from './sendAgainModel'

const goes = (value: number, currency: string | null = null): SendAgainPart => ({ sends: true, value, currency, reason: null })
const stays = (reason: string): SendAgainPart => ({ sends: false, value: null, currency: null, reason })
const line = (sku: string, stock: SendAgainPart, price: SendAgainPart): SendAgainLine => ({ channelListingId: sku, sku, name: null, channel: 'EBAY', marketplace: 'IT', stock, price })
const answer = (lines: SendAgainLine[]): SendAgainAnswer => {
  const listings = lines.filter((l) => l.stock.sends || l.price.sends).length
  return { lines, totals: { listings, stock: lines.filter((l) => l.stock.sends).length, prices: lines.filter((l) => l.price.sends).length, nothing: lines.length - listings } }
}

describe('the button follows the screen', () => {
  it('nothing ticked: everything shown; ticked: only those still on the screen', () => {
    expect(chosenIds(['a', 'b', 'c'], new Set())).toEqual(['a', 'b', 'c'])
    expect(chosenIds(['a', 'b', 'c'], new Set(['b']))).toEqual(['b'])
    // A tick on a row a changed filter took away never sends that row.
    expect(chosenIds(['a', 'c'], new Set(['b']))).toEqual(['a', 'c'])
    expect(sendButton(12)).toBe('Send 12 again')
  })
  it('says how many are on the screen, and of how many', () => {
    expect(shownWords(50, 212)).toBe('The newest 50 of 212 listings')
    expect(shownWords(1, 1)).toBe('1 listing')
    expect(shownWords(7, null)).toBe('7 listings')
  })
})

describe('the question', () => {
  it('names the number of listings that send something', () => {
    expect(askTitle(answer([line('A', goes(4), goes(10, 'EUR')), line('B', goes(0), stays('x'))]))).toBe('Send 2 listings again?')
    expect(askTitle(answer([line('A', goes(4), stays('x'))]))).toBe('Send this listing again?')
    expect(askTitle(answer([line('A', stays('Paused.'), stays('Paused.'))]))).toBe('Nothing can be sent again')
  })
  it('groups what is left out by its reason, one reason once', () => {
    expect(leftOut(answer([
      line('A', stays('Ended.'), stays('Ended.')),
      line('B', stays('Draft.'), stays('Draft.')),
      line('C', stays('Draft.'), stays('Draft.')),
      line('D', goes(1), stays('Draft.')),
    ]))).toEqual([{ reason: 'Draft.', skus: ['B', 'C'] }, { reason: 'Ended.', skus: ['A'] }])
  })
})

describe('the result, row by row', () => {
  it('a real 0 is said as 0; the price in its own currency', () => {
    expect(partValue('stock', goes(0))).toBe('Stock 0')
    expect(partValue('price', goes(10, 'EUR'))).toBe('Price €10.00')
    expect(resultWords(line('A', goes(0), goes(10, 'GBP')))).toEqual({ tone: 'success', tag: 'On its way', text: 'Stock 0 · Price £10.00.' })
  })
  it('one half goes: the other says why not', () => {
    expect(resultWords(line('A', stays('Amazon counts FBA stock itself.'), goes(10, 'EUR'))).text).toBe('Price €10.00. Stock not sent: Amazon counts FBA stock itself.')
  })
  it('nothing goes: one reason, once', () => {
    expect(resultWords(line('A', stays('Paused.'), stays('Paused.')))).toEqual({ tone: 'warning', tag: 'Not sent', text: 'Paused.' })
  })
  it('the head line', () => {
    expect(resultTitle(answer([line('A', goes(1), goes(1)), line('B', stays('x'), stays('x'))]))).toBe('1 listing on its way, 1 not sent')
    expect(resultTitle(answer([line('B', stays('x'), stays('x'))]))).toBe('Nothing was sent')
  })
  it('the place in words', () => {
    expect(placeWord('EBAY', 'IT')).toBe('eBay IT')
    expect(placeWord('SHOPIFY', 'GLOBAL')).toBe('Shopify')
  })
})
