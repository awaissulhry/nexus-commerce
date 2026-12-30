import { describe, expect, it } from 'vitest'
import { OPTION_NOT_PICKED, optionToPickCheck, type OptionQuestion } from './option-picks'

const lining: OptionQuestion = { lineId: 'a', seq: 2, groupId: 'g', group: { en: 'Lining', it: 'Fodera' }, atLeast: 1, values: [{ id: 'v', name: { en: 'Made-up mesh', it: 'Rete inventata' } }] }

describe('a product that wants a choice first', () => {
  it('nothing is asked where every product has what it wants', () => expect(optionToPickCheck([])).toBeNull())
  it('is a stop that nobody passes, with the line and the choice in both languages', () => {
    expect(optionToPickCheck([lining, { ...lining, seq: 3, atLeast: 2 }])).toEqual({
      code: OPTION_NOT_PICKED,
      words: 'Line 2: choose one of “Lining”. Line 3: choose at least 2 of “Lining”.',
      said: { en: 'Line 2: choose one of “Lining”. Line 3: choose at least 2 of “Lining”.', it: 'Riga 2: scegli uno di “Fodera”. Riga 3: scegli almeno 2 di “Fodera”.' },
      overridable: false,
    })
  })
})
