import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgreedSheet } from '../../../../lib/agreed-grid/schema'
import { SIZE_ON_LINE_ONLY, sizeOnLineOnlyWords } from '@nexus/factory-domain/sales/other-products/custom-size'
import { ApiError } from '../../../../lib/api/errors'
import { LOCALES, type Locale } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { DRAFT_NS, DraftDoorProvider } from '../../../../lib/order-draft/words'
import type { Order } from '../api'
import { flowWordsFor, ORDER_FLOW_NS } from '../record/flow-words'
import { entriesNowOf, kindOptionsOf, needsOf, NOTHING_TYPED, type LineEntry, type LineFacts, type LinesEntry } from './model'
import { keepOf, newLinesAsked, newLinesBodyOf, newLinesProblemOf, newLinesSaid, newLinesWhyOf, newTotalOf, waitingOf } from './new-lines'
import type { NewLine } from './new-lines-api'
import { ConfirmNewLinesView, type NewLinesModel } from './view/ConfirmNewLinesView'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const { createElement: e } = await import('react')
  const Modal = ({ open, title, footer, children }: Record<string, never>) => (open ? e('div', { role: 'dialog' }, title, children, footer) : null)
  return { ...actual, Modal }
})

/** Session 2 PR 4 (O1, D3, D6, D7; design 4w) — new lines a customer asked for after Confirm: what their window asks, sends and says. */
const f = flowWordsFor('en', 'office')
const SUIT = { id: 's-1', code: 'SUIT-1', name: 'Race suit 27' }
const newLine = (id: string, over: Partial<NewLine> = {}): NewLine =>
  ({ id, version: 3, kind: 'OTHER', status: 'ASKED', style: null, colourway: null, description: 'Lanyards with our logo', garmentType: null, colourText: 'red', size: null, madeToMeasure: false, pieces: 100, choices: null, note: null, shipTo: null, files: [], filesCount: 0, missing: [], createdAt: '2026-12-17T13:20:00.000Z', askedBy: 'Bianca Brand', madeAs: null, productKind: 'goods', close: [], ...over }) as unknown as NewLine
const whole = (id: string, over: Partial<NewLine> = {}): NewLine => newLine(id, { style: SUIT, colourway: { id: 'c-1', code: 'RED', name: 'Red' }, colourText: null, description: null, productKind: null, size: '48', pieces: 2, ...over } as Partial<NewLine>)
const FACTS: LineFacts = { mayMake: true, details: {}, kinds: kindOptionsOf([], (kind) => f(`cr.kinds.${kind}`), 'en') }
const typedOn = (lines: readonly NewLine[], typed: Record<string, Partial<LineEntry>> = {}): LinesEntry => {
  const start = entriesNowOf(newLinesAsked(lines), true, NOTHING_TYPED)
  return { ...start, lines: Object.fromEntries(Object.entries(start.lines).map(([id, entry]) => [id, { ...entry, ...typed[id] }])) }
}
const bodyOf = (lines: readonly NewLine[], typed: Record<string, Partial<LineEntry>> = {}, seesPrices = true) => newLinesBodyOf(lines, newLinesAsked(lines), typedOn(lines, typed), FACTS, seesPrices)
const ORDER = { lines: [], number: 'SEED-SO-0112', currency: 'EUR', priceBasis: 'NET', netAmount: 369_000, vatAmount: 0 } as Pick<Order, 'number' | 'currency' | 'netAmount' | 'vatAmount' | 'priceBasis' | 'lines'>

