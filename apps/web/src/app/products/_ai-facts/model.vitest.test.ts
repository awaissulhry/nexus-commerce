import { describe, expect, it } from 'vitest'
import { choiceOf, costWords, goesOn, keptWords, placeKey, silentWords, sourceWords, spentWords, stopOf, sureOnes, writesOf, yoursWords, type AiLine, type AiLook } from './model'

const line = (more: Partial<AiLine> = {}): AiLine => ({ fact: 'material', label: 'Material', must: false, was: '', value: 'Pelle', english: null, read: 'in vera pelle', note: null, options: null, open: true, max: null, ...more })

describe('AI fills the facts', () => {
  it('🔴 the cost is said before the press, never smaller than it is, and never made up', () => {
    expect([costWords(0.2), costWords(1), costWords(2.1), costWords(120), costWords(null)]).toEqual(['It costs less than 1 cent', 'It costs at most 1 cent', 'It costs at most 3 cents', 'It costs at most €1.20', 'Nexus does not know the price of this AI model'])
    expect([spentWords(0.4), spentWords(2.2), spentWords(null)]).toEqual(['It cost less than 1 cent.', 'It cost about 2 cents.', ''])
  })
  it('🔴 after the category Nexus asks on by itself only for the money the page had told', () => {
    const now = (facts: number, cents: number | null) => ({ which: 'MUST' as const, filled: false, facts, cents })
    expect([goesOn(2, now(5, 2)), goesOn(2, now(5, 2.1)), goesOn(null, now(5, 1)), goesOn(2, now(5, null)), goesOn(2, now(0, 0))]).toEqual([true, false, false, false, false])
  })
  it('🔴 one box ticks only empty facts that the product says itself; a guess and a filled fact are ticked alone', () => {
    const lines = [line(), line({ fact: 'guess', read: null }), line({ fact: 'filled', was: 'Lana' }), line({ fact: 'pick', value: '', note: 'pick one', options: [{ value: 'a', label: 'A' }] }), line({ fact: 'long', max: 3, note: 'Too long: 5 of 3 letters' })]
    expect(sureOnes(lines)).toEqual(['material'])
    expect(lines.map((l) => stopOf(l, {}))).toEqual([null, null, null, 'Pick a word first', 'Too long: 5 of 3 letters'])
    expect(writesOf(lines, new Set(lines.map((l) => l.fact)), { pick: 'a', guess: '  ' })).toEqual([{ fact: 'material', value: 'Pelle', was: '' }, { fact: 'filled', value: 'Pelle', was: 'Lana' }, { fact: 'pick', value: 'a', was: '' }])
    expect(stopOf(line({ was: 'Pelle' }), {})).toBe('The same stands there')
  })
  it('🔴 each line says where it comes from', () => {
    expect(sourceWords(line(), {})).toEqual({ words: 'The product says: “in vera pelle”', sure: true })
    expect(sourceWords(line({ read: null }), {})).toMatchObject({ sure: false, words: expect.stringContaining('The product does not say it') })
    expect(sourceWords(line({ read: null }), { material: 'Cotone' })).toEqual({ words: 'You changed it', sure: true })
  })
  it('names what is missing in one sentence', () => {
    expect([silentWords([]), silentWords(['Season', 'Fit'])]).toEqual([null, 'The product does not say: Season, Fit.'])
    expect(silentWords(Array.from({ length: 14 }, (_, i) => `F${i}`))).toMatch(/F11 and 2 more\.$/)
    expect(yoursWords(['Dangerous goods'])).toMatch(/^Only you can say this: Dangerous goods\./)
    expect([keptWords(0), keptWords(1)?.said, keptWords(2)?.said]).toEqual([null, '1 value was changed since. It stays, the rest is as it was.', '2 values were changed since. They stay, the rest is as it was.'])
    expect([placeKey({ channel: 'EBAY', market: 'IT' }), placeKey({ channel: 'EBAY', market: 'IT', accountId: 'a' })]).toEqual(['EBAY:IT', 'EBAY:IT@a'])
    expect(choiceOf({ choices: [] } as unknown as AiLook, 'ALL', true)).toEqual({ which: 'ALL', filled: true, facts: 0, cents: null })
  })
})
