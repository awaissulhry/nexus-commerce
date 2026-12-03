import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { previewOf, type LastLine } from './model'

/**
 * owr-s1-c4b (finish audit CHAT row 5; prototype chat.js:50 previewOf → sysLine): a chat row whose last line is a quiet line reads the
 * chat's own quiet line — the history icon for an order's change, the people icon for a person line — never the stored English body.
 */
const panel = createTranslator('en', CATALOGUE.en['chat-panel'] ?? {})
const card = createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})
const partner = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
const base = { messageId: 'm1', at: '2026-12-03T10:00:00.000Z', author: { name: null, you: false, hidden: true }, kind: 'SYSTEM', excerpt: 'A line was added.', fileName: null } as const
const line = (event: NonNullable<LastLine['event']>): LastLine => ({ ...base, event }) as LastLine

describe('owr-s1-c4b: the list row of a quiet line', () => {
  it('office: "Sam Sales added a line: Race suit, 1 piece" (history); "You …" for the reader', () => {
    const event = { key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: { name: 'Sam Sales', you: false }, line: { words: 'Race suit', pieces: 1 } }
    expect(previewOf(line(event), panel, { door: 'office', t: card })).toEqual({ who: null, icon: 'history', text: 'Sam Sales added a line: Race suit, 1 piece' })
    expect(previewOf(line({ ...event, who: { name: 'Otto Owner', you: true } }), panel, { door: 'office', t: card }).text).toBe('You added a line: Race suit, 1 piece')
  })
  it('portal: "Bianca Brand added Sam Sales" with the people icon; who null → the side', () => {
    const added = { key: 'quiet.personAdded', args: { by: 'CUSTOMER' }, count: 1, who: { name: 'Bianca Brand', you: false }, whom: { name: 'Sam Sales', you: false, hidden: false } }
    expect(previewOf(line(added), panel, { door: 'portal', t: partner })).toEqual({ who: null, icon: 'users', text: 'Bianca Brand added Sam Sales' })
    expect(previewOf(line({ ...added, who: null, args: { by: 'FACTORY' } }), panel, { door: 'portal', t: partner }).text).toBe('The factory added Sam Sales')
  })
  it('no quiet words given (an older host): the stored words as before; never a key', () => {
    expect(previewOf(line({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: null }), panel)).toEqual({ who: null, icon: 'history', text: 'A line was added.' })
  })
})
