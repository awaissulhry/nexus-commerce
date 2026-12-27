/** The word list in its new build (25 December 2026): the right language for each market, both kinds of words, and the way back. */
import { describe, expect, it } from 'vitest'
import { backOf, bodyOf, formOf, languageOf, languagesOf, MARKET_CHOICES, NEW_WORD, rightLanguage, whyHeld, wordsShown, type WordRow } from './wordsModel'

const say: WordRow = { id: 'w1', brand: null, marketplace: 'IT', language: 'it', preferred: 'Giacca', avoid: ['Giubbotto', 'Bomber'], context: 'motorcycle jacket', kind: 'USE', english: 'Jacket' }
const never: WordRow = { id: 'w2', brand: 'Rivano', marketplace: 'DE', language: 'de', preferred: 'robust', avoid: ['unzerstörbar'], context: 'Nobody can prove it', kind: 'AVOID', english: 'indestructible' }

describe('the language of a word', () => {
  it('is the one buyers of the market read, never the letters of the market', () => {
    expect(['UK', 'US', 'SE', 'MX', 'AT', 'IT'].map(languageOf)).toEqual(['en', 'en', 'sv', 'es', 'de', 'it'])
    for (const { value } of MARKET_CHOICES) expect([value, rightLanguage({ marketplace: value, language: languageOf(value) })]).toEqual([value, null])
  })
  it('an old word with "uk" or "se" is found, with the language it should have; a chosen language stays', () => {
    expect(rightLanguage({ marketplace: 'UK', language: 'uk' })).toBe('en')
    expect(rightLanguage({ marketplace: 'SE', language: 'se' })).toBe('sv')
    expect(rightLanguage({ marketplace: 'DE', language: 'en' })).toBeNull()
    expect(formOf({ ...say, marketplace: 'UK', language: 'uk' }).language).toBe('en')
  })
})
describe('the two kinds of words', () => {
  it('go into the form and out again as they were', () => {
    for (const row of [say, never]) expect(bodyOf(formOf(row))).toEqual(backOf(row))
  })
  it('a word is never told to avoid itself, and each other word stands once', () => {
    expect(bodyOf({ ...NEW_WORD, word: 'Giacca', not: 'giacca, Bomber, Bomber' }).avoid).toEqual(['Bomber'])
    expect(bodyOf({ ...NEW_WORD, kind: 'AVOID', word: 'top, best', instead: '' })).toMatchObject({ kind: 'AVOID', preferred: '', avoid: ['top', 'best'], brand: null })
  })
  it('a row from before the kinds is a word to use', () => {
    expect(formOf({ ...say, kind: undefined }).kind).toBe('USE')
    expect(whyHeld(NEW_WORD)).toBe('Write the word first.')
    // A press without a change sends nothing; a word under a language that does not exist is repaired by Save alone.
    for (const row of [say, never]) expect([whyHeld(formOf(row), row), whyHeld({ ...formOf(row), why: 'another' }, row)]).toEqual(['Nothing is changed yet.', null])
  })
})
describe('the list', () => {
  it('finds in every field, and by language', () => {
    expect(wordsShown([say, never], { search: 'jacket', language: null })).toEqual([say])
    expect(wordsShown([say, never], { search: 'rivano', language: null })).toEqual([never])
    expect(wordsShown([say, never], { search: '', language: 'de' })).toEqual([never])
    expect(languagesOf([say, never, { ...say, id: 'w3' }])).toEqual([{ language: 'it', count: 2 }, { language: 'de', count: 1 }])
  })
})
