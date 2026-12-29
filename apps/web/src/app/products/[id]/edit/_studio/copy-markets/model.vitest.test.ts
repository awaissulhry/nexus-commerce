import { describe, expect, it } from 'vitest'
import { keptTicks, keptWords, placeName, readyKeys, stopOf, toAsk, writesOf, type CopyItem, type CopyState } from './model'

const item = (key: string, state: CopyState, more: Partial<CopyItem> = {}): CopyItem => ({ key, state, open: true, spot: 'AMAZON:DE', fact: 'style', label: 'Style', productIds: ['a'], sizes: 1, whole: true, was: '', value: 'X', from: 'X', note: null, options: null, long: false, max: null, ...more })

describe('Copy to other markets', () => {
  const items = [item('a', 'NEW'), item('b', 'REPLACES', { was: 'Y' }), item('c', 'WORD', { value: '' }), item('d', 'LANGUAGE', { value: '' }), item('e', 'SAME'), item('f', 'KEEPS', { was: 'Y' }), item('g', 'LOCKED')]
  it('🔴 one box ticks only what comes over as it is, never a word of another list or another language', () => {
    expect(readyKeys(items)).toEqual(['a', 'b'])
    expect(toAsk(items, { c: 'Polyester' }).map((i) => i.key)).toEqual(['d'])
    expect([stopOf(items[2], {}), stopOf(items[3], {}), stopOf(items[3], { d: 'Neu' }), stopOf(items[5], {})]).toEqual(['Pick a word first', 'Write it first', null, 'The same stands there'])
  })
  it('🔴 a tick a person set stays only while the row says the same; a new row comes without a tick', () => {
    const now = [item('a', 'NEW'), item('b', 'REPLACES', { was: 'Z' }), item('n', 'NEW')]
    expect([...keptTicks(new Set(['a', 'b', 'gone']), items, now)]).toEqual(['a'])
    expect([...keptTicks(new Set(), [], items)]).toEqual([])
  })
  it('🔴 an Undo says what stays, because somebody changed it after the copy', () => {
    expect([keptWords(0), keptWords(1), keptWords(2)?.said]).toEqual([null, { said: '1 value was changed after the copy. It stays, the rest is as it was.' }, '2 values were changed after the copy. They stay, the rest is as it was.'])
  })
  it('a place is named with its account', () => {
    expect(placeName({ name: 'eBay Italy', account: 'test_shop_two' })).toBe('eBay Italy · test_shop_two')
  })
  it('🔴 saves only what is ticked and can go', () => {
    expect(writesOf(items, new Set(['a', 'c', 'e', 'g']), { a: ' Z ' })).toEqual([{ spot: 'AMAZON:DE', fact: 'style', productIds: ['a'], value: 'Z', was: '' }])
    expect(stopOf(item('x', 'NEW', { max: 3, value: 'abcd' }), {})).toBe('Too long: 4 of 3 letters')
  })
})
