import { describe, expect, it } from 'vitest'
import { keepTyped, typedFor } from './use-lines'
import type { StyleDetail } from '../../inquiries/api'
import {
  colourNowOf,
  groupOf,
  kindNowOf,
  kindOptionsOf,
  linesStartOf,
  needsOf,
  newProductsOf,
  onlySizeOf,
  priceOf,
  sameProductAs,
  shapeOf,
  sizesOf,
  sizesTextOf,
  sizesTypedOf,
  targetOf,
  typedOver,
  type FactoryType,
  type LineAsk,
  type LineEntry,
  type LineFacts,
  answered,
  type LinesEntry,
  pickedWith,
  withMake,
  withStyle,
} from './model'

/** Session 2 PR 4 (D3, D7, N13) — one line as both Confirm windows ask it: its product, its colour, its sizes, and what is sent. */
const ask = (id: string, over: Partial<LineAsk> = {}): LineAsk => ({ id, seq: null, words: 'Lanyards with our logo', kind: null, style: null, colourwayId: null, colourText: 'Red', close: [], madeToMeasure: false, size: null, pieces: 100, run: [], people: null, sizesMayFollow: false, ready: false, mayChange: true, ...over })
const type = (id: string, name: string, over: Partial<FactoryType> = {}): FactoryType => ({ id, name, nameI18n: null, productType: 'OTHER', status: 'ACTIVE', own: { defaultPpeCategory: 'NOT_PPE' }, ...over })
const KINDS = kindOptionsOf([type('t-lan', 'Lanyard', { nameI18n: { it: 'Cordino' } }), type('t-old', 'Old tag', { status: 'ARCHIVED' }), type('t-suit', 'Race suit', { productType: 'SUIT', own: { defaultPpeCategory: null } })], (kind) => `general ${kind}`, 'en')
const colour = (id: string, name: string, over: object = {}) => ({ id, code: name.slice(0, 3).toUpperCase(), name, status: 'ACTIVE', offeredSizes: ['48', '50'], ...over })
const style = (id: string, over: Partial<StyleDetail> = {}): StyleDetail => ({ id, code: id.toUpperCase(), name: `Style ${id}`, sizes: ['48', '50', '52'], status: 'ACTIVE', brand: null, colourways: [colour('c-blk', 'Black'), colour('c-wht', 'White')], ...over }) as StyleDetail
const facts = (over: Partial<LineFacts> = {}): LineFacts => ({ mayMake: true, details: {}, kinds: KINDS, ...over })
const typed = (entries: LinesEntry, id: string, over: Partial<LineEntry>): LinesEntry => ({ ...entries, lines: { ...entries.lines, [id]: { ...entries.lines[id]!, ...over } } })
const colourOf = (one: LineAsk, over: Partial<LineEntry> = {}, its: Partial<LineFacts> = {}) => colourNowOf(one, { ...linesStartOf([one], its.mayMake ?? true).lines[one.id]!, ...over }, facts(its))

describe('the kinds of a new product', () => {
  it('the factory’s own active types first, then the general kinds it has no type for; which are protective, which have one size', () => {
    expect(KINDS.map((kind) => kind.words)).toEqual(['Lanyard', 'Race suit', 'general jacket', 'general gloves', 'general hoodie', 'general tee', 'general molded', 'general goods'])
    expect(KINDS.filter((kind) => kind.protective).map((kind) => kind.value)).toEqual(['t-suit', 'jacket', 'gloves'])
    expect(KINDS.filter((kind) => kind.oneSize).map((kind) => kind.value)).toEqual(['t-lan', 'goods'])
    expect(kindOptionsOf([], String, 'it').map((kind) => kind.value)).toEqual(['suit', 'jacket', 'gloves', 'hoodie', 'tee', 'molded', 'goods'])
  })
  it('starts with the kind the garment type names, else the longest name the words hold, in either language; else the office picks', () => {
    const kind = (over: Partial<LineAsk>) => kindNowOf(linesStartOf([ask('a', over)], true).products[groupOf(ask('a', over))], KINDS)?.value ?? null
    expect(kind({ kind: 'suit', words: 'Anything' })).toBe('t-suit')
    expect(kind({ words: 'Lanyards with our logo' })).toBe('t-lan')
    expect(kind({ words: '20 cordini e cordino' })).toBe('t-lan')
    expect(kind({ words: 'Cardboard tags 5 × 9 cm' })).toBeNull()
    expect(kindNowOf({ name: 'x', kind: 'goods', said: { kind: 'suit', words: null } }, KINDS)?.value).toBe('goods')
  })
})

