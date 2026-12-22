import { describe, expect, it } from 'vitest'

import type { FbaDraftFromNeedAnswer, FbaDraftNeedLine } from '@nexus/shared/fba-send'

import { needNote, needPress, readNeedAnswer, rememberNeed, takeNeedNote } from './fromNeed'

/** Easy Send slice 6 — "Send 36 units": the button's number is what the window shows, or the window says why not. */

const line = (sku: string, units: number, over: Partial<FbaDraftNeedLine> = {}): FbaDraftNeedLine => ({ productId: sku, sku, units, need: units, free: 100, use: null, added: true, weightMissing: false, words: null, ...over })
const answer = (over: Partial<FbaDraftFromNeedAnswer> = {}): FbaDraftFromNeedAnswer => {
  const lines = over.lines ?? [line('M', 4), line('L', 25), line('XL', 3), line('XXL', 4)]
  return { planId: 'p1', from: 'IT-MAIN', market: 'IT', readyToShipOn: '2026-12-23', readyDayMoved: null, units: lines.reduce((n, l) => n + l.units, 0), leftOut: [], message: null, truncated: false, ...over, lines }
}

describe('the note in the window', () => {
  it('the number on the button is what the window shows: nothing to say', () => {
    expect(needNote(answer(), 36)).toBeNull()
    expect(needNote(answer(), null)).toBeNull()
  })

  it('stock moved since the page was read: both numbers, and the SKUs that stayed out with the reason', () => {
    const note = needNote(answer({
      lines: [line('M', 4), line('L', 20)],
      leftOut: [{ productId: 'XL', sku: 'XL', need: 3, code: 'NO_STOCK', words: 'XL: no stock at IT-MAIN' }],
    }), 36)
    expect(note).toEqual({ title: 'The send opened with 24 units, not 36', lines: ['The stock or the need changed since the page was read.', 'XL: no stock at IT-MAIN'] })
  })

  it('the draft held other SKUs already: says what was added and what was there', () => {
    const note = needNote(answer({ lines: [line('GLOVE', 11, { added: false }), line('L', 25)] }), 25)
    expect(note).toEqual({ title: '25 units added to the open draft', lines: ['It already had 11 units of 1 SKU.'] })
  })

  it('a ready day that had passed is said with both days; a long list of left-out SKUs is cut with its count', () => {
    const leftOut = Array.from({ length: 8 }, (_, i) => ({ productId: `s${i}`, sku: `S${i}`, need: 1, code: 'NO_STOCK' as const, words: `S${i}: no stock at IT-MAIN` }))
    const note = needNote(answer({ readyDayMoved: { from: '2026-12-18', to: '2026-12-23' }, leftOut }), 36)!
    expect(note.title).toBe('8 SKUs stay out of this send')
    expect(note.lines).toEqual(['S0: no stock at IT-MAIN', 'S1: no stock at IT-MAIN', 'S2: no stock at IT-MAIN', 'S3: no stock at IT-MAIN', 'S4: no stock at IT-MAIN', 'and 3 more SKUs', 'The ready day had passed: it is now 23 Dec, not 18 Dec.'])
  })

  it('waits for the draft it belongs to and is given once', () => {
    rememberNeed(answer({ planId: 'p9', lines: [line('L', 20)] }), 25)
    expect(takeNeedNote('p8')).toBeNull()
    expect(takeNeedNote('p9')?.title).toBe('The send opened with 20 units, not 25')
    expect(takeNeedNote('p9')).toBeNull()
    rememberNeed(answer({ planId: 'p9', lines: [line('L', 20)] }), 25)
    rememberNeed(answer({ planId: 'p9', lines: [line('L', 20)] }), 20)
    expect(takeNeedNote('p9')).toBeNull()
  })
})

describe('the answer', () => {
  it('a draft opens; no draft and a refusal say why; no clear answer may be pressed again', () => {
    expect(readNeedAnswer(200, answer())).toMatchObject({ ok: true, answer: { planId: 'p1' } })
    expect(readNeedAnswer(200, answer({ planId: null, lines: [], message: 'No SKU needs units at Amazon now. No draft was made.' }))).toMatchObject({ ok: false, words: 'No SKU needs units at Amazon now. No draft was made.' })
    expect(readNeedAnswer(400, { ok: false, code: 'REFUSED', error: 'No FBA location.' })).toEqual({ ok: false, words: 'No FBA location.' })
    expect(readNeedAnswer(502, null)).toEqual({ ok: false, words: 'No clear answer from Nexus. Press again: it cannot make a second draft.' })
  })
})

describe('the button beside an open draft', () => {
  const low = { units: 36, productIds: ['M', 'L', 'XL', 'XXL'] }
  const draft = (ids: string[], units: number) => ({ units, lines: ids.map((productId) => ({ productId })) })

  it('no draft: Send 36 units', () => {
    expect(needPress(low, [])).toEqual({ label: 'Send 36 units', shown: 36 })
    expect(needPress({ units: 1, productIds: ['M'] }, [])).toEqual({ label: 'Send 1 unit', shown: 1 })
  })

  it('a draft that holds these SKUs opens as it is; one with other SKUs gets these added', () => {
    expect(needPress(low, [draft(['M', 'L', 'XL', 'XXL', 'GLOVE'], 21)])).toEqual({ label: 'Continue · 21 units', shown: 21 })
    expect(needPress(low, [draft(['GLOVE'], 11)])).toEqual({ label: 'Continue · 47 units', shown: 47 })
  })

  it('a draft that holds some of them: no number the window may not show', () => {
    expect(needPress(low, [draft(['M'], 4)])).toEqual({ label: 'Continue the draft', shown: null })
    expect(needPress(low, [draft(['M'], 4), draft(['L'], 2)])).toEqual({ label: 'Continue the draft', shown: null })
  })
})
