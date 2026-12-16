/** ISR v2 ST-2 — the inline count (S01b): absolute value + what the person saw, one key per press, the server's words. */
import { describe, expect, it } from 'vitest'
import { CommandKey } from '@/lib/command-key'
import {
  COUNT_REASONS, UNKNOWN_OUTCOME, countAnswer, countKeyName, countPayload, deltaWords, parseCount, savedWords, staleWords,
  undoKeyName, undoPayload, undoStaleWords,
} from './countModel'

const T = { productId: 'p1', locationId: 'loc-main' }

describe('payload', () => {
  it('sends the absolute number and the number seen; Recount by default', () => {
    expect(countPayload(T, 9, 7)).toEqual({ productId: 'p1', locationId: 'loc-main', value: 7, expected: 9, reason: 'INVENTORY_COUNT', notes: '[RECOUNT]' })
  })
  it('keeps the pick in the note; Other writes none', () => {
    expect(countPayload(T, 9, 8, 'DESTRUCTION')).toMatchObject({ reason: 'WRITE_OFF', notes: '[DESTRUCTION]' })
    expect(countPayload(T, 9, 10, 'OTHER')).toMatchObject({ reason: 'MANUAL_ADJUSTMENT', notes: null })
  })
  it('Undo sends the number before, only if the count is still the saved one', () => {
    expect(undoPayload(T, 9, 7)).toMatchObject({ value: 9, expected: 7 })
  })
  it('lists ten reasons with the Italian fiscal ones named', () => {
    expect(COUNT_REASONS).toHaveLength(10)
    expect(COUNT_REASONS.filter((r) => r.fiscal).map((r) => r.id)).toEqual(['DETERIORATION', 'DESTRUCTION', 'INTERNAL_USE'])
    expect(COUNT_REASONS[0].id).toBe('RECOUNT')
  })
})

describe('one press, one write (Idempotency-Key)', () => {
  it('a cell has its own slot; Undo another', () => {
    expect(countKeyName(T)).toBe('stock-count:p1:loc-main')
    expect(undoKeyName(T)).not.toBe(countKeyName(T))
  })
  it('a resend after no answer reuses the key; after an answer the next press is new', () => {
    let n = 0
    const slot = new CommandKey(() => `k${++n}`)
    const first = slot.take()
    expect(slot.take()).toBe(first) // no answer: the retry reuses it
    slot.settle(first, 200, { ok: true })
    expect(slot.take()).not.toBe(first)
  })
})

describe('typing', () => {
  it('takes whole numbers of 0 or more only', () => {
    expect(parseCount(' 7 ')).toBe(7)
    expect(parseCount('0')).toBe(0)
    expect(parseCount('-1')).toBeNull()
    expect(parseCount('2.5')).toBeNull()
    expect(parseCount('')).toBeNull()
  })
  it('shows the change with a true minus', () => {
    expect(deltaWords(9, 7)).toBe('(−2)')
    expect(deltaWords(9, 12)).toBe('(+3)')
    expect(deltaWords(9, 9)).toBe('')
  })
})

describe('answers', () => {
  it('saved, and a no-op', () => {
    expect(countAnswer(200, { ok: true, noop: false })).toEqual({ kind: 'saved', noop: false })
    expect(countAnswer(200, { ok: true, noop: true })).toEqual({ kind: 'saved', noop: true })
  })
  it('409 STALE_ON_HAND keeps the server sentence and its current number', () => {
    expect(countAnswer(409, { error: 'On hand changed from 9 to 8 …', code: 'STALE_ON_HAND', current: 8 })).toEqual({ kind: 'stale', current: 8, sentence: 'On hand changed from 9 to 8 …' })
  })
  it('other refusals keep their own words', () => {
    expect(countAnswer(400, { error: 'Cannot set below the 3 reserved.', code: 'BELOW_RESERVED' })).toEqual({ kind: 'refused', code: 'BELOW_RESERVED', sentence: 'Cannot set below the 3 reserved.' })
    expect(countAnswer(400, { error: 'Amazon FBA is read only', code: 'FBA_READ_ONLY' })).toMatchObject({ code: 'FBA_READ_ONLY' })
  })
  it('no answer, a gateway or a bare 500 = outcome unknown', () => {
    expect(countAnswer(0, null)).toEqual({ kind: 'unknown', sentence: UNKNOWN_OUTCOME })
    expect(countAnswer(504, { error: 'timeout' })).toMatchObject({ kind: 'unknown' })
    expect(countAnswer(500, null)).toMatchObject({ kind: 'unknown' })
  })
})

describe('banner words (S01b §3, §4) and the toast', () => {
  it('409', () => {
    expect(staleWords('IT-MAIN · GALE-JKT-BLK-L', 9, 7, 8)).toEqual({
      title: 'On hand changed while you typed: IT-MAIN · GALE-JKT-BLK-L is now 8, not 9.',
      line: 'You typed 7. Nothing was saved (409 STALE_ON_HAND).',
    })
  })
  it('Undo checks first', () => {
    expect(undoStaleWords('GALE-JKT-BLK-L', 9, 7, 6).title).toBe('The count moved again: GALE-JKT-BLK-L is now 6, not 7.')
  })
  it('saved', () => {
    expect(savedWords('IT-MAIN · GALE-JKT-BLK-L', 9, 7)).toBe('IT-MAIN · GALE-JKT-BLK-L set to 7 (−2, Recount)')
  })
})
