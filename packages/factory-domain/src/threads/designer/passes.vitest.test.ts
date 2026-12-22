import { describe, expect, it } from 'vitest'
import { contactChoiceProblems, contactStepFor, type ContactChoice } from './contact'
import { hasTwoLanguages, inLanguage, twoLanguages } from '../two-languages'
import { contactLine, designSentLine, mayHandOver, mayUndoPass, PASS_UNDO_MS, PASS_WORDS } from './passes'

/** The steps of a designer's contact with a customer, and what may go through the office at each (pure). */

const P1 = 'party-1'
const contacts = [
  { partyId: P1, records: ['order-1', 'request-1'], step: 'NONE' as const },
  { partyId: P1, records: null, step: 'WRITE' as const },
  { partyId: 'party-2', records: ['order-9'], step: 'PASS' as const },
]

describe('the step that counts', () => {
  it('the order\'s own contact wins over the one for all orders; the sent order it came from is the same order', () => {
    expect(contactStepFor({ contacts }, P1, 'order-1')).toBe('NONE')
    expect(contactStepFor({ contacts }, P1, 'request-1')).toBe('NONE')
    expect(contactStepFor({ contacts }, P1, 'order-2')).toBe('WRITE')
  })

  it('never crosses to another customer, and fails closed', () => {
    expect(contactStepFor({ contacts }, 'party-2', 'order-2')).toBe('NONE')
    expect(contactStepFor({ contacts }, 'party-3', 'order-9')).toBe('NONE')
    expect(contactStepFor({ contacts }, null, 'order-9')).toBe('NONE')
    expect(contactStepFor({ contacts: [contacts[2]!] }, 'party-2', null)).toBe('NONE')
    expect(contactStepFor({}, P1, 'order-1')).toBe('NONE')
  })
})

describe('a pick of the menu', () => {
  const pick = (changes: Partial<ContactChoice>): ContactChoice => ({ step: 'PASS', all: false, until: 'NO_END', untilDay: null, ...changes })
  const paths = (choice: ContactChoice) => contactChoiceProblems(choice, '2026-12-22').map((problem) => problem.path)

  it('a day needs its day, today at the earliest; the design\'s end is one order\'s', () => {
    expect(paths(pick({}))).toEqual([])
    expect(paths(pick({ until: 'DESIGN_APPROVED' }))).toEqual([])
    expect(paths(pick({ until: 'DESIGN_APPROVED', all: true }))).toEqual(['body/until'])
    expect(paths(pick({ until: 'DAY' }))).toEqual(['body/untilDay'])
    expect(paths(pick({ until: 'DAY', untilDay: '2026-12-21' }))).toEqual(['body/untilDay'])
    expect(paths(pick({ until: 'DAY', untilDay: '2026-12-22' }))).toEqual([])
    expect(paths(pick({ untilDay: '2026-12-22' }))).toEqual(['body/untilDay'])
    // "No contact" needs no end.
    expect(paths(pick({ step: 'NONE', until: 'DAY' }))).toEqual([])
  })
})

describe('what may be handed over', () => {
  it('words only where the office passes them on; a design and the wish to write until the designer writes themself; never a word of the customer', () => {
    expect((['NONE', 'PASS', 'WRITE'] as const).map((step) => mayHandOver('MESSAGE', step))).toEqual([false, true, false])
    for (const kind of ['ASK', 'DESIGN'] as const) expect((['NONE', 'PASS', 'WRITE'] as const).map((step) => mayHandOver(kind, step))).toEqual([true, true, false])
    for (const step of ['NONE', 'PASS', 'WRITE'] as const) expect(mayHandOver('SHOWN', step)).toBe(false)
  })
})

describe('the office takes its press back', () => {
  const now = new Date('2026-12-22T10:00:00.000Z')
  const just = new Date(now.getTime() - 5_000)
  const long = new Date(now.getTime() - PASS_UNDO_MS - 1)

  it('a message sent or a no, for ten minutes; a word passed on at any time; a design goes back with its approval alone', () => {
    expect(mayUndoPass({ kind: 'MESSAGE', state: 'SENT', movedAt: just }, now)).toBe(true)
    expect(mayUndoPass({ kind: 'MESSAGE', state: 'SENT', movedAt: long }, now)).toBe(false)
    for (const kind of ['MESSAGE', 'ASK', 'DESIGN'] as const) expect(mayUndoPass({ kind, state: 'DECLINED', movedAt: just }, now)).toBe(true)
    expect(mayUndoPass({ kind: 'DESIGN', state: 'SENT', movedAt: just }, now)).toBe(false)
    expect(mayUndoPass({ kind: 'SHOWN', state: 'SENT', movedAt: null }, now)).toBe(true)
    for (const state of ['WAITS', 'TAKEN_BACK'] as const) expect(mayUndoPass({ kind: 'MESSAGE', state, movedAt: just }, now)).toBe(false)
  })
})

describe('the words', () => {
  it('one short line for a pick: who, whose, what, until when — each reader in their own language, and no customer is named', () => {
    const read = (line: string) => [inLanguage(line, 'en'), inLanguage(line, 'it')]
    expect(read(contactLine('Sam Sales', 'Dina Designer', { step: 'PASS', until: 'DESIGN_APPROVED', untilDay: null }))).toEqual(['Sam: Dina writes, the office sends, until the approval', 'Sam: Dina scrive, l’ufficio invia, fino all’approvazione'])
    expect(read(contactLine('Sam Sales', 'Dina Designer', { step: 'WRITE', until: 'DAY', untilDay: '2026-12-08' }))).toEqual(['Sam: Dina may write to the customer, until 8 Dec', 'Sam: Dina può scrivere al cliente, fino al 8 dic'])
    expect(read(contactLine('Sam Sales', 'Dina Designer', { step: 'NONE', until: 'NO_END', untilDay: null }))).toEqual(['Sam: Dina has no contact with the customer', 'Sam: Dina non ha contatto con il cliente'])
    expect(read(contactLine(null, 'Dina Designer', { step: 'NONE', until: 'NO_END', untilDay: null }))[0]).toBe('Design approved: Dina has no contact with the customer now')
    expect(read(designSentLine('Dina Designer'))).toEqual(['Dina sent the design to the customer', 'Dina ha mandato la grafica al cliente'])
  })

  it('a text somebody typed is never cut: only the app’s own mark parts two languages', () => {
    for (const typed of ['blue · red', 'a · b · c', '']) expect([inLanguage(typed, 'en'), inLanguage(typed, 'it'), hasTwoLanguages(typed)]).toEqual([typed, typed, false])
    expect(hasTwoLanguages(twoLanguages({ it: 'sì · no', en: 'yes · no' }))).toBe(true)
    expect(inLanguage(twoLanguages({ it: 'sì · no', en: 'yes · no' }), 'it')).toBe('sì · no')
  })

  it('every refusal has both languages', () => {
    for (const words of Object.values(PASS_WORDS)) for (const locale of ['en', 'it'] as const) expect(words[locale].length).toBeGreaterThan(10)
  })
})
