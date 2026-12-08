import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { ORDERS_NAMESPACE } from './model'

/**
 * owr-s5-gh-plywords (end-to-end walk E9, P1): #2899 put the lay ⋯ item "Change plies…" on `lays.plies`, a key that also has its
 * count forms (`plies_one`, `plies_other`). The plain key won: the cut order's PLIES, each lay's Plies cell and the printed lay
 * sheet read "Change plies…" instead of the number. The item now has its own key (`lays.changePlies`). Made-up data.
 */
describe('owr-s5-gh-plywords — the plies are a number again', () => {
  it('the count words come back in English and Italian; the menu item keeps its words', () => {
    const en = createTranslator('en', messagesFor('en', [ORDERS_NAMESPACE])[ORDERS_NAMESPACE]!)
    expect(en('lays.plies', { count: 4 })).toBe('4 plies')
    expect(en('lays.plies', { count: 1 })).toBe('1 ply')
    expect(en('lays.changePlies')).toBe('Change plies…')
    const it = createTranslator('it', messagesFor('it', [ORDERS_NAMESPACE])[ORDERS_NAMESPACE]!)
    expect(it('lays.plies', { count: 4 })).not.toMatch(/Cambia/)
    expect(it('lays.plies', { count: 4 })).toContain('4')
    expect(it('lays.changePlies')).toBe('Cambia strati…')
  })

  it('no key of the cut orders words has both a plain form and count forms (the plain one would hide the count)', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, [ORDERS_NAMESPACE])[ORDERS_NAMESPACE]!
      const both = Object.keys(words).filter((key) => /_one$/.test(key)).map((key) => key.replace(/_one$/, '')).filter((base) => base in words)
      expect(both, locale).toEqual([])
    }
  })
})