describe('how a line starts', () => {
  const same = { styleId: 's-1', code: 'SR-1', name: 'Lanyards with our logo', same: true }
  it('a new product; the same words as one that is there: that one, by itself; close words are only offered; without the right, one that is there', () => {
    expect(linesStartOf([ask('a')], true).lines.a).toMatchObject({ make: 'NEW', styleId: null, open: true })
    expect(linesStartOf([ask('a', { close: [same] })], true).lines.a).toMatchObject({ make: 'OLD', styleId: 's-1' })
    expect(linesStartOf([ask('a', { close: [{ ...same, same: false }] })], true).lines.a).toMatchObject({ make: 'NEW', styleId: null })
    expect(linesStartOf([ask('a')], false).lines.a).toMatchObject({ make: 'OLD', styleId: null })
  })
  it('a product picked on one line goes to the lines after it with the same words; one that was picked by hand stays, and so do the lines before', () => {
    const asks = [ask('a'), ask('b', { words: ' lanyards WITH our-logo ', size: '52' }), ask('c', { words: 'Something else' }), ask('d')]
    const start = linesStartOf(asks, true).lines
    const pick = (lines: LinesEntry['lines'], on: number, styleId: string) => ({ ...lines, ...pickedWith(asks, lines, asks[on]!, (entry, of) => withStyle(withMake(entry, of, 'OLD'), styleId)) })
    const first = pick(start, 0, 's-1')
    expect(asks.map((one) => first[one.id]!.styleId)).toEqual(['s-1', 's-1', null, 's-1'])
    // Its size, pieces and price stay its own.
    expect(first.b).toMatchObject({ size: start.b!.size, pieces: start.b!.pieces, make: 'OLD' })
    const second = pick(first, 1, 's-2')
    // "d" went with "a": another line picked anew leaves it there, "a" picked anew takes it along.
    expect(asks.map((one) => second[one.id]!.styleId)).toEqual(['s-1', 's-2', null, 's-1'])
    expect(asks.map((one) => pick(second, 0, 's-3')[one.id]!.styleId)).toEqual(['s-3', 's-2', null, 's-3'])
    const later = pick(start, 1, 's-7')
    expect(asks.map((one) => pick(later, 0, 's-8')[one.id]!.styleId)).toEqual(['s-8', 's-7', null, 's-7'])
    // A line that got its colour is answered: no pick of another line takes that colour away. A size typed before there is a product answers nothing yet.
    const coloured = { ...first, d: answered(first.d!, { colour: { id: 'c-1' } as never }) }
    expect(pick(coloured, 0, 's-5').d).toMatchObject({ styleId: 's-1', colour: { id: 'c-1' } })
    expect(pick({ ...start, d: answered(start.d!, { size: '52' }) }, 0, 's-6').d).toMatchObject({ styleId: 's-6', size: '52' })
  })
  it('lines of equal words are ONE new product: the first asks its name and kind, the body names it once', () => {
    const asks = [ask('a'), ask('b', { words: ' lanyards WITH our-logo ', colourText: 'Blue' }), ask('c', { words: null }), ask('d', { words: null })]
    const entries = linesStartOf(asks, true)
    expect(Object.keys(entries.products)).toHaveLength(3)
    expect(sameProductAs(asks[0]!, asks, entries)).toBeNull()
    expect(sameProductAs(asks[1]!, asks, entries)?.id).toBe('a')
    expect(sameProductAs(asks[1]!, asks, typed(entries, 'a', { make: 'OLD' }))).toBeNull()
    const products = newProductsOf(asks.slice(0, 2), entries, facts())
    expect(products).toEqual([{ body: { key: 'new-1', name: 'Lanyards with our logo', productTypeId: 't-lan' }, lineIds: ['a', 'b'] }])
    expect(targetOf(asks[1]!, entries.lines.b!, products, facts())).toEqual({ newProductKey: 'new-1', newColour: { name: 'Blue' } })
    const goods = { ...entries, products: { ...entries.products, [groupOf(asks[0]!)]: { ...entries.products[groupOf(asks[0]!)]!, name: ' Lanyard ', kind: 'goods' } } }
    expect(newProductsOf([asks[0]!], goods, facts())[0]!.body).toEqual({ key: 'new-1', name: 'Lanyard', kind: 'goods' })
  })
})

