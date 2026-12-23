import { describe, expect, it } from 'vitest'
import { tickPasses } from '../../core/overrides'
import { untoldProblems, type Untold } from './untold'

/** What a press with no window asks in place of the print's window. Names are made up. */
const facts = (over: Partial<Untold> = {}): Untold => ({ design: { waits: false, before: false }, leathers: [], riders: [], ...over })

describe('what the window of the print would have said', () => {
  it('nothing to say: nothing is asked', () => {
    expect(untoldProblems(facts())).toEqual([])
  })

  it('the design, the leather and whose measures: each once, with a tick, in both languages', () => {
    const asked = untoldProblems(facts({
      design: { waits: true, before: true },
      leathers: [{ name: { en: 'Cowhide', it: 'Pelle bovina' }, cut: ['Kangaroo 1.0 mm'], lines: [1, 3] }, { name: { en: 'Goat', it: 'Capra' }, cut: [], lines: [2] }],
      riders: [{ line: 4, name: 'Made-up Rider' }],
    }))
    expect(asked.map((ask) => ask.code)).toEqual(['DESIGN_WAITS', 'DESIGN_BEFORE', 'LEATHER_NOT_FOLLOWED', 'MADE_FOR'])
    expect(asked.every((ask) => ask.override === ask.code && tickPasses(ask.code) && ask.said!.it.length > 10)).toBe(true)
    expect(asked[2]!.said).toEqual({
      en: 'Line 1, 3: ordered in Cowhide, cut in Kangaroo 1.0 mm. Line 2: ordered in Goat, and its list of materials does not have it.',
      it: 'Riga 1, 3: ordinato in Pelle bovina, si taglia Kangaroo 1.0 mm. Riga 2: ordinato in Capra, e la sua lista dei materiali non ce l’ha.',
    })
    expect(asked[3]!.said!.en).toBe('Line 4 is cut to the measures of Made-up Rider.')
  })

  it('who may not see whose measures they are is not told a name, only whom to ask', () => {
    const [ask] = untoldProblems(facts({ riders: [{ line: 4, name: null }] }))
    expect(ask!.said!.en).toBe('Line 4 is cut to the measures of one person. You may not see whose: ask Sales if they are the right ones.')
  })
})
