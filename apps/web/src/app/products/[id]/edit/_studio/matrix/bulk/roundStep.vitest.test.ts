/**
 * Bulk operations BULK-1, the additive parts of the shared bulk Edit window: "Then round to" (offered only by a mode that
 * lists it), the `text` entry (Brand), and the Status / Brand fields' modes. The Matrix's own fields list none of them,
 * so the studio is unchanged (its `dialogModel`, `fields` and `bulkSource` tests are untouched).
 */
import { describe, expect, it } from 'vitest'
import { EMPTY_RAW, ROUNDS, ROUND_WORDS, TEXT_MAX, hintWithRound, parseInput, rawFromInput, requestKey, type BulkRaw } from './dialogModel'
import { bulkFields, bulkModes, roundPrice, type BulkContext } from './fields'

const raw = (over: Partial<BulkRaw>): BulkRaw => ({ ...EMPTY_RAW, ...over })

describe('the Matrix is unchanged', () => {
  it('lists none of the new fields, and no mode of it offers a rounding', () => {
    const ctx: BulkContext = { rows: [], coordinates: [], cellsOf: () => null, statusCellOf: () => null, canEdit: true, canPrice: true, statusHeld: null, focusedKey: null }
    const fields = bulkFields(ctx)
    expect(fields.map((f) => f.id)).not.toContain('status')
    expect(fields.map((f) => f.id)).not.toContain('brand')
    expect(fields.flatMap((f) => f.modes).some((m) => m.rounds !== undefined)).toBe(false)
    expect(fields.some((f) => f.group === 'Product')).toBe(false)
  })
  it('a request without a rounding or a text keeps the key it had', () => {
    const r = { field: 'price' as const, mode: 'set' as const, input: { amount: 12 }, coordinateKeys: ['A'] }
    expect(requestKey(r)).toBe(JSON.stringify(['price', 'set', 12, null, null, null, null, null, null, ['A']]))
  })
  it('a starting entry rounds nothing', () => {
    expect(EMPTY_RAW.round).toBe('none')
  })
})

describe('"Then round to"', () => {
  it('goes with the input only when the mode lists it, and never as none', () => {
    expect(parseInput('money', raw({ text: '10', round: '99' }), { rounds: ROUNDS }).input).toEqual({ amount: 10, round: '99' })
    expect(parseInput('money', raw({ text: '10', round: '99' })).input).toEqual({ amount: 10 })
    expect(parseInput('money', raw({ text: '10', round: 'none' }), { rounds: ROUNDS }).input).toEqual({ amount: 10 })
    expect(parseInput('adjust', raw({ text: '5', unit: 'percent', round: 'whole' }), { mode: 'lower', rounds: ROUNDS }).input).toEqual({ percent: -5, round: 'whole' })
    expect(parseInput('money', raw({ text: '', round: '99' }), { rounds: ROUNDS }).input).toBeNull()
  })
  it('a different rounding is a different request', () => {
    const k = (round?: '99' | '90') => requestKey({ field: 'basePrice', mode: 'raise', input: { percent: 5, ...(round ? { round } : {}) }, coordinateKeys: [] })
    expect(new Set([k(), k('99'), k('90')]).size).toBe(3)
  })
  it('says the rounding after the mode\'s hint, in the board\'s words', () => {
    const mode = { hint: 'Each base price goes up by this much.', rounds: ROUNDS }
    expect(hintWithRound(mode, '99')).toBe('Each base price goes up by this much. Rounded to the nearest price ending in .99.')
    expect(hintWithRound(mode, 'none')).toBe('Each base price goes up by this much.')
    expect(hintWithRound({ hint: 'A hint.' }, '99')).toBe('A hint.')
    expect(ROUNDS.map((r) => ROUND_WORDS[r].label)).toEqual(['No rounding', '.99', '.90', 'Whole'])
  })
  it('an opening value brings its rounding back on screen', () => {
    expect(rawFromInput({ input: 'money', rounds: ROUNDS }, { amount: 9, round: '90' }, '2026-12-09')).toMatchObject({ text: '9', round: '90' })
    expect(rawFromInput({ input: 'money' }, { amount: 9, round: '90' }, '2026-12-09').round).toBe('none')
  })
  it('rounds to the nearest .99, .90 or whole amount, in cents', () => {
    expect(roundPrice(198.45, '99')).toBe(197.99)
    expect(roundPrice(198.55, '99')).toBe(198.99)
    expect(roundPrice(198.45, '90')).toBe(198.9)
    expect(roundPrice(198.3, '90')).toBe(197.9)
    expect(roundPrice(198.5, 'whole')).toBe(199)
    expect(roundPrice(12.34, 'none')).toBe(12.34)
    expect(roundPrice(0.3, '99')).toBe(-0.01)
  })
})

describe('the text entry (Brand) and the new fields\' modes', () => {
  it('reads a trimmed text, waits for an empty one, refuses one too long', () => {
    expect(parseInput('text', raw({ text: '  XR Moto ' }))).toMatchObject({ state: 'ok', input: { text: 'XR Moto' } })
    expect(parseInput('text', raw({ text: '   ' })).state).toBe('empty')
    expect(parseInput('text', raw({ text: 'x'.repeat(TEXT_MAX + 1) })).state).toBe('invalid')
  })
  it('Status is a choice, Brand a text, each one "Set to"', () => {
    expect(bulkModes('status').map((m) => [m.id, m.label, m.input])).toEqual([['choose', 'Set to', 'choice']])
    expect(bulkModes('brand').map((m) => [m.id, m.label, m.input])).toEqual([['choose', 'Set to', 'text']])
  })
})