describe('what the window asks', () => {
  it('only the lines it was opened for that still wait', () => {
    expect(waitingOf([newLine('1'), newLine('2', { status: 'CONFIRMED' }), newLine('3')], ['1', '2']).map((line) => line.id)).toEqual(['1'])
  })
  it('one line shows every field; of many, a line that says everything stays closed', () => {
    expect(newLinesAsked([whole('1')])[0]!.ready).toBe(false)
    expect(newLinesAsked([whole('1'), newLine('2')]).map((line) => line.ready)).toEqual([true, false])
    expect(newLinesAsked([whole('1', { size: null }), newLine('2')])[0]!.ready).toBe(false)
  })
  it('a line without a colour holds nothing; one without pieces does', () => {
    const lines = [newLine('1', { colourText: null })]
    expect(needsOf(newLinesAsked(lines)[0]!, typedOn(lines), FACTS)).toEqual([])
    const none = [newLine('1', { pieces: null })]
    expect(needsOf(newLinesAsked(none)[0]!, typedOn(none), FACTS)).toEqual(['pieces'])
  })
  it('who asked it and when, in their own words; the size it is made in when it has not the one asked', () => {
    const said = newLinesSaid([newLine('1')], newLinesAsked([newLine('1')]), 'Seed Racing', f, 'en')[0]!
    expect(said.title).toBeNull()
    expect(said.asked).toMatch(/^Asked by Bianca Brand \(Seed Racing\) · 17\/12 14:20 · “Lanyards with our logo, red”$/)
    const two = [whole('1', { madeAs: { size: '50', words: '49 long' } }), newLine('2', { askedBy: null })]
    const both = newLinesSaid(two, newLinesAsked(two), 'Seed Racing', f, 'en')
    expect(both[0]).toMatchObject({ title: 'Race suit 27 · Red · 48 · 2 pieces', sizeHint: 'Made in size 50; “49 long” stays on the line.' })
    expect(both[1]!.asked).toContain('Asked by Seed Racing · ')
  })
})

describe('what the Confirm sends', () => {
  it('a new product for an "Other" line, its colour in the customer’s words, its one size', () => {
    expect(bodyOf([newLine('1')], { '1': { unitPrice: '1,20' } })).toEqual({
      body: { asks: [{ askId: '1', version: 3, newProductKey: 'new-1', newColour: { name: 'red' }, size: 'ONE', unitPrice: '1.20' }], newProducts: [{ key: 'new-1', name: 'Lanyards with our logo', kind: 'goods' }] },
      sent: { lines: ['1'], newProducts: ['1'] },
    })
  })
  it('what stays as asked is not sent, and equal words are one new product', () => {
    expect(bodyOf([whole('1')]).body).toEqual({ asks: [{ askId: '1', version: 3 }] })
    const { body } = bodyOf([newLine('1'), newLine('2', { description: 'lanyards with our LOGO' }), whole('3')])
    expect(body.newProducts).toHaveLength(1)
    expect(body.asks.map((ask) => ask.newProductKey)).toEqual(['new-1', 'new-1', undefined])
  })
  it('another product takes its colour along; the pieces typed over the asked ones', () => {
    expect(bodyOf([whole('1')], { '1': { styleId: 's-2', colour: { by: 'ID', id: 'c-9' }, pieces: '5' } }).body.asks[0]).toEqual({ askId: '1', version: 3, styleId: 's-2', colourwayId: 'c-9', pieces: 5 })
  })
  it('no price without the price right', () => {
    expect(bodyOf([whole('1')], { '1': { unitPrice: '9' } }, false).body.asks[0]).not.toHaveProperty('unitPrice')
  })
})

describe('a refusal', () => {
  const refused = (kind: 'conflict' | 'invalid', path: string, message: string) => new ApiError(kind, kind === 'conflict' ? 409 : 400, 'x', message, null, [{ path, message }])
  it('stands at its line; a line answered meanwhile is named, for it leaves the window', () => {
    const lines = [newLine('1'), whole('2')]
    const now = lines.map((line) => ({ id: line.id, seq: null, code: null }))
    const sent = { lines: ['1', '2'], newProducts: ['1'] }
    expect(newLinesWhyOf(refused('invalid', 'body/asks/0/pieces', 'x'), sent, lines, now, f)).toEqual([{ lineId: '1', why: { key: 'cr.why.piecesOne' } }])
    expect(newLinesWhyOf(refused('conflict', 'body/asks/1/CONFIRMED', 'x'), sent, lines, now, f)).toEqual([{ lineId: null, why: { key: 'cn.answered', params: { line: 'Race suit 27' } } }])
  })
  it('has one of our own sentences in any case', () => {
    expect(newLinesProblemOf(new Error('x'))).toBe('cn.failed')
    expect(newLinesProblemOf(refused('conflict', 'version', 'x'))).toBe('cn.changed')
  })
})

