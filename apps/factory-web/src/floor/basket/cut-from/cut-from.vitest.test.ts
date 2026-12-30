import { createElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LEFT_OUT } from '@nexus/factory-domain/inventory/stock-now/for-work'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { CUT_WHY, type CutFromLine } from './api'
import { BasketDock } from '../dock/BasketDock'
import { CutFrom, CutStop } from './CutFrom'

const LEATHER: CutFromLine = { itemId: 'i-1', itemColourId: 'c-1', name: 'Cow leather 1.2 mm', colour: 'Black', uom: 'FT2', quantity: '30.14', instead: [], given: false, hides: 1, lots: ['LOT-1'], hideCodes: ['H-0001'], places: ['STORE'], why: null }
const plain = (part: ReactNode, locale: 'en' | 'it' | 'ur') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-issue', 'floor-warehouse']) } as never, part))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u2068\u2069]/g, '')
    .replace(/\s+/g, ' ')
const drawn = (materials: readonly CutFromLine[], locale: 'en' | 'it' | 'ur') => plain(createElement(CutFrom, { materials, locale }), locale)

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

  it('the worst of it stands above Start: first what must not be cut; the others are counted', () => {
    const LINING: CutFromLine = { ...LEATHER, itemId: 'i-2', name: 'Lining', colour: null, why: 'NONE_HERE' }
    const stop = (materials: readonly CutFromLine[], locale: 'en' | 'it' | 'ur' = 'en') => plain(createElement(CutStop, { materials, locale }), locale).trim()
    expect(stop([LINING, { ...LEATHER, why: 'ON_HOLD' }])).toBe('Cow leather 1.2 mm, Black · It is on hold: do not cut it. Ask the warehouse. One more below.')
    expect(stop([LINING, LEATHER], 'it')).toBe('Lining · Qui non ce n’è. Dillo al magazzino.')
    expect(stop([LEATHER])).toBe('')
    // The same leather in two colours: which one is on hold.
    expect(stop([{ ...LEATHER, why: 'ON_HOLD' }, { ...LEATHER, itemColourId: 'c-2', colour: 'Red' }])).toMatch(/^Cow leather 1\.2 mm, Black · It is on hold/)
    for (const locale of ['en', 'it', 'ur'] as const) for (const why of CUT_WHY) expect(stop([LINING, LINING, { ...LEATHER, why }], locale)).not.toContain('cutFrom.')
  })
  it('it is said before Start and beside Done, and not where the basket is not worked', () => {
    const beware = createElement(CutStop, { materials: [{ ...LEATHER, why: 'ON_HOLD' }], locale: 'en' })
    const dock = (kind: string) => plain(createElement(BasketDock, { model: { dock: { kind, pause: true, main: 'done', held: false }, next: null, here: null, canAsk: true, busy: false, problem: null, beware } as never, onAction: () => undefined }), 'en')
    expect(dock('start')).toMatch(/do not cut it.*Start/)
    expect(dock('working')).toMatch(/do not cut it.*Done/)
    expect(dock('offRoute')).not.toContain('do not cut it')
  })
})