describe('its colour never holds the Confirm', () => {
  const named = ask('a', { style: { id: 's-1', code: 'S-1', name: 'One' }, words: null })
  const target = (one: LineAsk, its: Partial<LineFacts>, over: Partial<LineEntry> = {}) => targetOf(one, { ...linesStartOf([one], true).lines[one.id]!, ...over }, [], facts(its))
  it('the one it names, the product’s colour of the customer’s words, the only one of the product when none is said', () => {
    expect(colourOf({ ...named, colourwayId: 'c-blk' })).toEqual({ by: 'ID', id: 'c-blk' })
    expect(colourOf({ ...named, colourText: 'WHITE' }, {}, { details: { 's-1': style('s-1') } })).toEqual({ by: 'ID', id: 'c-wht' })
    expect(colourOf({ ...named, colourText: null }, {}, { details: { 's-1': style('s-1', { colourways: [colour('c-blk', 'Black')] } as never) } })).toEqual({ by: 'ID', id: 'c-blk' })
    expect(colourOf(named)).toBeNull() // its colours are being read
  })
  it('words the product does not have: added to it (D7), by whom may; nothing said: “As asked”, said by the window itself', () => {
    const details = { 's-1': style('s-1') }
    expect(target(named, { details })).toEqual({ styleId: 's-1', newColour: { name: 'Red' } })
    expect(target({ ...named, colourText: null }, { details })).toEqual({ styleId: 's-1', newColour: { name: 'As asked' } })
    // Without the right neither is sent (it would be a 403): the server says at the line which colour is missing.
    expect(target(named, { details, mayMake: false })).toEqual({ styleId: 's-1' })
    // So the window asks it before the press; a colour of the product answers it, and who may add one is not held.
    expect(needsOf(named, linesStartOf([named], false), facts({ details, mayMake: false }))).toContain('colour')
    expect(needsOf({ ...named, colourText: 'WHITE' }, linesStartOf([{ ...named, colourText: 'WHITE' }], false), facts({ details, mayMake: false }))).not.toContain('colour')
    expect(needsOf(named, linesStartOf([named], true), facts({ details }))).not.toContain('colour')
    expect(target(named, { details }, { colour: { by: 'ID', id: 'c-blk' } })).toEqual({ styleId: 's-1', colourwayId: 'c-blk' })
  })
  it('the customer’s own design without a colour gets it from the Confirm: nothing is sent for it, by nobody', () => {
    const details = { 's-1': style('s-1', { status: 'DRAFT', brand: { id: 'p-1' }, colourways: [] }) }
    for (const mayMake of [true, false]) {
      expect(colourOf(named, {}, { details, mayMake })).toEqual({ by: 'DESIGN' })
      expect(target(named, { details, mayMake })).toEqual({ styleId: 's-1' })
    }
    // A product of the factory with no colour is no such design.
    expect(colourOf(named, {}, { details: { 's-1': style('s-1', { colourways: [] }) } })).toEqual({ by: 'WORDS', words: 'Red' })
  })
  it('a new product: the customer’s words, what the office types, “As asked” when it clears them', () => {
    const entries = linesStartOf([ask('a')], true)
    const products = newProductsOf([ask('a')], entries, facts())
    expect(targetOf(ask('a'), entries.lines.a!, products, facts())).toEqual({ newProductKey: 'new-1', newColour: { name: 'Red' } })
    expect(targetOf(ask('a'), { ...entries.lines.a!, colour: { by: 'WORDS', words: '  ' } }, products, facts())).toEqual({ newProductKey: 'new-1', newColour: { name: 'As asked' } })
  })
})

