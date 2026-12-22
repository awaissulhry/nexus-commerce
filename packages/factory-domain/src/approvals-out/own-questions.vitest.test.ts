import { describe, expect, it } from 'vitest'
import { priceQuestion } from '../sales/order-price/rules'
import { twoLanguages } from '../threads/two-languages'
import { questionIn, revisedQuestion } from './own-questions'

describe('a question the app wrote itself is read in the reader’s language', () => {
  it('our price, and a changed order, both ways', () => {
    for (const [from, to] of [['it', 'en'], ['en', 'it'], ['en', 'en']] as const) {
      expect(questionIn(priceQuestion(from), to)).toBe(priceQuestion(to))
      expect(questionIn(revisedQuestion(12, from), to)).toBe(revisedQuestion(12, to))
    }
  })
  it('a question kept in both languages (a design), each reader’s own', () => {
    const kept = twoLanguages({ it: 'Vi piace il disegno?', en: 'Do you like the design?' })
    expect([questionIn(kept, 'it'), questionIn(kept, 'en')]).toEqual(['Vi piace il disegno?', 'Do you like the design?'])
  })
  it('what a person typed stays as it was typed, also when it only starts like one of ours', () => {
    expect(questionIn('Vi piace questo colore?', 'en')).toBe('Vi piace questo colore?')
    expect(questionIn(`${revisedQuestion(3, 'it')} E il colore?`, 'en')).toBe(`${revisedQuestion(3, 'it')} E il colore?`)
  })
})
