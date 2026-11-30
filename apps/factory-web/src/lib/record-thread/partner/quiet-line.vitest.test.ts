import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { officeQuietLineOf } from './quiet'

/**
 * owr-s1-4 (look r10, walk 110; prototype chat.js sysLine; S1-contract § 1 "Office feed only (owr-s1-1)") — a line's quiet line in the
 * office feed names the line from `event.line` (its words and pieces; no price): "You added a line: Race suit No. 8, 1 piece" for the
 * reader's own change; another person's by name; without `line` as before.
 */
const en = createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})
const it_ = createTranslator('it', CATALOGUE.it['record-thread-card'] ?? {})
const ADDED = { key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, line: { words: 'Race suit No. 8', pieces: 1 } } as const

describe('the line in the office quiet line', () => {
  it('"You added a line: Race suit No. 8, 1 piece" (en + it)', () => {
    expect(officeQuietLineOf(ADDED, en, true)).toBe('You added a line: Race suit No. 8, 1 piece')
    expect(officeQuietLineOf(ADDED, it_, true)).toBe('Hai aggiunto una riga: Race suit No. 8, 1 pezzo')
  })
  it('another person by name; no line: the words as before', () => {
    expect(officeQuietLineOf({ ...ADDED, who: 'Sam Sales' }, en)).toBe('Sam Sales added a line: Race suit No. 8, 1 piece')
    expect(officeQuietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, line: null, who: 'Sam Sales' }, en)).toBe('Sam Sales added a line')
  })
})

// ---- owr-s1-5 (owr-s1-2's person lines; prototype chat.js sysLine) ------------------------------------------------------------------------
describe('a person line names {whom}: the face’s name; "you" when it is the reader; "a factory person" when hidden', () => {
  const partner = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
  it('whomOf (office and portal words, en + it)', async () => {
    const { whomOf } = await import('./quiet')
    expect(whomOf({ name: 'Sam Sales' }, en)).toBe('Sam Sales')
    expect(whomOf({ name: 'Sam Sales', you: true }, en)).toBe('you')
    expect(whomOf({ name: null, hidden: true }, en)).toBe('a factory person')
    expect(whomOf({ name: 'Otto Owner', hidden: true }, partner)).toBe('a factory person') // never a name the reader may not see
    expect(whomOf({ name: null, hidden: true }, it_)).toBe('una persona della fabbrica')
    expect(whomOf(null, en)).toBeNull()
  })
  it('both renderers hand {whom} to the line’s words (portal: never args.whom)', () => {
    const source = readFileSync(new URL('./quiet.ts', import.meta.url), 'utf8')
    expect(source).toContain('whom !== null ? { whom } : undefined')
    expect(source).toContain("t(`quiet.office.${suffix}`, { who, ...(whom !== null ? { whom } : {}) })")
    expect(source).not.toContain('args.whom')
  })
})
