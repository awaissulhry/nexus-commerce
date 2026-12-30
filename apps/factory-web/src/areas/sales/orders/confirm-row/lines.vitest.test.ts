import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { DRAFT_NS, DraftDoorProvider } from '../../../../lib/order-draft/words'
import type { StyleDetail } from '../../inquiries/api'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { entriesNowOf, kindOptionsOf, NOTHING_TYPED, withMake, withStyle, type LineAsk, type LineEntry, type LinesEntry } from './model'
import { ConfirmLines, type ConfirmLinesModel, type ConfirmLineView } from './view/ConfirmLines'

/** Session 2 PR 4 (D3, D7; design 4w) — the ONE part that asks a line, as it is drawn: who sees what, and what a refusal says where. */
const ask = (id: string, over: Partial<LineAsk> = {}): LineAsk => ({ id, seq: null, words: 'Lanyards with our logo', kind: null, style: null, colourwayId: null, colourText: 'Red', close: [], madeToMeasure: false, size: null, pieces: 100, run: [], people: null, sizesMayFollow: false, ready: false, mayChange: true, ...over })
const line = (one: LineAsk, over: Partial<ConfirmLineView> = {}): ConfirmLineView => ({ ask: one, title: `Title ${one.id}`, name: `Row ${one.id}`, asked: null, files: [], goesTo: null, note: null, choices: null, priceNow: null, ...over })
const flow = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][ORDER_FLOW_NS] ?? {})
const SUIT = { id: 's-1', code: 'SUIT-1', name: 'Race suit 27', sizes: ['48', '50'], status: 'ACTIVE', brand: { id: 'p-1' }, colourways: [{ id: 'c-1', code: 'BLK', name: 'Black', status: 'ACTIVE', offeredSizes: ['48', '50'] }] } as StyleDetail

function draw(lines: readonly ConfirmLineView[], over: Partial<ConfirmLinesModel> & { readonly mayMake?: boolean; readonly typed?: Record<string, Partial<LineEntry>> } = {}, locale: Locale = 'en'): string {
  const { mayMake = true, typed = {}, ...model } = over
  const asks = lines.map((entry) => entry.ask)
  const start = entriesNowOf(asks, mayMake, NOTHING_TYPED)
  const entries: LinesEntry = { ...start, lines: Object.fromEntries(Object.entries(start.lines).map(([id, entry]) => [id, { ...entry, ...typed[id] }])) }
  const facts = { mayMake, details: { 's-1': SUIT }, kinds: kindOptionsOf([], (kind) => flow(locale)(`cr.kinds.${kind}`), locale) }
  const part = createElement(ConfirmLines, { model: { lines, entries, facts, unread: [], styles: [{ id: 's-1', code: 'SUIT-1', name: 'Race suit 27', own: true }, { id: 's-2', code: 'TEE-1', name: 'Team T-shirt', own: false }], customer: 'Seed Racing', seesPrices: false, currency: 'EUR', why: [], ...model } })
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DRAFT_NS, ORDER_FLOW_NS, 'ds-words']) }, createElement(DraftDoorProvider, { door: 'office' as const }, part))).replaceAll('&quot;', '"').replaceAll('&#x27;', "'")
}

describe('a line without a product', () => {
  const guess = { styleId: 's-9', code: 'SR-9', name: 'Lanyard printed', same: false }
  it('"Make it a new product for <customer>" with its name and kind, or an existing one: "did you mean …?"', () => {
    const drawn = draw([line(ask('1', { close: [guess] }))])
    expect(drawn).toContain('Make it a new product for Seed Racing')
    expect(drawn).toContain('did you mean Lanyard printed?')
    expect(drawn).toContain('value="Lanyards with our logo"')
    expect(drawn).toContain('Choose its kind')
    expect(drawn).toContain('value="Red"') // its colour, in the customer's words
    expect(draw([line(ask('1', { kind: 'suit' }))])).toContain('PPE category II: print waits for its certificate')
  })
  it('the same words as an existing one: that one is picked, offered first under "Did you mean"', () => {
    const drawn = draw([line(ask('1', { close: [{ ...guess, same: true }] }))])
    expect(drawn).toMatch(/<optgroup label="Did you mean"><option value="s-9" selected="">SR-9 · Lanyard printed/)
    expect(drawn).toContain('<optgroup label="Made for Seed Racing">')
    expect(drawn).toContain('<optgroup label="The factory’s range">')
  })
  it('equal words are one new product: the second line says so and asks no name', () => {
    const drawn = draw([line(ask('1')), line(ask('2'))])
    expect(drawn).toContain('The same new product as Row 1')
    expect(drawn.match(/Choose its kind/g)).toHaveLength(1)
  })
  it('without the products right: no new product, the ones that are there, and who can make one', () => {
    const drawn = draw([line(ask('1', { close: [guess] }))], { mayMake: false })
    expect(drawn).not.toContain('Make it a new product')
    expect(drawn).toContain('A new product is made by a person who manages the products.')
    expect(drawn).toContain('SR-9 · Lanyard printed')
  })
})

describe('its colour (D7)', () => {
  const suit = ask('1', { words: null, style: { id: 's-1', code: 'SUIT-1', name: 'Race suit 27' } })
  it('words the product does not have are added to it, picked by themselves; without the right one that is there is picked', () => {
    expect(draw([line(suit)])).toContain('<option value="words" selected="">Add colour “Red” to Race suit 27</option>')
    const without = draw([line(suit)], { mayMake: false })
    expect(without).not.toContain('Add colour')
    expect(without).toContain('Asked: “Red”. Race suit 27 does not have it: pick one that is there. A person who manages the products can add it.')
  })
  it('another product asks its colour anew; the first of close words is taken with "An existing product"', () => {
    const close = [{ styleId: 's-9', code: 'SR-9', name: 'Lanyard printed', same: false }]
    const entry = entriesNowOf([ask('1', { close })], true, NOTHING_TYPED).lines['1']!
    expect(withMake({ ...entry, colour: { by: 'WORDS', words: 'Blue' } }, ask('1', { close }), 'OLD')).toMatchObject({ make: 'OLD', styleId: 's-9', colour: null })
    expect(withStyle({ ...entry, colour: { by: 'ID', id: 'c-1' } }, 's-2')).toMatchObject({ styleId: 's-2', colour: null })
  })
})