describe('the price (D6)', () => {
  const step = (id: string, from: number, upTo: number | null) => ({ id, from, upTo, version: 1 })
  const cell = (stepId: string, price: string | null, version: number | null) => ({ stepId, priceId: null, price, state: null, ask: null, version })
  const sheet = { party: { id: 'p-1', code: 'SR', name: 'Seed Racing' }, year: 2026, currency: 'EUR', steps: [step('a', 1, 9), step('b', 10, null)], rows: [{ styleId: 's-1', materialValueId: 'm-1', product: { code: 'SUIT-1', name: 'Race suit 27', picture: null }, material: 'Kangaroo', cells: [cell('a', '500', 2), cell('b', null, null)], linesUsing: 0 }], counts: { agreed: 1, offers: 0, asks: 0 }, choices: [{ styleId: 's-1', materialValueId: 'm-1', product: 'Race suit 27', material: 'Kangaroo' }, { styleId: 's-1', materialValueId: 'm-2', product: 'Race suit 27', material: 'Cowhide' }] } as AgreedSheet
  const picked = (leather: string) => whole('1', { choices: [{ topic: 'Leather', options: ['Kangaroo', 'Cowhide'], picked: leather }] } as Partial<NewLine>)
  const keep = (line: NewLine, unitPrice: string, over: Partial<LineEntry> = {}) => keepOf(line, newLinesAsked([line])[0]!, typedOn([line], { '1': { unitPrice, ...over } }), sheet)
  it('the tick starts on when the product has no agreed price in that material, off when it has one', () => {
    expect(keep(picked('cowhide'), '450')).toEqual({ startsOn: true })
    expect(keep(picked('Kangaroo'), '450')).toEqual({ startsOn: false })
  })
  it('no tick without a price, without a material, or for a new product', () => {
    expect(keep(picked('Kangaroo'), '')).toBeNull()
    expect(keep(whole('1'), '450')).toBeNull()
    expect(keep(picked('Kangaroo'), '450', { make: 'NEW' })).toBeNull()
  })
  it('the new total only when every price is typed, on an order priced before the tax', () => {
    const lines = [newLine('1')]
    expect(newTotalOf(ORDER, newLinesAsked(lines), typedOn(lines, { '1': { unitPrice: '1.20' } }))).toBe(381_000)
    expect(newTotalOf(ORDER, newLinesAsked(lines), typedOn(lines))).toBeNull()
    expect(newTotalOf({ ...ORDER, priceBasis: 'GROSS' }, newLinesAsked(lines), typedOn(lines, { '1': { unitPrice: '1.20' } }))).toBeNull()
    expect(newTotalOf(ORDER, newLinesAsked(lines), typedOn(lines, { '1': { unitPrice: '999999999999' } }))).toBeNull()
  })
})

function draw(lines: readonly NewLine[], over: Partial<NewLinesModel> = {}, typed: Record<string, Partial<LineEntry>> = {}, locale: Locale = 'en'): string {
  const asks = newLinesAsked(lines)
  const model: NewLinesModel = { ready: true, unread: false, order: ORDER, customer: 'Seed Racing', asked: lines, asks, entries: typedOn(lines, typed), facts: FACTS, coloursUnread: [], styles: [], seesPrices: true, mayAnswer: true, keeps: {}, held: null, busy: false, failed: null, why: [], anyway: null, refusing: null, ...over }
  const messages = messagesFor(locale, [DRAFT_NS, ORDER_FLOW_NS, 'ds-words'])
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages }, createElement(DraftDoorProvider, { door: 'office' as const }, createElement(ConfirmNewLinesView, { model, onClose: () => undefined })))).replaceAll('&quot;', '"').replaceAll('&#x27;', "'")
}

