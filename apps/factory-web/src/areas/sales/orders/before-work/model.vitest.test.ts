import { DESIGN_STEPS, type DesignStep } from '@nexus/factory-domain/sales/before-work/rules'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { PriceState } from '../price/api'
import type { BeforeWork } from './api'
import { confirmNoteOf, nextOf, readyCount, sizesSaid, workLinesOf, type LineFacts } from './model'
import { confirmAsksOf } from './pieces'
import { BEFORE_NS, beforeWordsFor } from './words'

const DINA = { id: 'u-1', name: 'Seed Designer' }
const before = (step: DesignStep, over: Partial<BeforeWork['design']> = {}, day: Partial<BeforeWork['day']> = {}): BeforeWork => ({
  design: { step, designer: step === 'NOBODY' || step === 'NOT_NEEDED' ? null : DINA, giveTo: DINA, since: step === 'NOBODY' || step === 'NOT_NEEDED' ? null : '2026-12-22T09:05:00Z', version: 1, approvalId: 'a-1', words: null, ...over },
  day: { wanted: null, today: '2026-12-22', usual: { day: '2027-01-28', days: 37, orders: 5, of: 'FACTORY' }, ...day },
})
const price = (state: PriceState['state'], mine: boolean, over: Partial<PriceState> = {}): PriceState => ({ state, missing: state === 'MISSING' ? 1 : 0, who: state === 'MISSING' || state === 'TOO_HIGH' ? ['Seed Owner'] : [], mine, at: '2026-12-22T10:00:00Z', ...over })
const facts = (over: Partial<LineFacts> = {}): LineFacts => ({
  customer: 'Seed Racing',
  me: 'u-9',
  before: before('NOBODY'),
  price: price('MISSING', false),
  pieces: { count: 2, lines: 1, open: [], sizes: [{ size: '50', count: 1 }, { size: '52', count: 1 }], sheets: [] },
  may: { manage: true, look: true, pass: true, answer: true, draws: false },
  when: () => '22/12/2026, 10:20',
  day: (day) => day.split('-').reverse().join('/'),
  ...over,
})
const line = (over: Partial<LineFacts>, kind: string) => workLinesOf(facts(over)).find((one) => one.kind === kind)!
const acts = (over: Partial<LineFacts>, kind: string) => line(over, kind).acts.map((one) => one.act)

