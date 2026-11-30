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
