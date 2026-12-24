import { describe, expect, it } from 'vitest'
import { startTicks, stopOf, toAsk, writesOf, type CopyItem, type CopyState } from './model'

const item = (key: string, state: CopyState, more: Partial<CopyItem> = {}): CopyItem => ({ key, state, open: true, spot: 'AMAZON:DE', fact: 'style', label: 'Style', productIds: ['a'], sizes: 1, whole: true, was: '', value: 'X', from: 'X', note: null, options: null, long: false, max: null, ...more })

describe('Copy to other markets', () => {
  const items = [item('a', 'NEW'), item('b', 'REPLACES', { was: 'Y' }), item('c', 'WORD', { value: '' }), item('d', 'LANGUAGE', { value: '' }), item('e', 'SAME'), item('f', 'KEEPS', { was: 'Y' }), item('g', 'LOCKED')]
  it('🔴 a word of another list and another language are never ticked by themselves', () => {
    expect([...startTicks(items)]).toEqual(['a', 'b'])
    expect(toAsk(items, { c: 'Polyester' }).map((i) => i.key)).toEqual(['d'])
    expect([stopOf(items[2], {}), stopOf(items[3], {}), stopOf(items[3], { d: 'Neu' }), stopOf(items[5], {})]).toEqual(['Pick a word first', 'Write it first', null, 'The same stands there'])
  })
  it('🔴 saves only what is ticked and can go', () => {
    expect(writesOf(items, new Set(['a', 'c', 'e', 'g']), { a: ' Z ' })).toEqual([{ spot: 'AMAZON:DE', fact: 'style', productIds: ['a'], value: 'Z', was: '' }])
    expect(stopOf(item('x', 'NEW', { max: 3, value: 'abcd' }), {})).toBe('Too long: 4 of 3 letters')
  })
})