describe('"Before the work starts"', () => {
  it('has four lines in one order; the first that is this reader’s turn is the marked one', () => {
    const lines = workLinesOf(facts())
    expect(lines.map((one) => one.kind)).toEqual(['DESIGN', 'PRICE', 'PIECES', 'DAY'])
    expect(nextOf(lines)).toBe('DESIGN')
    expect(readyCount(lines)).toBe(2)
    // Everything there: nobody's turn, four of four.
    const done = workLinesOf(facts({ before: before('YES'), price: price('YES', false) }))
    expect(nextOf(done)).toBeNull()
    expect(readyCount(done)).toBe(4)
  })

  it('the design: one press gives it, looks at it, passes a change on; a design with the customer waits', () => {
    expect(acts({ before: before('NOBODY') }, 'DESIGN')).toEqual(['give', 'look'])
    expect(acts({ before: before('NOBODY', { giveTo: null }) }, 'DESIGN')).toEqual(['givePick', 'look'])
    expect(acts({ before: before('OFFICE') }, 'DESIGN')).toEqual(['look'])
    expect(acts({ before: before('CHANGE', { words: 'A bigger lion' }) }, 'DESIGN')).toEqual(['pass', 'answer', 'look'])
    expect(line({ before: before('CHANGE', { words: 'A bigger lion' }) }, 'DESIGN').sub).toMatchObject({ key: 'design.CHANGE_words', params: { words: 'A bigger lion' } })
    expect(line({ before: before('CUSTOMER') }, 'DESIGN')).toMatchObject({ ready: false, mine: false, decide: 'a-1', acts: [] })
    expect(line({ before: before('NOT_NEEDED') }, 'DESIGN')).toMatchObject({ ready: true, acts: [] })
  })

  it('the yes was for the picture before: not ready, this reader’s turn, "Ask again"', () => {
    expect(line({ before: before('BEFORE') }, 'DESIGN')).toMatchObject({ ready: false, mine: true, decide: null, title: { key: 'design.BEFORE' }, acts: [{ act: 'look', words: { key: 'design.again' } }] })
  })

  it('the answer was taken back: not ready, this reader’s turn, "Ask again"', () => {
    expect(line({ before: before('BACK') }, 'DESIGN')).toMatchObject({ ready: false, mine: true, decide: null, title: { key: 'design.BACK' }, sub: { key: 'design.BACK_sub' }, acts: [{ act: 'look', words: { key: 'design.again' } }] })
  })

  it('a reader without the rights gets the words and no button; the designer sends to the office', () => {
    const none = { manage: false, look: false, pass: false, answer: false, draws: false }
    for (const step of DESIGN_STEPS) expect(acts({ before: before(step), may: none }, 'DESIGN'), step).toEqual([])
    const draws = { ...none, look: true, draws: true }
    expect(line({ before: before('DESIGNER'), may: draws }, 'DESIGN')).toMatchObject({ mine: true, acts: [{ act: 'look', words: { key: 'design.send' } }] })
    expect(line({ before: before('CUSTOMER'), may: draws }, 'DESIGN')).toMatchObject({ mine: false, acts: [] })
  })

  it('the design with a designer: the reader who has it reads "you" and sends it, anybody else reads the name and may remind', () => {
    const may = { manage: true, look: true, pass: true, answer: true, draws: false }
    // A small house: the customer's designer is the Owner or a person of Sales.
    expect(line({ me: DINA.id, before: before('DESIGNER'), may }, 'DESIGN')).toMatchObject({ mine: true, title: { key: 'design.DESIGNER_you' }, acts: [{ act: 'look', words: { key: 'design.look' } }] })
    // They have it and may not send it: the words, and no button that rings themselves.
    expect(line({ me: DINA.id, before: before('DESIGNER'), may: { ...may, look: false } }, 'DESIGN')).toMatchObject({ mine: false, title: { key: 'design.DESIGNER_you' }, acts: [] })
    // Another person has it.
    expect(line({ before: before('DESIGNER'), may }, 'DESIGN')).toMatchObject({ mine: false, title: { key: 'design.DESIGNER', params: { name: DINA.name } }, acts: [{ act: 'remindDesign' }] })
    // With a designer, and nobody by name.
    expect(line({ before: before('DESIGNER', { designer: null }), may }, 'DESIGN')).toMatchObject({ mine: false, title: { key: 'design.DESIGNER_nobody' }, acts: [] })
    // The customer wants a change of a design that is the reader's own: it is not passed to themselves.
    expect(acts({ me: DINA.id, before: before('CHANGE', { words: 'A bigger lion' }), may }, 'DESIGN')).toEqual(['answer', 'look'])
  })

  it('the price: who sets it reads "you", anybody else reads the name and may remind; a set price never holds the line', () => {
    expect(line({ price: price('MISSING', true) }, 'PRICE')).toMatchObject({ mine: true, ready: false, title: { key: 'price.MISSING_mine' }, acts: [{ act: 'setPrice' }] })
    expect(line({ price: price('MISSING', false) }, 'PRICE')).toMatchObject({ mine: false, title: { key: 'price.MISSING', params: { who: 'Seed Owner' } }, acts: [{ act: 'remindPrice' }] })
    expect(line({ price: price('SET', false) }, 'PRICE')).toMatchObject({ ready: true, acts: [] })
    expect(line({ price: price('WAITS', true) }, 'PRICE')).toMatchObject({ ready: false, mine: false })
    expect(line({ price: price('TOO_HIGH', true, { words: 'Made-up: 580 is fine' }) }, 'PRICE')).toMatchObject({ mine: true, sub: { key: 'design.CHANGE_words' }, acts: [{ act: 'setPrice', words: { key: 'price.again' } }] })
    // Nobody told this reader about the price: the line is not there.
    expect(workLinesOf(facts({ price: null })).map((one) => one.kind)).not.toContain('PRICE')
  })

  it('pieces and sizes: ready with their sizes, or the lines that are open by name', () => {
    const w = beforeWordsFor('en')
    expect(line({}, 'PIECES')).toMatchObject({ ready: true, acts: [{ act: 'lines' }] })
    expect(sizesSaid(facts().pieces, w)).toBe('50 × 1 · 52 × 1')
    const open = { count: 2, lines: 2, open: ['Row 2: Size'], sizes: [], sheets: [] }
    expect(line({ pieces: open }, 'PIECES')).toMatchObject({ ready: false, mine: true, title: { key: 'pieces.open', params: { count: 1 } }, acts: [{ act: 'fill' }] })
    expect(sizesSaid(open, w)).toBe('Row 2: Size')
    expect(line({ pieces: { ...open, sheets: ['sizes.xlsx'] } }, 'PIECES').sub).toMatchObject({ key: 'pieces.sheet', params: { count: 1, files: 'sizes.xlsx' } })
    // Every sheet that came by its name, with its person: one of two is no news of the other.
    expect(line({ pieces: { ...open, sheets: ['a.jpg (Made-up Ada)', 'b.jpg (Made-up Bo)'] } }, 'PIECES').sub).toMatchObject({ key: 'pieces.sheet', params: { count: 2, files: 'a.jpg (Made-up Ada) · b.jpg (Made-up Bo)' } })
    expect(line({ pieces: { ...open, sheets: Array.from({ length: 9 }, (_, at) => `${at + 1}.jpg`) } }, 'PIECES').sub?.params?.files).toBe('1.jpg · 2.jpg · 3.jpg · 4.jpg · 5.jpg · 6.jpg · + 3')
    expect(sizesSaid({ ...facts().pieces, sizes: ['44', '46', '48', '50', '52', '54', '56', '58'].map((size) => ({ size, count: 1 })) }, w)).toContain('and 2 more sizes')
  })

  it('the day is the one the Confirm window starts with: our usual day, else the day the customer wants', () => {
    expect(line({}, 'DAY')).toMatchObject({ ready: true, title: { params: { day: '28/01/2027' } }, sub: { key: 'day.usual' } })
    expect(line({ before: before('NOBODY', {}, { wanted: '2027-01-10' }) }, 'DAY')).toMatchObject({ title: { params: { day: '28/01/2027' } }, sub: { key: 'day.wanted' } })
    expect(line({ before: before('NOBODY', {}, { wanted: '2026-12-01' }) }, 'DAY').sub).toMatchObject({ key: 'day.usualWas' })
    expect(line({ before: before('NOBODY', {}, { wanted: '2027-01-10', usual: null }) }, 'DAY')).toMatchObject({ title: { params: { day: '10/01/2027' } }, sub: { key: 'day.wantedOnly' } })
    expect(line({ before: before('NOBODY', {}, { usual: null }) }, 'DAY')).toMatchObject({ ready: false, title: { key: 'day.none' } })
  })

  it('every sentence of every state is there, in both languages, with nothing left open', () => {
    const keysOf = (node: unknown, at = ''): string[] => (typeof node === 'object' && node !== null ? Object.entries(node).flatMap(([key, value]) => keysOf(value, at ? `${at}.${key}` : key)) : [at])
    expect(keysOf(CATALOGUE.it[BEFORE_NS])).toEqual(keysOf(CATALOGUE.en[BEFORE_NS]))
    for (const locale of LOCALES) {
      const w = beforeWordsFor(locale)
      for (const step of DESIGN_STEPS)
        for (const state of ['MISSING', 'AGREED', 'SET', 'WAITS', 'YES', 'TOO_HIGH'] as const)
          for (const mine of [true, false])
            for (const one of [...workLinesOf(facts({ before: before(step), price: price(state, mine) })), ...workLinesOf(facts({ me: DINA.id, before: before(step), price: price(state, mine) }))])
              for (const said of [one.title, ...(one.sub ? [one.sub] : []), ...one.acts.map((entry) => entry.words)]) expect(w(said.key, said.params), `${locale} ${said.key}`).not.toMatch(/[{}]|undefined|^(design|price|pieces|day)\./)
    }
  })
})

