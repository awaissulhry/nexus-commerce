import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { CUT_WHY, type CutFromLine } from './api'
import { CutFrom } from './CutFrom'

const LEATHER: CutFromLine = { itemId: 'i-1', itemColourId: 'c-1', name: 'Cow leather 1.2 mm', colour: 'Black', uom: 'FT2', quantity: '30.14', instead: [], given: false, hides: 1, lots: ['LOT-1'], hideCodes: ['H-0001'], places: ['STORE'], why: null }
const drawn = (materials: readonly CutFromLine[], locale: 'en' | 'it' | 'ur') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-issue', 'floor-warehouse']) } as never, createElement(CutFrom, { materials, locale })))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u2068\u2069]/g, '')
    .replace(/\s+/g, ' ')

describe('what a basket is cut from', () => {
  it('names the material, how much, the lot, the hide and the shelf', () => {
    const words = drawn([LEATHER], 'en')
    for (const word of ['What it is cut from', 'Cow leather 1.2 mm, Black', '30.14 ft², 1 hide', 'Lot LOT-1', 'Hide H-0001', 'STORE']) expect(words).toContain(word)
    expect(drawn([LEATHER], 'it')).toContain('30,14 ft², 1 pelle')
  })
  it('another leather is cut in its place: it says which', () => {
    const words = drawn([{ ...LEATHER, hides: 0, lots: [], hideCodes: [], places: [], instead: ['Goat leather 1.0 mm, Black'] }], 'it')
    expect(words).toContain('Al suo posto si taglia: Goat leather 1.0 mm, Black')
    expect(words).not.toContain('Lotto')
  })
  it('given already: its lot, and no shelf to walk to', () => {
    const words = drawn([{ ...LEATHER, given: true, hides: 0, places: [] }], 'it')
    expect(words).toContain('Già data a questo lavoro')
    expect(words).toContain('Lotto LOT-1')
    expect(words).not.toContain('STORE')
  })
  it('where no lot can be named, it says why and who knows, in every language of the floor', () => {
    expect([...CUT_WHY]).toEqual([...LEFT_OUT])
    for (const locale of ['en', 'it', 'ur'] as const)
      for (const why of CUT_WHY) {
        const words = drawn([{ ...LEATHER, why, lots: [], hideCodes: [], places: [] }], locale)
        expect(words, `${locale} ${why}`).not.toContain('cutFrom.')
        expect(words).not.toContain('LOT-1')
      }
  })
  it('nothing to cut draws nothing', () => expect(drawn([], 'en').trim()).toBe(''))
})