describe('the window', () => {
  it('is the design’s: its title, who asked, the new product, the sum of it, "Refuse… (a reason)" and "Confirm the line"', () => {
    const drawn = draw([newLine('1')], { keeps: { '1': { on: true, price: '1.20' } } }, { '1': { unitPrice: '1.20' } })
    for (const words of ['Confirm a new line · Lanyards with our logo', 'Asked by Bianca Brand (Seed Racing)', 'Make it a new product for Seed Racing', 'Factory price', 'Keep €1.20 as the agreed price for Seed Racing', 'Adds 1 line to SEED-SO-0112 · new total €3,810.00 · Bianca Brand is told. History keeps who and when.', 'Refuse… (a reason)', 'Confirm the line']) expect(drawn.replace(/€\s/g, '€')).toContain(words)
  })
  it('many: each with its own "Refuse…", one Confirm for all', () => {
    const drawn = draw([newLine('1'), whole('2')])
    expect(drawn).toContain('Confirm 2 new lines')
    expect(drawn.match(/Refuse… \(a reason\)/g)).toHaveLength(2)
    expect(drawn).toContain('Confirm the 2 lines')
  })
  it('the money wall: no price, no total and no word of one without the price right', () => {
    const drawn = draw([newLine('1')], { seesPrices: false }, { '1': { unitPrice: '1.20' } })
    expect(drawn).toContain('Adds 1 line to SEED-SO-0112 · Bianca Brand is told.')
    expect(drawn).not.toMatch(/price|total|€/i)
  })
  it('says what holds it, that nothing waits any more, and what went wrong', () => {
    expect(draw([newLine('1')], { held: { id: '1', needs: ['pieces'] } })).toContain('Lanyards with our logo: type how many pieces.')
    expect(draw([newLine('1')], { mayAnswer: false })).toContain('A person who manages the orders confirms or refuses a new line.')
    const none = draw([])
    expect(none).toContain('Nothing waits here any more')
    expect(none).not.toContain('Confirm the')
    expect(draw([newLine('1')], { failed: 'cn.failed' })).toContain('What you typed is still here')
    expect(draw([newLine('1')], { failed: 'cn.changed', why: [{ lineId: null, why: { key: 'cn.answered', params: { line: 'Boots' } } }] })).toContain('Boots: somebody answered it meanwhile.')
  })
  it('a size the product does not have, for who may not change products: in the reader’s language, its tick set and the act ready', () => {
    const words = sizeOnLineOnlyWords('SUIT-1', [{ asked: '58', madeAs: '56' }])
    const anyway = [{ code: SIZE_ON_LINE_ONLY, words: words.en }]
    for (const locale of LOCALES) {
      const drawn = draw([newLine('1')], { anyway }, {}, locale)
      const shell = CATALOGUE[locale]['window-shell']!
      expect(drawn, locale).toContain(words[locale])
      // The page knows why (the size asked, on this line only): its tick stands already, one press goes on, no words are asked.
      for (const held of ['override.tickFirst', 'override.reasonFirst', 'override.reason']) expect(drawn, `${locale} ${held}`).not.toContain(shell[held]!)
      // Beside another warning every stop asks for its own yes: the act waits.
      expect(draw([newLine('1')], { anyway: [...anyway, { code: 'CREDIT_LIMIT', words: 'Over its credit limit.' }] }, {}, locale), locale).toContain(shell['override.tickFirst']!)
    }
  })
  it('"Refuse…" asks a reason the customer reads, and holds until there is one', () => {
    const drawn = draw([newLine('1')], { refusing: { askId: '1', busy: false, failed: null } })
    for (const words of ['Refuse a new line · Lanyards with our logo', 'The customer reads it beside the line.', 'Type why first: the customer reads it.']) expect(drawn).toContain(words)
  })
})

describe('its words', () => {
  it('are all said, and the same in both languages', () => {
    const sources = ['./new-lines.ts', './view/ConfirmNewLinesView.tsx', '../record/confirm-new-lines.tsx'].map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
    const said = [...new Set([...sources.matchAll(/'(cn\.[A-Za-z]+)'/g)].map((found) => found[1]!))].sort()
    const of = (locale: Locale) => Object.entries(CATALOGUE[locale][ORDER_FLOW_NS] ?? {}).filter(([key]) => key.startsWith('cn.'))
    for (const locale of LOCALES) expect([...new Set(of(locale).map(([key]) => key.replace(/_(one|other)$/, '')))].sort(), locale).toEqual(said)
    const names = (locale: Locale) => Object.fromEntries(of(locale).map(([key, words]) => [key, [...String(words).matchAll(/\{(\w+)\}/g)].map((found) => found[1]).sort()]))
    expect(names('it')).toEqual(names('en'))
  })
})