describe('the card and the Confirm window say one truth', () => {
  type Item = Parameters<typeof confirmAsksOf>[0] extends infer S ? (S extends { items: readonly (infer I)[] } ? I : never) : never
  const item = (lineId: string | null, kind: string, state: 'DECIDED' | 'NOT_DECIDED', confirmReady = false): Item => ({ kind, lineId, seq: lineId ? Number(lineId) : null, topic: null, state, confirmNeeds: true, confirmReady }) as Item
  const open = (...items: Item[]) => ({ items, openCount: items.length, confirmHeld: true }) as unknown as Parameters<typeof confirmAsksOf>[0]
  const w = beforeWordsFor('en')
  const noteOf = (asks: ReturnType<typeof confirmAsksOf>, manage = true, lines = 2) => confirmNoteOf({ ...facts().pieces, lines, asks }, manage, w)

  it('a colour nobody said: asked of who may add none to the product, of each such line; who may add one can confirm', () => {
    const still = open(item('1', 'COLOUR', 'NOT_DECIDED'), item('2', 'COLOUR', 'NOT_DECIDED'), item('3', 'COLOUR', 'DECIDED'), item(null, 'SHIP_TO', 'NOT_DECIDED'))
    expect(confirmAsksOf(still, false)).toEqual({ lines: 2, what: ['COLOUR'] })
    expect(confirmAsksOf(still, true)).toEqual({ lines: 0, what: [] })
    expect(noteOf(confirmAsksOf(still, false))).toMatch(/^The Confirm asks this first, for 2 lines: its colour\. What else is open/)
    expect(noteOf(confirmAsksOf(still, true))).toMatch(/^You can confirm now\./)
  })
  it('no product and no pieces: each said once; pieces that are counted follow later', () => {
    expect(confirmAsksOf(open(item('1', 'PRODUCT', 'DECIDED'), item('1', 'COLOUR', 'NOT_DECIDED'), item('2', 'PIECES', 'NOT_DECIDED'), item('3', 'PIECES', 'DECIDED')), false)).toEqual({ lines: 2, what: ['PRODUCT', 'PIECES'] })
  })
  it('no line yet; a reader who does not confirm is not told that they can', () => {
    expect(noteOf({ lines: 0, what: [] }, true, 0)).toBe('Add a product first. Then you can confirm.')
    expect(noteOf({ lines: 0, what: [] }, false)).not.toMatch(/you can/i)
  })
})

describe('the price line says where the price comes from', () => {
  it('from the price list, or with the colour: ready, nobody has to set it; who sets prices may change it', () => {
    expect(line({ price: price('SET', false, { from: 'LIST' }) }, 'PRICE')).toMatchObject({ ready: true, mine: false, title: { key: 'price.LIST' }, sub: { key: 'price.LIST_sub' }, acts: [] })
    expect(line({ price: price('SET', true, { from: 'COLOUR' }) }, 'PRICE')).toMatchObject({ ready: true, title: { key: 'price.COLOUR' }, acts: [{ act: 'setPrice' }] })
    // Typed for this order, or asked: as before.
    expect(line({ price: price('SET', true, { from: 'HAND' }) }, 'PRICE').title.key).toBe('price.SET')
    expect(line({ price: price('WAITS', true, { from: 'LIST' }) }, 'PRICE').title.key).toBe('price.WAITS')
  })
})