describe('what the line brings with it', () => {
  it('its files, its own address, its note and what was picked for it are said', () => {
    const drawn = draw([line(ask('1'), { files: ['logo.pdf', null], goesTo: 'Box 12', note: 'Logo on the back', choices: 'Leather: Kangaroo' })])
    for (const words of ['2 files: logo.pdf', 'Goes to Box 12', 'Note: Logo on the back', 'Leather: Kangaroo']) expect(drawn).toContain(words)
  })
  it('the money wall: no price, no word of it and no empty place without the price right', () => {
    const priced = draw([line(ask('1'), { priceNow: '€ 1.20' })], { seesPrices: true })
    expect(priced).toContain('Factory price')
    expect(priced).toContain('Empty: € 1.20 stays.')
    expect(draw([line(ask('1'))])).not.toMatch(/price|€/i)
  })
  it('a private customer: the price is without VAT, and the field says what they pay, of the price of now and of the one typed; a business reads nothing of it', () => {
    const own = [line(ask('1'), { priceNow: '€ 400', priceNet: '400' })]
    expect(draw(own, { seesPrices: true, vatOnTop: '22.00' }, 'it')).toContain('Vuoto: resta € 400. Senza IVA: il cliente paga 488\u00a0€.')
    expect(draw(own, { seesPrices: true, vatOnTop: '22.00', typed: { '1': { unitPrice: '450' } } }, 'it')).toContain('Senza IVA: il cliente paga 549\u00a0€.')
    expect(draw([line(ask('1'))], { seesPrices: true, vatOnTop: '22.00' }, 'it')).toContain('Senza IVA: il cliente la paga in più.')
    expect(draw(own, { seesPrices: true, vatOnTop: null }, 'it')).not.toContain('IVA')
    expect(draw(own, { vatOnTop: '22.00' }, 'it')).not.toMatch(/IVA|€/)
  })
  it('a whole line asks nothing: not drawn, but for its price, its files, or why it was refused', () => {
    const whole = line(ask('1', { ready: true, style: { id: 's-1', code: 'SUIT-1', name: 'Race suit 27' }, colourwayId: 'c-1', size: '48', pieces: 2 }))
    expect(draw([whole])).toBe('<div class="fw-cr"></div>')
    expect(draw([whole], { seesPrices: true })).toContain('Factory price')
    expect(draw([{ ...whole, files: ['a.pdf'] }])).toContain('1 file: a.pdf')
    expect(draw([whole], { why: [{ lineId: '1', why: { key: 'cr.why.archived', params: { style: 'SUIT-1' } } }] })).toContain('SUIT-1 is archived.')
  })
})

describe('what is typed stays when the lines are read again', () => {
  it('a line that arrives starts by itself, one answered meanwhile is gone', () => {
    const typed = { lines: { '1': { ...entriesNowOf([ask('1')], true, NOTHING_TYPED).lines['1']!, pieces: '7' }, gone: entriesNowOf([ask('gone')], true, NOTHING_TYPED).lines.gone! }, products: {} }
    const now = entriesNowOf([ask('1'), ask('2')], true, typed)
    expect(Object.keys(now.lines)).toEqual(['1', '2'])
    expect([now.lines['1']!.pieces, now.lines['2']!.pieces]).toEqual(['7', '100'])
  })
})

describe('its words', () => {
  it('every one the part, its model and its refusals say is in both languages, with the same names in it', () => {
    const sources = ['./view/ConfirmLines.tsx', './why.ts', './use-lines.ts', '../draft/view/ConfirmOrderWindowView.tsx'].map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
    const said = [...sources.matchAll(/'(cr\.[A-Za-z.]+)'/g)].map((found) => found[1]!)
    const built = [...['product', 'colour', 'name', 'kind', 'size', 'pieces', 'run', 'price'].map((need) => `cr.need.${need}`), ...['suit', 'jacket', 'gloves', 'hoodie', 'tee', 'molded', 'goods'].map((kind) => `cr.kinds.${kind}`)]
    const catalogue = (locale: Locale) => Object.entries(CATALOGUE[locale][ORDER_FLOW_NS] ?? {}).filter(([key]) => key.startsWith('cr.'))
    const plain = (key: string) => key.replace(/_(one|other)$/, '')
    for (const locale of LOCALES) {
      const keys = new Set(catalogue(locale).map(([key]) => plain(key)))
      expect([...said, ...built].filter((key) => !keys.has(key)), locale).toEqual([])
      // Nothing that nobody says. `cr.why.*` are built in why.ts from what the server says.
      expect([...keys].filter((key) => !said.includes(key) && !built.includes(key) && !key.startsWith('cr.why.')), locale).toEqual([])
    }
    const names = (locale: Locale) => Object.fromEntries(catalogue(locale).map(([key, words]) => [key, [...String(words).matchAll(/\{(\w+)\}/g)].map((found) => found[1]).sort()]))
    expect(names('it')).toEqual(names('en'))
  })
  it('in Italian too', () => {
    const drawn = draw([line(ask('1'))], {}, 'it')
    expect(drawn).toContain('Fanne un nuovo prodotto per Seed Racing')
    expect(drawn).not.toMatch(/cr\.[a-z]/)
  })
})
