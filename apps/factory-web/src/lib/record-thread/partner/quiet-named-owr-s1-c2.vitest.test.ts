import { describe, expect, it } from 'vitest'
import { QUIET_LINE_KEYS } from '@nexus/factory-domain/threads/quiet-lines'
import { CATALOGUE, createTranslator } from '../../i18n/messages'
import { orgOf } from './model'
import { quietLineOf } from './quiet'

/**
 * owr-s1-c2 (finish audit CHAT row 2 + the walk's W3; prototype chat.js:47 sysLine, core.js:491, ui.js:97 msgFace): the PORTAL's quiet line
 * names who made the change when the read sends their face (`who`) — "You added Sam Sales", "Sam Sales added a line: Race suit No. 8,
 * 1 piece" — else the side; a hidden face is never named. A named factory writer's line reads "Designer · Seed Factory A".
 */
const en = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
const it_ = createTranslator('it', CATALOGUE.it['record-thread-partner'] ?? {})
const LINE = { words: 'Race suit No. 8', pieces: 1 }

describe('owr-s1-c2: the portal quiet line names the person the read names', () => {
  it('"You added Sam Sales" · "Sam Sales added Bianca Brand" (P core.js:491)', () => {
    expect(quietLineOf({ key: 'quiet.personAdded', args: { by: 'CUSTOMER' }, count: 1, who: { name: 'Bianca Brand', you: true }, whom: { name: 'Sam Sales' } }, en)).toBe('You added Sam Sales')
    expect(quietLineOf({ key: 'quiet.personAdded', args: { by: 'FACTORY' }, count: 1, who: { name: 'Sam Sales' }, whom: { name: 'Bianca Brand', you: true } }, en)).toBe('Sam Sales added you')
  })
  it('a line names the line: "Sam Sales added a line: Race suit No. 8, 1 piece" (en + it); the reader\'s own: "You …"', () => {
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: { name: 'Sam Sales' }, line: LINE }, en)).toBe('Sam Sales added a line: Race suit No. 8, 1 piece')
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: { name: 'Sam Sales' }, line: LINE }, it_)).toBe('Sam Sales ha aggiunto una riga: Race suit No. 8, 1 pezzo')
    expect(quietLineOf({ key: 'quiet.lineTakenOut', args: { by: 'CUSTOMER' }, count: 1, who: { name: 'Bianca Brand', you: true }, line: LINE }, en)).toBe('You took out a line: Race suit No. 8, 1 piece')
  })
  it('no face, a hidden face or a face without a name: the side, with the line\'s words', () => {
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: null, line: LINE }, en)).toBe('The factory added a line: Race suit No. 8, 1 piece')
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: { name: 'Otto Owner', hidden: true } }, en)).toBe('The factory added a line')
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: { name: null } }, en)).toBe('The factory added a line')
    expect(quietLineOf({ key: 'quiet.lineChanged', args: { by: 'CUSTOMER' }, count: 1 }, en)).toBe('Your team changed a line')
  })
  it('every key has its named and its "You" sentence in both languages (no key leaks)', () => {
    for (const [t, lang] of [[en, 'en'], [it_, 'it']] as const)
      for (const key of QUIET_LINE_KEYS) {
        const named = quietLineOf({ key, args: { by: 'FACTORY' }, count: 1, who: { name: 'Sam Sales' }, whom: { name: 'Dina Designer' } }, t)!
        const mine = quietLineOf({ key, args: { by: 'CUSTOMER' }, count: 1, who: { name: 'Bianca Brand', you: true }, whom: { name: 'Dina Designer' } }, t)!
        expect(named, `${lang} ${key}`).toMatch(/^Sam Sales /)
        expect(mine, `${lang} ${key}`).toMatch(lang === 'en' ? /^You / : /^Avete /)
        for (const line of [named, mine]) expect(line, `${lang} ${key}`).not.toMatch(/quiet\.|\{who\}|\{whom\}/)
      }
  })
})

describe('owr-s1-c2 (walk W3): a named factory writer\'s line in the portal', () => {
  it('"Designer · Seed Factory A" in the reader\'s language; no role: the company alone', () => {
    expect(orgOf({ en: 'Designer', it: 'Designer' }, 'Seed Factory A', 'en')).toBe('Designer · Seed Factory A')
    expect(orgOf({ en: 'Sales', it: 'Vendite' }, 'Seed Factory A', 'it')).toBe('Vendite · Seed Factory A')
    expect(orgOf(null, 'Seed Factory A', 'en')).toBe('Seed Factory A')
    expect(orgOf({ en: ' ', it: ' ' }, 'Seed Factory A', 'en')).toBe('Seed Factory A')
  })
})
