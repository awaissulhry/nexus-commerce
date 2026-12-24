import { describe, expect, it } from 'vitest'
import { canMark, cellKey, counted, letters, minutes, nextOpen, splitKey, without, type Draft, type TextRow } from './model'

const row = (id: string, empty: Array<number | null>, more: Partial<TextRow> = {}): TextRow => ({ id, kind: 'family', name: id, sku: id, colours: '', photo: null, isNew: false, held: null, empty, ...more })
const page = { places: [{ key: 'AMAZON:DE:de', channel: 'AMAZON', market: 'DE', language: 'de', languageName: 'German', kinds: ['title', 'bullets', 'text', 'words'] as const }, { key: 'EBAY:DE:de', channel: 'EBAY', market: 'DE', language: 'de', languageName: 'German', kinds: ['title', 'text'] as const }].map((p) => ({ ...p, kinds: [...p.kinds] })), rows: [row('a', [4, 2]), row('b', [1, 0])] }
const all = ['title', 'bullets', 'text', 'words'] as const

describe('AI texts: the marks', () => {
  it('🔴 counts what will be written and paid, with and without a new text next to the old', () => {
    const marks = new Set([cellKey('a', 'AMAZON:DE:de'), cellKey('b', 'AMAZON:DE:de'), cellKey('b', 'EBAY:DE:de')])
    expect(counted(page, marks, all, 'EMPTY')).toMatchObject({ products: 2, places: 1, empty: 5, next: 0, texts: 5 })
    expect(counted(page, marks, all, 'NEXT_TO')).toMatchObject({ products: 2, places: 2, empty: 5, next: 5, texts: 10 })
    expect(counted(page, marks, ['title'], 'EMPTY').texts).toBe(2)
  })
  it('a place key holds colons, a product id never a slash', () => { expect(splitKey(cellKey('x1', 'AMAZON:DE:de'))).toEqual({ productId: 'x1', place: 'AMAZON:DE:de' }) })
  it('a full place can be marked only for a text next to the old one; a held product never', () => {
    expect([canMark(row('b', [0]), 0, 'EMPTY'), canMark(row('b', [0]), 0, 'NEXT_TO'), canMark(row('b', [4], { held: 'no name' }), 0, 'NEXT_TO'), canMark(row('b', [null]), 0, 'NEXT_TO')]).toEqual([false, true, false, false])
  })
  it('🔴 "Take it out" leaves a sentence, not a hole', () => {
    expect(without('WETTER: wasserdicht bei leichtem Regen', 'wasserdicht')).toBe('WETTER: bei leichtem Regen')
    expect(without('Leicht, wasserdicht, warm', 'wasserdicht')).toBe('Leicht, warm')
    expect(without('Eine Hose.\nWasserdicht', 'wasserdicht')).toBe('Eine Hose.')
    expect(without('Wasserdichte Hose', 'wasserdicht')).toBe('Wasserdichte Hose')
  })
  it('goes on to the next place that nobody read, and round to the top', () => {
    const d = (id: string, state: Draft['state']) => ({ id, state }) as Draft
    const list = [d('1', 'READY'), d('2', 'TAKEN'), d('3', 'READY'), d('4', 'LEFT')]
    expect([nextOpen(list, '1'), nextOpen(list, '3'), nextOpen(list, '1', new Set(['3']))]).toEqual(['3', '1', null])
  })
  it('counts bytes and tags as the channel does', () => { expect([letters('Größe', 'bytes'), letters('a, b,', 'tags'), letters('abc', 'letters'), minutes(108), minutes(40)]).toEqual([7, 2, 3, '1 min 48 s', '40 s']) })
})
