import { describe, expect, it } from 'vitest'
import { secondNameOf } from './card-names'

/** What stands under the short name of a department on a basket card. */
describe('secondNameOf', () => {
  const cutting = { shortName: 'Cutting', nameI18n: { en: 'Cutting', it: 'Taglio', ur: 'کٹنگ' } }
  it('only a language that is on; Urdu before Italian; never two', () => {
    expect(secondNameOf(cutting, ['it', 'en', 'ur'])).toEqual({ nameUr: 'کٹنگ', nameIt: null })
    expect(secondNameOf(cutting, ['it', 'en'])).toEqual({ nameUr: null, nameIt: 'Taglio' })
    expect(secondNameOf(cutting, ['en'])).toEqual({ nameUr: null, nameIt: null })
    expect(secondNameOf(cutting, [])).toEqual({ nameUr: null, nameIt: null })
  })
  it('a factory that calls it by its Italian name reads it once; no names, or an empty one, is none', () => {
    expect(secondNameOf({ shortName: 'taglio', nameI18n: { it: 'Taglio ' } }, ['it'])).toEqual({ nameUr: null, nameIt: null })
    expect(secondNameOf({ shortName: 'Cutting', nameI18n: null }, ['it', 'ur'])).toEqual({ nameUr: null, nameIt: null })
    expect(secondNameOf({ shortName: 'Cutting', nameI18n: { ur: ' ', it: 'Taglio' } }, ['it', 'ur'])).toEqual({ nameUr: null, nameIt: 'Taglio' })
  })
})