describe('its sizes', () => {
  it('pieces by size as typed: sizes with letters, with words, with their own signs; never a part lost in silence', () => {
    expect(sizesOf('48:2 50 × 3 · XL:1, 54 long × 4 60x2')).toEqual([{ size: '48', quantity: 2 }, { size: '50', quantity: 3 }, { size: 'XL', quantity: 1 }, { size: '54 long', quantity: 4 }, { size: '60', quantity: 2 }])
    expect(sizesOf(sizesTextOf({ '3XL': 2, '54 long': 1, '48': 0 }))).toEqual([{ size: '3XL', quantity: 2 }, { size: '54 long', quantity: 1 }])
    const run = ask('a', { run: [{ size: 'L', quantity: 2 }, { size: 'XL', quantity: 1 }], size: null, pieces: null, sizesMayFollow: true })
    expect(needsOf(run, typed(linesStartOf([run], true), 'a', { sizesText: '48:2 bad' }), facts())).toEqual(['run'])
    expect(sizesTypedOf(run, linesStartOf([run], true), facts())).toBeNull() // untouched: as asked
    expect(sizesTypedOf(run, typed(linesStartOf([run], true), 'a', { sizesText: 'L:3' }), facts())).toEqual([{ size: 'L', quantity: 3 }])
  })
  it('one size and its pieces; a run for several sizes, for people, and for a draft’s count whose sizes may follow', () => {
    expect(shapeOf(ask('a', { size: '48' }), null)).toBe('ONE')
    expect(shapeOf(ask('a', { people: 0 }), null)).toBe('RUN')
    expect(shapeOf(ask('a', { sizesMayFollow: true }), null)).toBe('RUN')
    expect(shapeOf(ask('a', { sizesMayFollow: true }), 'ONE')).toBe('ONE') // 100 lanyards have no size to follow
    expect(shapeOf(ask('a', { sizesMayFollow: false }), null)).toBe('ONE') // a new line asked is one size
  })
  it('goods have one size: nobody types it, and it is sent', () => {
    const one = ask('a')
    const entries = linesStartOf([one], true)
    expect(onlySizeOf(one, entries.lines.a!, entries, facts())).toBe('ONE')
    expect(needsOf(one, entries, facts())).toEqual([])
    expect(typedOver(one, entries, facts())).toEqual({ size: 'ONE' })
    expect(sizesTypedOf({ ...one, sizesMayFollow: true }, entries, facts())).toEqual([{ size: 'ONE', quantity: 100 }])
  })
  it('only what is typed over is sent: the customer’s own words for a size stay theirs; made to measure has no size to say', () => {
    const long = ask('a', { size: '54 long', pieces: 1, words: 'Tent' })
    expect(typedOver(long, linesStartOf([long], true), facts())).toEqual({})
    expect(typedOver(long, typed(linesStartOf([long], true), 'a', { size: '54', pieces: '2' }), facts())).toEqual({ size: '54', pieces: 2 })
    const own = { ...ask('a', { madeToMeasure: true, size: null, pieces: 3 }) }
    expect(needsOf(own, linesStartOf([own], true), facts())).toEqual([])
    expect(typedOver(own, linesStartOf([own], true), facts())).toEqual({})
  })
})

describe('what still holds the Confirm, in the order it is typed', () => {
  it('the product, or the name and the kind of a new one; the size and the pieces; a price that does not read', () => {
    const bare = ask('a', { words: 'Cardboard tags', size: null, pieces: null })
    expect(needsOf(bare, linesStartOf([bare], false), facts({ mayMake: false }))).toEqual(['product', 'size', 'pieces'])
    expect(needsOf(bare, linesStartOf([bare], true), facts())).toEqual(['kind', 'size', 'pieces'])
    expect(needsOf({ ...bare, words: null }, linesStartOf([{ ...bare, words: null }], true), facts())).toEqual(['name', 'kind', 'size', 'pieces'])
    const ready = ask('r', { ready: true, style: { id: 's', code: 'S', name: 'S' }, colourwayId: 'c', size: '48', pieces: 2 })
    expect(needsOf(ready, linesStartOf([ready], true), facts())).toEqual([])
    expect(needsOf(ready, typed(linesStartOf([ready], true), 'r', { unitPrice: 'twelve', pieces: '0' }), facts())).toEqual(['pieces', 'price'])
    expect([priceOf('€ 1,20'), priceOf('18.5'), priceOf('a')]).toEqual(['1.20', '18.5', null])
  })
})

describe('what is typed stays while the app is open', () => {
  it('under its order and version, the last five orders; another one starts empty', () => {
    const typed = (size: string) => ({ lines: {}, products: { p: { name: size, kind: null, said: { kind: null, words: null } } } })
    for (let order = 1; order <= 6; order++) keepTyped(`order-${order}:1`, typed(String(order)))
    expect(typedFor('order-6:1')).toEqual(typed('6'))
    expect(typedFor('order-6:2')).toBeUndefined()
    expect(typedFor('order-1:1')).toBeUndefined()
  })
})
