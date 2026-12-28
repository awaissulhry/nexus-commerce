/** What a person ticks in "Read from the shop". Every name is invented. */
import { describe, expect, it } from 'vitest'
import { chosenOf, countOf, forWhom, jobsOf, readyKeys, sideOf, takeBody, ticksWithout, withoutLines, type LiveLine, type LiveLook, type LivePlaces } from './model'

const line = (key: string, more: Partial<LiveLine> = {}): LiveLine => ({ key, fact: key, kind: 'fact', label: key, productIds: ['m'], skus: ['BOSCO-M'], whole: false, was: 'old', there: 'new', value: 'new', stop: null, note: null, ...more })
const look = (id: string, lines: LiveLine[], spot = 'AMAZON:IT'): LiveLook => ({ id, spot, readAt: '2026-12-28T10:00:00Z', currency: 'EUR', lines, same: 3, empty: [], notes: [], stop: null, down: false })
const price = line('__price', { kind: 'price', was: '49.90', there: '45.00', value: 45 }), held = line('origin', { value: null, stop: 'not in the list' }), title = line('name', { kind: 'text' })

describe('Read from the shop', () => {
  it('asks each product at each chosen place where it is listed, product by product, and none twice', () => {
    const place = (spot: string, ids: string[]) => ({ spot, channel: 'AMAZON', name: spot, account: 'shop', ids }), all: LivePlaces = { products: ['a', 'b'].map((id) => ({ id, sku: id, name: id, sizes: 0 })), places: [place('AMAZON:IT', ['a', 'b']), place('EBAY:IT', ['b']), place('EBAY:DE', ['a'])], gone: 0, max: 100 }
    expect(jobsOf(all, new Set(['AMAZON:IT', 'EBAY:IT']), {}).map((j) => `${j.id} ${j.spot}`)).toEqual(['a AMAZON:IT', 'b AMAZON:IT', 'b EBAY:IT'])
    expect(jobsOf(all, new Set(['AMAZON:IT', 'EBAY:IT']), { 'a|AMAZON:IT': look('a', []) }).map((j) => j.id)).toEqual(['b', 'b'])
    // One that did not answer was not read.
    expect(jobsOf(all, new Set(['AMAZON:IT']), { 'a|AMAZON:IT': { ...look('a', []), down: true }, 'b|AMAZON:IT': look('b', []) }).map((j) => j.id)).toEqual(['a'])
  })
  it('🔴 the one box for all never ticks a price; only while a person looks at prices alone', () => {
    const looks = [look('a', [title, price, held])]
    expect(readyKeys(looks, 'all')).toEqual(['a|AMAZON:IT|name'])
    expect(readyKeys(looks, 'price')).toEqual(['a|AMAZON:IT|__price'])
    expect([countOf(looks, 'all'), countOf(looks, 'price'), countOf(looks, 'fact')]).toEqual([2, 1, 0])
  })
  it('🔴 sends what the person saw: the old words, the new ones, and when it was read; a held line never goes', () => {
    const l = look('a', [title, price, held]), chosen = chosenOf([l, look('b', [title])], new Set(['a|AMAZON:IT|name', 'a|AMAZON:IT|origin']))
    expect(chosen.map(takeBody)).toEqual([{ id: 'a', spot: 'AMAZON:IT', readAt: l.readAt, take: [{ fact: 'name', productIds: ['m'], was: 'old', value: 'new' }] }])
    expect(withoutLines(l, chosen[0].lines)).toMatchObject({ same: 4, lines: [price, held] })
  })
  it('🔴 a listing that is read again starts without ticks; the others keep theirs', () => {
    expect([...ticksWithout(new Set(['a|AMAZON:IT|name', 'a|AMAZON:IT@2|name', 'b|AMAZON:IT|name']), ['a|AMAZON:IT'])]).toEqual(['a|AMAZON:IT@2|name', 'b|AMAZON:IT|name'])
  })
  it('says for whom a line is, and a price in its money', () => {
    const of = (ids: number, whole: boolean, sizes: number) => forWhom(line('x', { whole, productIds: Array(ids).fill('p'), skus: Array.from({ length: ids }, (_, i) => `S${i}`) }), sizes)
    expect([of(1, true, 0), of(1, true, 6), of(7, true, 6), of(3, true, 6), of(6, false, 6), of(2, false, 6), of(3, false, 6)]).toEqual(['S0', 'the whole family', 'the family and all 6 sizes', 'the family and 2 sizes', 'all 6 sizes', 'S0, S1', '3 sizes'])
    expect([sideOf(price, 'was', 'EUR'), sideOf(price, 'there', 'GBP'), sideOf({ ...price, was: '' }, 'was', 'EUR'), sideOf(title, 'was', 'EUR')]).toEqual(['€49.90', '£45.00', '', 'old'])
  })
})
