import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/errors'
import { CATALOGUE, catalogueFor, createTranslator } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { EMPTY_SHEET, NORTHLINE_SHEET, SEED_SHEET, VOLTA_SHEET } from './fixtures'
import {
  ADD_ROW_KEY,
  AGREED_ADD_ROW_PX,
  AGREED_ROW_PX,
  AGREED_PHONE_PX,
  AGREED_WAITS_ROW_PX,
  NO_CHOICE_TOAST,
  NS,
  TOAST_KEYS,
  askableOf,
  barChipsOf,
  cellChipsOf,
  cellKey,
  gridRowsOf,
  hasRow,
  mayAdd,
  mayTakeOut,
  mayTick,
  materialChoicesOf,
  offersOf,
  percentTyped,
  pickOf,
  priceTyped,
  pricedRefsOf,
  productChoicesOf,
  refKey,
  refusalWhyOf,
  stepTyped,
  stepWordsOf,
  toastOf,
  wishAsksOf,
  wishTyped,
  type AgreedAct,
  type AgreedDoor,
  type AgreedMay,
  type GridRow,
  type RefusalWhy,
  agreedRowHeightOf,
  isPhoneRoom,
  WIDTHS,
  productWidthOf,
  stepWidthOf,
} from './model'
import type { AgreedSheet } from './schema'
import type { HalfTyped } from '../typed-cell/field'
import { AgreedChip, MoneyField, PriceCell, ProductCell, type AgreedContext } from './view/AgreedCells'
import { PricesShut } from './view/PricesShut'
import { CustomerChips } from './view/CustomerChips'
import { AgreedNote } from './view/AgreedNote'
import { sums } from '../testing/sums'

/**
 * owr-s4-3 step 3.1 — THE AGREED GRID (one part, two doors): the step words, the chips, what a person types, what a bulk act reaches, every
 * toast word for word from the design (app.js), the portal never getting a price field, a refused value staying typed. Look rows A1–A14
 * (design/order-workflow-rest-2026-11-29/look/S4-prices.md).
 */

const en = createTranslator('en', catalogueFor('en', NS, 'office'))
const it_ = createTranslator('it', catalogueFor('it', NS, 'office'))

const OFFICE: AgreedMay = { price: true, yes: false, ask: false }
const OFFICE_READS: AgreedMay = { price: false, yes: false, ask: false }
const BUYER: AgreedMay = { price: false, yes: true, ask: true }

function context(door: AgreedDoor, may: AgreedMay, sheet: AgreedSheet = SEED_SHEET, over: Partial<AgreedContext> = {}): AgreedContext {
  return {
    door,
    may,
    sheet,
    t: en,
    locale: 'en',
    asking: null,
    pick: pickOf(sheet.choices, { styleId: null, materialValueId: null }),
    busy: new Set(),
    onPrice: async () => true,
    onAccept: () => undefined,
    onTakeBack: () => undefined,
    onAskBack: () => undefined,
    onYes: () => undefined,
    onAskOpen: () => undefined,
    onAskSend: async () => true,
    onPick: () => undefined,
    onAdd: () => undefined,
    ...over,
  }
}

const rowOf = (sheet: AgreedSheet, index: number): GridRow => gridRowsOf(sheet, true)[index]!
const priceCell = (ctx: AgreedContext, row: GridRow, stepId: string, first = false) =>
  render(createElement(PriceCell, { data: row, context: ctx, stepId, first } as unknown as Parameters<typeof PriceCell>[0]))
const productCell = (ctx: AgreedContext, row: GridRow) => render(createElement(ProductCell, { data: row, context: ctx } as unknown as Parameters<typeof ProductCell>[0]))

describe('owr-s4-3 3.1 — the steps', () => {
  it('a step in words: "1 – 50", "51 – 100", "101 and more" (prototype tierWord), and its head', () => {
    const [first, second, last] = SEED_SHEET.steps
    const words = (step: typeof first) => {
      const w = stepWordsOf(step!)
      return en(w.key, w.params)
    }
    expect(words(first)).toBe('1 – 50')
    expect(words(second)).toBe('51 – 100')
    expect(words(last)).toBe('101 and more')
    expect(en('head.pieces', { step: words(last) })).toBe('101 and more pieces')
    expect(it_('head.pieces', { step: it_(stepWordsOf(last!).key, stepWordsOf(last!).params) })).toBe('101 e oltre pezzi')
  })

  it('× only with more than two steps, never on the last (open) one (look row A5: Volta Riders has no ×)', () => {
    expect(SEED_SHEET.steps.map((step) => mayTakeOut(SEED_SHEET.steps, step))).toEqual([true, true, false])
    expect(VOLTA_SHEET.steps.map((step) => mayTakeOut(VOLTA_SHEET.steps, step))).toEqual([false, false])
    // gh-s4 (glitch hunt AP-4): a step with a price or an ask at it has no × (the server keeps it: "change where it ends instead").
    expect(SEED_SHEET.steps.map((step) => mayTakeOut(SEED_SHEET.steps, step, SEED_SHEET.rows))).toEqual([false, false, false])
    const middle = SEED_SHEET.steps[1]!.id
    const bare = SEED_SHEET.rows.map((row) => ({ cells: row.cells.map((cell) => (cell.stepId === middle ? { ...cell, price: null, ask: null } : cell)) }))
    expect(mayTakeOut(SEED_SHEET.steps, SEED_SHEET.steps[1]!, bare)).toBe(true)
    expect(mayTakeOut(SEED_SHEET.steps, SEED_SHEET.steps[1]!, bare.map((row, index) => (index === 0 ? { cells: row.cells.map((cell) => (cell.stepId === middle ? { ...cell, ask: { id: 'a', wish: null, at: '2026-12-07T09:00:00Z' } } : cell)) } : row)))).toBe(false)
  })

  it('a typed step must be more than the one before and less than the next (A2, A6); the open step takes none', () => {
    const steps = SEED_SHEET.steps
    expect(stepTyped('40', steps, 0)).toEqual({ kind: 'value', upTo: 40 })
    expect(stepTyped('50', steps, 0)).toEqual({ kind: 'same' })
    expect(stepTyped('120', steps, 0)).toEqual({ kind: 'bad' })
    expect(stepTyped('100', steps, 0)).toEqual({ kind: 'bad' })
    expect(stepTyped('40', steps, 1)).toEqual({ kind: 'bad' })
    expect(stepTyped('500', steps, 1)).toEqual({ kind: 'value', upTo: 500 })
    expect(stepTyped('abc', steps, 0)).toEqual({ kind: 'bad' })
    expect(stepTyped('10', steps, 2)).toEqual({ kind: 'bad' })
    expect(en('refused.step')).toBe('A step must be more than the step before it and less than the next one.')
  })
})

describe('owr-s4-3 3.1 — the chips', () => {
  it('the card bar: "n agreed" always; offers and asks in each door’s words, only when there are some', () => {
    const words = (door: AgreedDoor, sheet: AgreedSheet) => barChipsOf(sheet.counts, door).map((chip) => en(chip.key, chip.params))
    expect(words('office', SEED_SHEET)).toEqual(['10 agreed', '1 waits for the customer’s yes', '1 asked — your answer?'])
    expect(words('portal', SEED_SHEET)).toEqual(['10 agreed', '1 new — your yes?', '1 asked — the factory answers'])
    expect(words('office', EMPTY_SHEET)).toEqual(['0 agreed'])
    expect(barChipsOf(SEED_SHEET.counts, 'portal', true)[1]).toMatchObject({ id: 'offers', key: 'bar.offers.reads' })
    expect(barChipsOf(SEED_SHEET.counts, 'office').map((chip) => chip.tone)).toEqual(['success', 'info', 'warning'])
  })

  it('a cell: "agreed" or the offer ("waits for yes" / "new"), then the ask ("price asked" / "asked € 38")', () => {
    const gloves = SEED_SHEET.rows[3]!
    const jacket = SEED_SHEET.rows[2]!
    expect(cellChipsOf(gloves.cells[2]!, 'office').map((chip) => chip.id)).toEqual(['agreed', 'ask'])
    expect(textOf(render(createElement(AgreedChip, { chip: cellChipsOf(gloves.cells[2]!, 'office')[1]!, t: en, locale: 'en' })))).toBe('asked € 38')
    expect(en(cellChipsOf(jacket.cells[0]!, 'office')[0]!.key)).toBe('waits for yes')
    expect(en(cellChipsOf(jacket.cells[0]!, 'portal')[0]!.key)).toBe('new')
    expect(en(cellChipsOf(NORTHLINE_SHEET.rows[1]!.cells[2]!, 'portal')[0]!.key)).toBe('price asked')
    expect(cellChipsOf(SEED_SHEET.rows[1]!.cells[2]!, 'office')).toEqual([])
  })
})

describe('owr-s4-3 3.1 — what a person types', () => {
  it('a price: a number or a sum, more than 0 and 6 digits at most; empty takes it out; else refused (A6)', () => {
    expect(priceTyped('=500+20')).toEqual({ kind: 'value', value: '520.00' })
    expect(priceTyped('38')).toEqual({ kind: 'value', value: '38.00' })
    expect(priceTyped('999999')).toEqual({ kind: 'value', value: '999999.00' })
    expect(priceTyped('')).toEqual({ kind: 'empty' })
    for (const text of ['abc', '0', '-5', '1000000', '5/0']) expect(priceTyped(text), text).toEqual({ kind: 'bad' })
    expect(priceTyped('1.200')).toEqual({ kind: 'unclear', whole: '1200', decimal: '1.200' })
    expect(wishTyped('1.234,50')).toEqual({ kind: 'value', value: '1234.50' })
    expect(wishTyped('')).toEqual({ kind: 'empty' })
    expect(wishTyped('38')).toEqual({ kind: 'value', value: '38.00' })
    expect(en('refused.price')).toBe('Type a number, or a sum like =500+20.')
    expect(en('refused.wish')).toBe('Type a number, or leave it empty.')
  })

  it('the bulk percent: a number, not 0, from -99 to 1000 (A3)', () => {
    expect(percentTyped('+5')).toEqual({ kind: 'value', pct: '5' })
    expect(percentTyped('-3')).toEqual({ kind: 'value', pct: '-3' })
    expect(percentTyped('2,5')).toEqual({ kind: 'value', pct: '2.5' })
    expect(percentTyped('1000')).toEqual({ kind: 'value', pct: '1000' })
    expect(percentTyped('abc')).toEqual({ kind: 'bad' })
    expect(percentTyped('0')).toEqual({ kind: 'bad' })
    expect(percentTyped('-100')).toEqual({ kind: 'low' })
    expect(percentTyped('1001')).toEqual({ kind: 'low' })
  })
})

describe('owr-s4-3 3.1 — rows, ticks and the bulk acts’ reach', () => {
  it('one row per product + material, then the last row only for a person who may add (A13: a customer with no product = the add row only)', () => {
    expect(gridRowsOf(SEED_SHEET, true).map((row) => row.kind)).toEqual(['P', 'P', 'P', 'P', 'N'])
    expect(gridRowsOf(EMPTY_SHEET, true)).toEqual([{ key: ADD_ROW_KEY, kind: 'N', row: null }])
    expect(gridRowsOf(EMPTY_SHEET, false)).toEqual([])
    expect(mayAdd('office', OFFICE)).toBe(true)
    expect(mayAdd('office', OFFICE_READS)).toBe(false)
    expect(mayAdd('portal', BUYER)).toBe(true)
    expect(mayAdd('portal', { price: false, yes: false, ask: false })).toBe(false)
    expect(mayTick('portal', { price: false, yes: false, ask: false })).toBe(false)
  })

  it('offers, askable cells, asked wishes and priced rows', () => {
    expect(offersOf(SEED_SHEET.rows)).toEqual([{ ref: { styleId: 'st-jacket', materialValueId: 'mv-cowhide' }, stepId: 'c1-s1', version: 1 }])
    expect(askableOf([SEED_SHEET.rows[3]!]).map((cell) => cell.stepId)).toEqual(['c1-s1', 'c1-s2'])
    expect(wishAsksOf(SEED_SHEET.rows)).toEqual(['ask-1'])
    expect(wishAsksOf(NORTHLINE_SHEET.rows)).toEqual([])
    expect(pricedRefsOf(EMPTY_SHEET.rows)).toEqual([])
    expect(pricedRefsOf(SEED_SHEET.rows)).toHaveLength(4)
  })

  it('the two pickers: each product once, its materials (none for a product without leather), the first by default; a duplicate is known', () => {
    expect(productChoicesOf(SEED_SHEET.choices).map((choice) => choice.product)).toEqual(['Race suit', 'Jacket', 'Gloves', 'Hoodie'])
    expect(materialChoicesOf(SEED_SHEET.choices, 'st-hoodie')).toEqual([{ materialValueId: null, material: null }])
    expect(pickOf(SEED_SHEET.choices, { styleId: null, materialValueId: null })).toEqual({ styleId: 'st-suit', materialValueId: 'mv-kangaroo' })
    expect(pickOf(SEED_SHEET.choices, { styleId: 'st-jacket', materialValueId: 'mv-cowhide' })).toEqual({ styleId: 'st-jacket', materialValueId: 'mv-cowhide' })
    expect(pickOf(SEED_SHEET.choices, { styleId: 'st-jacket', materialValueId: 'mv-unknown' })).toEqual({ styleId: 'st-jacket', materialValueId: 'mv-kangaroo' })
    expect(pickOf([], { styleId: null, materialValueId: null })).toBeNull()
    expect(hasRow(SEED_SHEET, { styleId: 'st-jacket', materialValueId: 'mv-cowhide' })).toBe(true)
    expect(hasRow(SEED_SHEET, { styleId: 'st-jacket', materialValueId: 'mv-kangaroo' })).toBe(false)
    expect(refKey({ styleId: 'st-hoodie', materialValueId: null })).toBe('st-hoodie:')
  })
})

describe('owr-s4-3 3.1 — every toast, word for word (prototype app.js 99, 201-202, 218, 278)', () => {
  const ref = { styleId: 'st-suit', materialValueId: 'mv-kangaroo' }
  const say = (act: AgreedAct, count: number, door: AgreedDoor = 'office') => {
    const toast = toastOf(act, { ok: true, count }, door)
    return en(toast.key, toast.params)
  }

  it('the office’s acts', () => {
    expect(say({ kind: 'price', ref, stepId: 's', price: '500.00', version: 1 }, 1)).toBe('Saved. It waits for the customer’s yes.')
    expect(say({ kind: 'stepUpTo', stepId: 's', upTo: 40, version: 1 }, 1)).toBe('Saved.')
    expect(say({ kind: 'stepOut', stepId: 's', version: 1 }, 1)).toBe('The step is taken out.')
    expect(say({ kind: 'stepAdd' }, 1)).toBe('A new quantity step.')
    expect(say({ kind: 'rowAdd', ref }, 1)).toBe('Added. Type its prices.')
    expect(say({ kind: 'percent', refs: [ref], pct: '5' }, 2)).toBe('2 prices changed. They wait for the customer’s yes.')
    expect(say({ kind: 'percent', refs: [ref], pct: '5' }, 1)).toBe('1 price changed. It waits for the customer’s yes.')
    expect(say({ kind: 'percent', refs: [ref], pct: '5' }, 0)).toBe('No price to change: the ticked products have no agreed price yet.')
    expect(say({ kind: 'accept', askIds: ['a'], bulk: false }, 1)).toBe('Agreed.')
    expect(say({ kind: 'accept', askIds: ['a', 'b'], bulk: true }, 2)).toBe('2 agreed.')
    expect(say({ kind: 'accept', askIds: [], bulk: true }, 0)).toBe('Nothing to agree in the selection.')
  })

  it('the customer’s acts', () => {
    const cell = { ref, stepId: 's', version: 1 }
    expect(say({ kind: 'yes', cells: [cell], scope: 'one' }, 1, 'portal')).toBe('Agreed.')
    expect(say({ kind: 'yes', cells: [], scope: 'one' }, 0, 'portal')).toBe('Nothing to agree here.')
    expect(say({ kind: 'yes', cells: [cell, cell], scope: 'all' }, 2, 'portal')).toBe('2 prices agreed.')
    expect(say({ kind: 'yes', cells: [], scope: 'all' }, 0, 'portal')).toBe('No new price waits.')
    expect(say({ kind: 'yes', cells: [cell], scope: 'ticked' }, 1, 'portal')).toBe('1 agreed.')
    expect(say({ kind: 'ask', cells: [{ ref, stepId: 's' }], wish: '38.00', bulk: false }, 1, 'portal')).toBe('Asked. The factory answers. No price changes before that.')
    expect(say({ kind: 'ask', cells: [{ ref, stepId: 's' }], wish: null, bulk: true }, 3, 'portal')).toBe('3 asked. The factory answers.')
    expect(say({ kind: 'ask', cells: [], wish: null, bulk: true }, 0, 'portal')).toBe('Nothing to ask in the selection.')
    expect(say({ kind: 'rowAdd', ref }, 1, 'portal')).toBe('Asked. The factory answers with a price.')
  })

  it('a refusal in words, per door (the server’s 403 words), never a 500', () => {
    const refused = (why: RefusalWhy, door: AgreedDoor) => {
      const toast = toastOf({ kind: 'stepAdd' }, { ok: false, why }, door)
      return en(toast.key, toast.params)
    }
    expect(refused('forbidden', 'office')).toBe('Shown to people who see prices.')
    expect(refused('forbidden', 'portal')).toBe('Prices are not part of your access.')
    expect(refused('duplicate', 'office')).toBe('This product is in the list already.')
    expect(toastOf({ kind: 'stepAdd' }, { ok: false, why: 'failed' }, 'office').tone).toBe('danger')
  })

  it('an API error becomes its reason: DUPLICATE, stale, the act’s own words for a refused value', () => {
    expect(refusalWhyOf(new ApiError('conflict', 409, 'DUPLICATE', 'dup'), 'rowAdd')).toBe('duplicate')
    // owr-s4-2's final Shape: a duplicate row is a plain 409 conflict. owr-s4-9 (walk 17): the customer's Quantity step works; its 409 (a
    // second press, or a step added just now) is "stale" at both doors — the prices are read again — and the old refusal words are gone.
    expect(refusalWhyOf(new ApiError('conflict', 409, 'conflict', 'dup'), 'rowAdd')).toBe('duplicate')
    expect(refusalWhyOf(new ApiError('conflict', 409, 'conflict', 'This quantity step is there already. The prices are read again.'), 'stepAdd')).toBe('stale')
    // gh-s4 (glitch hunt AP-5): a row whose product or leather was archived since: "not offered any more", never "Type a number".
    expect(refusalWhyOf(new ApiError('invalid', 400, 'validation_failed', 'This product in this material cannot get an agreed price for this customer.', null, [{ path: 'body/ref', message: 'x' }]), 'price')).toBe('notOffered')
    expect(refusalWhyOf(new ApiError('invalid', 400, 'validation_failed', 'The price is not valid.', null, [{ path: 'body/price', message: 'x' }]), 'price')).toBe('price')
    expect(refusalWhyOf(new ApiError('conflict', 409, 'conflict', 'stale'), 'stepAdd')).toBe('stale')
    expect(en('refused.stale')).toBe('Somebody changed these prices just now. They are read again.')
    expect(TOAST_KEYS).not.toContain('refused.stepFactoryOnly')
    expect(Object.keys(CATALOGUE.en[NS] ?? {})).not.toContain('refused.stepFactoryOnly')
    expect(Object.keys(CATALOGUE.it[NS] ?? {})).not.toContain('refused.stepFactoryOnly')
    expect(refusalWhyOf(new ApiError('conflict', 409, 'STALE', 'stale'), 'price')).toBe('stale')
    expect(refusalWhyOf(new ApiError('invalid', 422, 'BAD_PRICE', 'bad'), 'price')).toBe('price')
    expect(refusalWhyOf(new ApiError('invalid', 422, 'BAD_STEP', 'bad'), 'stepUpTo')).toBe('step')
    expect(refusalWhyOf(new ApiError('forbidden', 403, 'forbidden', 'no'), 'yes')).toBe('forbidden')
    expect(refusalWhyOf(new ApiError('not_found', 404, 'not_found', 'gone'), 'yes')).toBe('gone')
    expect(refusalWhyOf(new Error('boom'), 'price')).toBe('failed')
  })

  it('every toast key, and every key of the part, is in English AND Italian (same keys)', () => {
    const enKeys = Object.keys(CATALOGUE.en[NS] ?? {}).sort()
    const itKeys = Object.keys(CATALOGUE.it[NS] ?? {}).sort()
    expect(enKeys.length).toBeGreaterThan(50)
    expect(itKeys).toEqual(enKeys)
    const has = (keys: readonly string[], key: string) => keys.includes(key) || keys.includes(`${key}_other`)
    for (const key of TOAST_KEYS) {
      expect(has(enKeys, key), `en ${key}`).toBe(true)
      expect(has(itKeys, key), `it ${key}`).toBe(true)
    }
  })

  it('every literal key a view of the part or a door reads exists', () => {
    const files = ['./view/AgreedGrid.tsx', './view/AgreedCells.tsx', './view/AgreedNote.tsx', './view/CustomerChips.tsx', './view/PricesShut.tsx', '../../areas/finance/agreed-prices/AgreedPricesPage.tsx', '../../portal/customer/prices/agreed/AgreedPricesPage.tsx']
    const keys = Object.keys(CATALOGUE.en[NS] ?? {})
    const has = (key: string) => keys.includes(key) || keys.includes(`${key}_other`)
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8')
      const literal = [...source.matchAll(/\bt\('([a-zA-Z.]+)'/g)].map((match) => match[1]!)
      for (const key of literal) expect(has(key), `${file}: ${key}`).toBe(true)
      // Keys built per door (`bar.offers.${door}`): both doors' words exist.
      const perDoor = [...source.matchAll(/\bt\(`([a-zA-Z.]+)\.\$\{door\}`/g)].map((match) => match[1]!)
      for (const key of perDoor) for (const door of ['office', 'portal']) expect(has(`${key}.${door}`), `${file}: ${key}.${door}`).toBe(true)
    }
  })
})

describe('owr-s4-3 3.1 — what each door may do in a cell', () => {
  const jacket = rowOf(SEED_SHEET, 2)

  it('the office with the price right types the price: "€" and a field named for its step, the offer chip "waits for yes"', () => {
    const html = priceCell(context('office', OFFICE), jacket, 'c1-s1')
    expect(html).toContain('aria-label="Price for 1 – 50 pieces"')
    expect(html).toContain('inputMode="decimal"') // owr-s4-17 (moved pin): React 19 writes the prop's own name (prototype js/sheet.js:248 `inputmode="decimal"`)
    expect(textOf(html)).toContain('waits for yes')
  })

  it('the office tick agrees to an asked price, only where the customer wished one (A4)', () => {
    const gloves = rowOf(SEED_SHEET, 3)
    expect(priceCell(context('office', OFFICE), gloves, 'c1-s3')).toContain(sums('Agree to the asked price (€ 38)'))
    expect(priceCell(context('office', OFFICE), gloves, 'c1-s1')).not.toContain('Agree to the asked price')
    expect(priceCell(context('office', OFFICE_READS), gloves, 'c1-s3')).not.toContain('Agree to the asked price')
  })

  it('an office reader without pricelists.manage reads the price, no field', () => {
    const html = priceCell(context('office', OFFICE_READS), jacket, 'c1-s1')
    expect(html).not.toContain('<input')
    expect(textOf(html)).toContain('€ 320')
  })

  it('the portal NEVER gets a price field: lock + the price, "Yes" on an offer, "Ask"', () => {
    const html = priceCell(context('portal', BUYER), jacket, 'c1-s1')
    expect(html).not.toContain('<input')
    expect(textOf(html)).toContain('€ 320')
    expect(textOf(html)).toContain('Yes')
    expect(textOf(html)).toContain('Ask')
    // An agreed cell has no Yes.
    expect(textOf(priceCell(context('portal', BUYER), jacket, 'c1-s2'))).not.toMatch(/\bYes\b/)
  })

  it('the customer’s Finance person without the answer right reads only (no Yes, no Ask)', () => {
    const html = textOf(priceCell(context('portal', { price: false, yes: false, ask: false }), jacket, 'c1-s1'))
    expect(html).not.toMatch(/\bYes\b/)
    expect(html).not.toMatch(/\bAsk\b/)
  })

  it('"Ask" opens "your wish" + "Ask" in the cell (A9): a wish field, never the price', () => {
    const asking = context('portal', BUYER, SEED_SHEET, { asking: cellKey({ styleId: 'st-jacket', materialValueId: 'mv-cowhide' }, 'c1-s1') })
    const html = priceCell(asking, jacket, 'c1-s1')
    expect(html).toContain('placeholder="price"')
    expect(html).toContain('aria-label="The price you wish (or leave it empty)"')
  })

  it('the last row: office "Add this product" · "Then type its prices."; portal "Ask the factory for a price" (A5, A10)', () => {
    const add = rowOf(SEED_SHEET, 4)
    expect(textOf(priceCell(context('office', OFFICE), add, 'c1-s1', true))).toBe('Add this product Then type its prices.')
    expect(textOf(priceCell(context('portal', BUYER), add, 'c1-s1', true))).toBe('Ask the factory for a price The factory answers with a price. Nothing changes before that.')
    expect(priceCell(context('office', OFFICE), add, 'c1-s2')).toBe('')
  })

  it('a product with a leather shows its leather; one without shows none (A12 Northline)', () => {
    expect(textOf(productCell(context('office', OFFICE), rowOf(SEED_SHEET, 0)))).toBe('Race suit Kangaroo')
    expect(productCell(context('office', OFFICE, NORTHLINE_SHEET), rowOf(NORTHLINE_SHEET, 0))).not.toContain('fw-agr-mat')
  })
})

describe('owr-s4-3 3.1 — a refused value stays typed; the shut page; the chips', () => {
  it('a refused price, wish or step keeps what was typed (the field only says it was refused)', () => {
    const source = readFileSync(new URL('./view/AgreedCells.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/const ok = await ctx\.onAskSend\(row, cell, text\)\n\s+setRefused\(!ok\)/)
    expect(source).toMatch(/onWrite: onCommit,/)
    expect(source).toMatch(/onWrite: \(text\) => onUpTo\(step, index, text\)/)
  })

  it('the grid checks what was typed before it asks its door (a bad price, wish, step or percent never reaches the API)', () => {
    const source = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/if \(typed\.kind === 'bad'\) \{\n\s+say\(refusalToastOf\('price', door\)\)\n\s+return false/)
    expect(source).toMatch(/if \(typed\.kind === 'bad'\) \{\n\s+say\(refusalToastOf\('wish', door\)\)/)
    expect(source).toMatch(/if \(typed\.kind === 'bad'\) \{\n\s+say\(refusalToastOf\('step', door\)\)/)
    expect(source).toContain("if (typed.kind === 'bad') return say(refusalToastOf('percent', door))")
    // A stored price is never emptied (owr-s4-2: "A price stays once it is typed: type another price instead.").
    expect(source).toMatch(/if \(typed\.kind === 'empty' && cell\.priceId !== null\) \{\n\s+say\(refusalToastOf\('priceStays', door\)\)/)
    expect(en('refused.priceStays')).toBe('A price stays once it is typed: type another price instead.')
  })

  it('the shut page says the lock words, per door (tu / voi in Italian)', () => {
    const office = textOf(render(createElement(PricesShut, { door: 'office' })))
    expect(office).toContain('You may not open the prices.')
    expect(office).toContain('Only a person who may see prices opens this page. Ask your admin if you need it.')
    expect(textOf(render(createElement(PricesShut, { door: 'portal' }), 'it'))).toContain('Non potete aprire i prezzi.')
    expect(textOf(render(createElement(PricesShut, { door: 'office' }), 'it'))).toContain('Non puoi aprire i prezzi.')
  })

  it('the customer chips: "All customers" pressed first, then each customer with its letter (A1)', () => {
    const html = render(createElement(CustomerChips, { customers: [{ id: 'c1', name: 'Seed Racing' }, { id: 'c3', name: 'Volta Riders' }], chosen: null, onChoose: () => undefined }))
    expect(textOf(html)).toBe('All customers S Seed Racing V Volta Riders')
    expect(html.indexOf('aria-pressed="true"')).toBeLessThan(html.indexOf('Seed Racing'))
  })

  it('the grid keeps its own scroll inside its card (A14): autoHeight in a GridCard, the product column pinned, the steps share the width', () => {
    const source = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<GridCard')
    expect(source).toContain('domLayout="autoHeight"')
    expect(source).toMatch(/colId: 'product',\n\s+headerName: t\('head\.product'\),\n\s+pinned: 'left'/)
    expect(source).toContain('flex: 1, // the steps share the card')
  })
})

describe('owr-s4-10 — the agreed grid as the design draws it (A1, A8, A13, A14)', () => {
  it('K9: with nothing to pick, both pickers show "—" with their words on hover — never an empty box or "No materi…"; with choices the first product stands picked', () => {
    const none: AgreedSheet = { ...EMPTY_SHEET, choices: [] }
    const html = productCell(context('office', OFFICE, none), rowOf(none, 0))
    expect(textOf(html).replace(/\s/g, '')).toBe('——')
    expect(html).toContain('title="No product to add."')
    expect(html).toContain('title="No material"')
    expect(textOf(html)).not.toContain('No material')
    const seeded = productCell(context('office', OFFICE, EMPTY_SHEET), rowOf(EMPTY_SHEET, 0))
    expect(textOf(seeded)).toContain('Race suit')
    expect(seeded).not.toContain('title="No product to add."')
  })

  it('K8: only the strip’s band is violet; the step heads under it read plain, as the product’s and the orders’ heads', () => {
    const source = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
    // owr-s4-20a (moved pin, look S4 K13 b; prototype css/v2.css:437): plain = NO tone on any head — the DS head on --nds-surface-raised,
    // never the slate strip tint the heads wore before (`groupOf` → `tone: 'slate'` through withGroupHeaderClass is gone)
    expect(source).not.toContain('groupToneHeaderClasses')
    expect(source).not.toContain('withGroupHeaderClass')
    expect(source).not.toContain("tone: 'slate' }")
    expect(source).not.toContain("return { group: 'steps', tone: 'violet' }")
    // owr-s4-15a (moved pin, K13): the violet band through bandClass — its tint, no 2 px edge, the 2 px solid violet line under it
    expect(source).toContain("headerClass: bandClass('violet'), headerGroupComponent: StripHead")
  })

  it('A13 (K5): a card is exactly its rows’ height — no blank band under the add row; the foot’s counts small and grey', () => {
    const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-agr \.ag-root-wrapper \{\n\s+--ag-auto-height-min-body-height: 0px;/)
    expect(css).toMatch(/\.fw-agr \.ag-layout-auto-height \.ag-grid-scrolling-rows \{\n\s+min-height: 0;/)
    expect(readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')).toContain('<span className="fw-agr-foot">')
  })

  it('A7, A11: the shut page’s sentence stands on one line (the design’s lockPage)', () => {
    const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-agr-shut \.nds-empty \.d \{\n\s+max-width: none;/)
  })
})

describe('owr-s4-13 — the agreed grid on the shared kit (look S4 K1 note, K4 rows and foot, K6 scroll hint)', () => {
  const source = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')

  it('K1: the note is lib/note (prototype js/sheet.js:266): role note, the tag, the bold first sentence, ONE paragraph, the ghost door inline after the words (office "Prices by customer", portal "Prices", the bank) — never the DS Banner', () => {
    const office = render(createElement(AgreedNote, { door: 'office', pricesHref: '/w/demo/finance/prices-by-customer' }))
    expect(office).toMatch(/^<div class="fw-note is-info has-door" role="note"><span class="fw-note-ic" aria-hidden="true"><svg[^>]*lucide-tag/)
    expect(office).toContain('<span class="fw-note-lead">One price for a product in a material, for each quantity step.</span> An order line takes the price of its quantity by itself.')
    const door = office.match(/<a [^>]*>[\s\S]*?<\/a>/)?.[0] ?? ''
    expect(door).toContain('class="nds-btn ghost fw-note-door"')
    expect(door).toContain('href="/w/demo/finance/prices-by-customer"')
    // owr-s4-15a (moved pin, look S4 K1): the design's `bank` is a banknote (index.html:65 `i-bank`), never a bank building
    expect(door).toContain('lucide-banknote')
    expect(door).not.toContain('lucide-landmark')
    expect(textOf(door)).toBe('Prices by customer')
    expect(office).not.toContain('nds-banner')
    expect(textOf(render(createElement(AgreedNote, { door: 'portal', pricesHref: '/prices' })))).toBe(
      'One price for a product in a material, for each quantity step. Your order takes the price of its quantity by itself. Ask for a price here: for a new product, for a bigger quantity, or a better price. Prices',
    )
    expect(textOf(render(createElement(AgreedNote, { door: 'portal', pricesHref: '/prices' }), 'it'))).toContain('Prezzi')
    const note = readFileSync(new URL('./view/AgreedNote.tsx', import.meta.url), 'utf8')
    expect(note).toContain("from '../../note/Note'")
    expect(note).not.toContain('Banner')
  })

  it('on a phone the product stays beside the step that is seen, so a price is never typed without its product', () => {
    // 390 px wide: the card has 352 px of room, the tick 43 and the product 130 of it. Beside them stands one whole step.
    expect([isPhoneRoom(352, 'office'), isPhoneRoom(0, 'office'), isPhoneRoom(690, 'office'), isPhoneRoom(352, 'portal')]).toEqual([true, false, false, false])
    expect([productWidthOf(352, 3, 'office'), stepWidthOf(352, 'office'), stepWidthOf(320, 'office')]).toEqual([130, 177, 176])
    expect([productWidthOf(690, 3, 'office'), stepWidthOf(690, 'office'), productWidthOf(352, 3, 'portal'), stepWidthOf(352, 'portal')]).toEqual([230, 238, 230, WIDTHS.stepPortal])
    const heights = gridRowsOf(SEED_SHEET, true).map((row) => [agreedRowHeightOf(row), agreedRowHeightOf(row, 'phone')])
    for (const [wide, phone] of heights) expect(phone).toBeGreaterThan(wide!)
    const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
    expect(css).toMatch(/max-width: 760px\) \{\s+\.fw-agr \.nds-ag-nexus \.ag-grid-pinned-left-cells \{\s+position: sticky/)
  })

  it('K4: a product row is the design’s 46 px (prototype css/v2.css:658 `.sheet.pl td{height:46px}`), the add row 50 px (v2.css:667) — never the DS media row (52)', () => {
    expect(AGREED_ROW_PX).toBe(46)
    expect(AGREED_ADD_ROW_PX).toBe(50)
    // A row with something that waits is higher: it says under its price which one counts until then.
    expect(gridRowsOf(SEED_SHEET, true).map((row) => agreedRowHeightOf(row))).toEqual([...SEED_SHEET.rows.map((row) => (row.cells.some((cell) => cell.ask && (cell.price !== null || cell.ask.wish !== null)) ? AGREED_WAITS_ROW_PX : 46)), 50])
    expect(agreedRowHeightOf(undefined)).toBe(46)
    expect(source).toContain('rowHeight={AGREED_ROW_PX}')
    expect(source).toContain('getRowHeight={rowHeight}')
    // A phone that is turned keeps its table (its ticks, a price half typed): only the heights are asked again.
    expect(source).toMatch(/api\.resetRowHeights\(\)\s+\}, \[phone\]\)/)
    expect(source).not.toMatch(/key=\{phone/)
    // The customer's new price: its word, its price and two buttons are two lines in a narrow cell; the office's cell is one.
    const offer = { kind: 'P', row: { cells: [{ stepId: 's', state: 'OFFER', price: '530.0000', ask: null, yesWaits: false }] } } as never
    expect([agreedRowHeightOf(offer, 'portal'), agreedRowHeightOf(offer)]).toEqual([AGREED_WAITS_ROW_PX, 46])
    expect(source).not.toContain('rows="media"')
  })

  it('K4 foot: "n products · n quantity steps" 12.5 px grey, the lock sentence 12 px (prototype css/v2.css:468 `.sheetfoot`, base.css:63 `.small`)', () => {
    expect(css).toMatch(/\.fw-agr-foot \{\n\s+color: var\(--nds-text-2\);\n\s+font-size: var\(--nds-font-size-sm-plus\);/)
    expect(css).toMatch(/\.fw-agr-lock \{[^}]*color: var\(--nds-text-2\);\n\s+font-size: var\(--nds-font-size-sm\);/)
  })

  it('K6: the scroll hint (lib/scroll-hint) wraps the grid inside its card and reads the grid’s own viewport — no second scroll box (prototype js/sheet.js:256, js/app.js:323)', () => {
    expect(source).toContain("import { SHEET_HEAD_PX, SHEET_SCROLLER, SHEET_STRIP_PX } from '../../prices-sheet/model'")
    expect(source).toContain('<ScrollHint scroller={SHEET_SCROLLER}>')
    const hint = source.slice(source.indexOf('<ScrollHint'), source.indexOf('</ScrollHint>'))
    expect(hint).toContain('<NexusGrid<GridRow>')
    expect(hint).toContain('domLayout="autoHeight"')
    expect(source.indexOf('<ScrollHint')).toBeGreaterThan(source.indexOf('<GridCard'))
  })
})

describe('owr-s4-14a — K9: the add row as the design (A1, A8, A14; prototype js/sheet.js:260-261, css/v2.css:445, :460-461)', () => {
  const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
  const grid = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/AgreedCells.tsx', import.meta.url), 'utf8')

  it('the pickers stand on the first product + material NOT on the card yet; a product the person picks takes its first material not on the card', () => {
    // Seed Racing holds Race suit (both leathers), Jacket Cowhide and Gloves Kangaroo: Jacket Kangaroo is the first one left.
    expect(pickOf(SEED_SHEET.choices, { styleId: null, materialValueId: null }, SEED_SHEET.rows)).toEqual({ styleId: 'st-jacket', materialValueId: 'mv-kangaroo' })
    // Volta Riders holds Race suit Kangaroo: Race suit stays the product, its Cowhide stands picked.
    expect(pickOf(VOLTA_SHEET.choices, { styleId: null, materialValueId: null }, VOLTA_SHEET.rows)).toEqual({ styleId: 'st-suit', materialValueId: 'mv-cowhide' })
    expect(pickOf(SEED_SHEET.choices, { styleId: 'st-jacket', materialValueId: null }, SEED_SHEET.rows)).toEqual({ styleId: 'st-jacket', materialValueId: 'mv-kangaroo' })
    // The person's own pick stays, even one on the card (a press says "This product is in the list already.").
    expect(pickOf(SEED_SHEET.choices, { styleId: 'st-jacket', materialValueId: 'mv-cowhide' }, SEED_SHEET.rows)).toEqual({ styleId: 'st-jacket', materialValueId: 'mv-cowhide' })
    // Every choice on the card: the first one stands picked, as the design draws it; no choice at all: none.
    expect(pickOf(NORTHLINE_SHEET.choices, { styleId: null, materialValueId: null }, NORTHLINE_SHEET.rows)).toEqual({ styleId: 'st-hoodie', materialValueId: null })
    expect(pickOf([], { styleId: null, materialValueId: null }, SEED_SHEET.rows)).toBeNull()
    expect(grid).toContain('pickOf(sheet.choices, picked, sheet.rows)')
  })

  it('"Add this product" / "Ask the factory for a price" are never faded: only their own wait holds them; office plain, portal primary (js/sheet.js:261)', () => {
    const none: AgreedSheet = { ...EMPTY_SHEET, choices: [] }
    const office = priceCell(context('office', OFFICE, none, { pick: null }), rowOf(none, 0), 'c5-s1', true)
    expect(textOf(office)).toContain('Add this product')
    expect(office).not.toContain('aria-disabled')
    // Nothing to pick: the office reads where the way out is; with products, what comes next.
    expect(textOf(office)).toContain('A product stands here when its page says in which leathers it can be made: How it is made › The materials in full.')
    expect(textOf(priceCell(context('office', OFFICE, EMPTY_SHEET), rowOf(EMPTY_SHEET, 0), 'c5-s1', true))).toContain('Then type its prices.')
    // owr-s4-20a (moved pin, look S4 K9; js/sheet.js:261 `btn sm`): the DS sm button (at 30 px: agreed-grid.css), never the 23 px xs
    expect(office).toContain('class="nds-btn sm"')
    expect(office).not.toContain('nds-btn xs')
    const portal = priceCell(context('portal', BUYER, EMPTY_SHEET), rowOf(EMPTY_SHEET, 0), 'c5-s1', true)
    expect(textOf(portal)).toContain('Ask the factory for a price')
    expect(portal).not.toContain('aria-disabled')
    expect(portal).toContain('class="nds-btn primary sm"')
    expect(portal).not.toContain('nds-btn primary xs')
    const busy = priceCell(context('office', OFFICE, EMPTY_SHEET, { busy: new Set(['add']) }), rowOf(EMPTY_SHEET, 0), 'c5-s1', true)
    expect(busy).toContain('aria-disabled="true"')
    expect(cells).not.toContain("!ctx.pick ? t('add.noChoice')")
  })

  it('a press with no product to pick says "No product to add."; after an add the pickers move on to the next product', () => {
    expect(NO_CHOICE_TOAST).toEqual({ key: 'add.noChoice', tone: 'info' })
    expect(en(NO_CHOICE_TOAST.key)).toBe('No product to add.')
    expect(it_(NO_CHOICE_TOAST.key)).toBe('Nessun prodotto da aggiungere.')
    expect(grid).toContain('if (!ref) return say(NO_CHOICE_TOAST)')
    expect(grid).toContain("void run(act, 'add').then((ok) => ok && setPicked({ styleId: null, materialValueId: null }))")
  })

  it('the "+" is solid (v2.css:460-461 `.rb.n`: 20 px, the primary fill and border) and the add row a pale primary tint with its 2 px line (v2.css:445)', () => {
    expect(css).toMatch(/\.fw-agr-plus \{[^}]*width: 20px;\n\s+height: 20px;\n\s+border: 1px solid var\(--nds-primary\);[^}]*background: var\(--nds-primary\);\n\s+color: var\(--nds-text-inverse\);/)
    expect(css).not.toMatch(/\.fw-agr-plus \{[^}]*background: var\(--nds-primary-soft\)/)
    expect(css).toMatch(/\.fw-agr \.ag-row\.fw-agr-row\.is-add \{\n\s+background: color-mix\(in srgb, var\(--nds-primary\) 5%, var\(--nds-surface\)\);\n\s+box-shadow: inset 0 -2px 0 var\(--nds-primary-soft\);/)
    expect(grid).toContain("params.data?.kind === 'N' ? 'fw-agr-row is-add' : 'fw-agr-row'")
  })
})

describe('owr-s4-15a — look round 3 (K12 shut card, K13 lines and heads, K14 foot lock, the door’s banknote)', () => {
  const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
  const grid = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
  /** The declarations of the rule whose selector is exactly `selector`. */
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }

  it('K12: the shut card is FLAT as the design’s lockPage (ui.js:185 a plain `.card`; base.css:169, v2.css:591-594): 1 px line, corner 12, the faint lift — never the DS card shadow', () => {
    const card = ruleOf('.fw-agr-shut')
    expect(card).toContain('border: 1px solid var(--nds-border-subtle);')
    expect(card).toContain('border-radius: var(--nds-radius-2xl);')
    expect(card).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.05), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.04);')
    expect(card).not.toContain('--nds-shadow-card')
    expect(ruleOf('.dark .fw-agr-shut')).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.25);')
    expect(css).not.toMatch(/\.fw-agr-shut \{[^}]*--nds-shadow-card/)
    // the four price pages draw this one card when shut
    expect(render(createElement(PricesShut, { door: 'office' }))).toMatch(/^<div class="fw-agr-shut"><div class="nds-empty/)
  })

  it('K12 (phone): the words keep the start alignment of the design’s `.empty` — one line stands centred, a wrapped reason reads left-aligned', () => {
    const empty = ruleOf('.fw-agr-shut .nds-empty')
    // owr-s4-20a (moved pin, look S4 K12): the design's `.empty` air, 36 px 12 px (css/v2.css:608), inside the card's own 16 px 18 px
    expect(empty).toContain('padding: calc(var(--nds-space-24) + var(--nds-space-12)) var(--nds-space-12);')
    expect(empty).not.toContain('var(--nds-space-48)')
    expect(empty).toContain('text-align: start;')
    expect(ruleOf('.fw-agr-shut .nds-empty .d')).toContain('max-width: none;')
  })

  it('K13: the heads row 40 px and the strip 30 px (v2.css:436, :438), as the Prices sheet', () => {
    // On a phone the field of a step is 44 px high: its row has the room for it.
    expect(grid).toContain('headerHeight={phone ? AGREED_PHONE_PX.head : SHEET_HEAD_PX}')
    expect(AGREED_PHONE_PX.head).toBeGreaterThanOrEqual(44 + 8)
    // Word, field, which price counts (two lines for a long sum), and the yes: 142 px, measured at 390 and 320.
    expect(AGREED_PHONE_PX.waits).toBeGreaterThanOrEqual(142 + 4)
    expect(ruleOf('.fw-agr.is-phone .fw-agr-counts .fw-agr-small')).toContain('white-space: normal;')
    expect(grid).toContain('groupHeaderHeight={SHEET_STRIP_PX}')
  })

  it('K13: each band its tint and a 2 px line in its SOLID tone under it — slate · violet · slate (v2.css:438, js/sheet.js:256) — and no 2 px edge of its own', () => {
    expect(grid).toContain("const bandClass = (tone: 'slate' | 'violet'): string[] => [...groupToneClasses(tone, false), 'fw-agr-stripband', `fw-agr-stripband-${tone}`]")
    expect(grid).toContain("headerClass: bandClass('slate'), children: [product]")
    expect(grid).toContain("headerClass: bandClass('slate'), children: [lines]")
    expect(grid).not.toContain("headerClass: groupToneClasses('slate')")
    expect(grid).not.toContain("headerClass: groupToneClasses('violet')")
    expect(ruleOf('.fw-agr .ag-header-group-cell.fw-agr-stripband')).toContain('box-shadow: inset 0 -2px 0 var(--fw-agr-stripband-solid);')
    expect(ruleOf('.fw-agr-stripband-slate')).toContain('--fw-agr-stripband-solid: var(--nds-grid-tone-slate-solid);')
    expect(ruleOf('.fw-agr-stripband-violet')).toContain('--fw-agr-stripband-solid: var(--nds-grid-tone-violet-solid);')
    // never the page head's band (`.fw-agr-band`, FinancePageHead): another name
    expect(grid).not.toContain("'fw-agr-band'")
  })

  it('K13: a 1 px line after every cell — rows, the add row’s three, the heads and the strip (v2.css:436) — the product’s edge ONE 1 px --nds-border line (:441), group edges 1 px', () => {
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-root-wrapper')).toContain('--ag-column-border: 1px solid var(--nds-border-subtle);')
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-root-wrapper')).toContain('--ag-pinned-column-border: 1px solid var(--nds-border);')
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-header-cell,\n.fw-agr .nds-ag-wrap .ag-header-group-cell')).toContain('--ag-header-column-border: 1px solid var(--nds-border-subtle);')
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-header-cell,\n.fw-agr .nds-ag-wrap .ag-header-group-cell')).toContain('--ag-header-column-border-height: 100%;')
    // owr-s4-20a (moved pins, look S4 K13 a / b): the product's last head and its band DRAW the edge (1 px --nds-border) — never `none`;
    // no head carries a tone any more, so the rule that took the DS's 2 px start mark off a head is gone with it
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-header-cell.ag-header-cell-last-left-pinned,\n.fw-agr .nds-ag-wrap .ag-grid-pinned-left-cells .ag-header-group-cell.fw-agr-stripband')).toContain('--ag-header-column-border: 1px solid var(--nds-border);')
    expect(css).not.toContain('--ag-header-column-border: none;')
    expect(ruleOf('.fw-agr .nds-ag-nexus .ag-header-cell.nds-ag-head-tone--start')).toBe('')
    // the add row spans its first step cell over every step: its right line falls before Orders (the design's three lines)
    expect(grid).toContain("colSpan: index === 0 ? (cell: { data?: GridRow }) => (cell.data?.kind === 'N' ? steps.length : 1) : undefined")
    // the rows keep the design's heights (K4: 46 px, the add row 50)
    expect(AGREED_ROW_PX).toBe(46)
    expect(AGREED_ADD_ROW_PX).toBe(50)
  })

  it('K14: the foot’s lock keeps its 12 px at the start of the first line and the words wrap under it (js/sheet.js:262; base.css:62 `.ic{flex:none}`)', () => {
    const lock = ruleOf('.fw-agr-lock')
    expect(lock).toContain('display: block;')
    expect(lock).not.toContain('inline-flex')
    const icon = ruleOf('.fw-agr-lock > svg')
    expect(icon).toContain('display: inline-block;')
    expect(icon).toContain('flex: none;')
    expect(icon).toContain('vertical-align: middle;')
    expect(grid).toContain('<Lock size={12} aria-hidden />')
  })

  it('the door of both notes is the design’s banknote (office "Prices by customer", portal "Prices")', () => {
    for (const door of ['office', 'portal'] as const) {
      const html = render(createElement(AgreedNote, { door, pricesHref: '/x' }))
      const link = html.match(/<a [^>]*>[\s\S]*?<\/a>/)?.[0] ?? ''
      expect(link, door).toContain('lucide-banknote')
      expect(link, door).not.toContain('lucide-landmark')
    }
  })
})

describe('owr-s4-20a — look round 4 (K9 add-row button, K12 shut card, K13 edge + heads + shadow, K20 card bar, K21 card + foot)', () => {
  const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
  const grid = readFileSync(new URL('./view/AgreedGrid.tsx', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/AgreedCells.tsx', import.meta.url), 'utf8')
  const shut = readFileSync(new URL('./view/PricesShut.tsx', import.meta.url), 'utf8')
  /** The declarations of the FIRST rule whose selector is exactly `selector`. */
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }

  it('K9: the add row’s button is the design’s `btn sm` — 30 px, 12.5 px, 0 11 px (js/sheet.js:261, css/base.css:136): the DS sm button at the DS’s 30 px control height, its icon 14 px as the card’s other sm buttons', () => {
    const office = priceCell(context('office', OFFICE, EMPTY_SHEET), rowOf(EMPTY_SHEET, 0), 'c5-s1', true)
    expect(office).toContain('<button type="button" class="nds-btn sm"')
    expect(textOf(office)).toContain('Add this product')
    const portal = priceCell(context('portal', BUYER, EMPTY_SHEET), rowOf(EMPTY_SHEET, 0), 'c5-s1', true)
    expect(portal).toContain('<button type="button" class="nds-btn primary sm"')
    expect(textOf(portal)).toContain('Ask the factory for a price')
    expect(cells).toContain("<Button size=\"sm\" variant={door === 'office' ? 'secondary' : 'primary'} heldReason={ctx.busy.has('add') ? t('busy') : null} onClick={ctx.onAdd}>")
    expect(cells).toContain('{door === \'office\' ? <Plus size={14} aria-hidden /> : <MessageSquare size={14} aria-hidden />}')
    expect(ruleOf('.fw-agr-addrow .nds-btn.sm')).toContain('height: var(--nds-control-h-md); /* 30px */')
  })

  it('K12: the shut card as the design’s lockPage (ui.js:185) — the card’s 16 px 18 px (base.css:169; phone 14 px, v2.css:394), the `.empty` 36 px 12 px with its parts 8 px apart (v2.css:608, base.css:191), title 600 and reason in the muted text at the page’s size and line (13 px office, 16 px portal; 1.45)', () => {
    expect(ruleOf('.fw-agr-shut')).toContain('padding: var(--nds-space-16) var(--nds-space-18);')
    expect(css).toMatch(/@media \(max-width: 719px\) \{\n\s+\.fw-agr-shut \{\n\s+padding: var\(--nds-space-14\);\n\s+\}\n\}/)
    const empty = ruleOf('.fw-agr-shut .nds-empty')
    expect(empty).toContain('gap: var(--nds-space-8);')
    expect(empty).toContain('padding: calc(var(--nds-space-24) + var(--nds-space-12)) var(--nds-space-12);')
    expect(empty).toContain('color: var(--nds-text-2);')
    expect(empty).toContain('font-size: var(--nds-density-font-body);')
    expect(empty).toContain('line-height: 1.45;')
    expect(empty).toContain('text-align: start;')
    const icon = ruleOf('.fw-agr-shut .nds-empty .ico')
    expect(icon).toContain('width: 52px;')
    expect(icon).toContain('height: 52px;')
    expect(icon).toContain('margin-bottom: 0;')
    expect(icon).toContain('background: var(--nds-primary-soft);')
    const title = ruleOf('.fw-agr-shut .nds-empty .t')
    expect(title).toContain('margin-bottom: 0;')
    expect(title).toContain('color: inherit;')
    expect(title).toContain('font-size: inherit;')
    expect(title).toContain('font-weight: var(--nds-font-weight-semibold);')
    const reason = ruleOf('.fw-agr-shut .nds-empty .d')
    expect(reason).toContain('max-width: none;')
    expect(reason).toContain('color: inherit;')
    expect(reason).toContain('font-size: inherit;')
    expect(reason).toContain('line-height: inherit;')
    // the lock 26 px (v2.css:608 `.empty > .ic{width:26px;height:26px}`), never 28
    expect(shut).toContain('<Lock size={26} aria-hidden />')
    const html = render(createElement(PricesShut, { door: 'office' }))
    expect(html).toMatch(/^<div class="fw-agr-shut"><div class="nds-empty"><div class="ico"><svg[^>]*width="26" height="26"[^>]*lucide-lock/)
    expect(textOf(html)).toBe('You may not open the prices. Only a person who may see prices opens this page. Ask your admin if you need it.')
  })

  it('K13 a: the product’s edge runs through the strip and the heads too — its last head and its band draw the 1 px --nds-border line (v2.css:441 `.sheet .ci`)', () => {
    const edge = ruleOf('.fw-agr .nds-ag-wrap .ag-header-cell.ag-header-cell-last-left-pinned,\n.fw-agr .nds-ag-wrap .ag-grid-pinned-left-cells .ag-header-group-cell.fw-agr-stripband')
    expect(edge).toContain('--ag-header-column-border: 1px solid var(--nds-border);')
    // the band in the pinned part is the product's: the strip's bands carry `fw-agr-stripband`
    expect(grid).toContain("{ groupId: 'product-band', headerName: t('strip.product'), headerClass: bandClass('slate'), children: [product] }")
    expect(grid).toContain("const bandClass = (tone: 'slate' | 'violet'): string[] => [...groupToneClasses(tone, false), 'fw-agr-stripband', `fw-agr-stripband-${tone}`]")
    // the rows keep theirs (AG's pinned column border), the other lines stay the 1 px subtle ones
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-root-wrapper')).toContain('--ag-pinned-column-border: 1px solid var(--nds-border);')
    expect(css).not.toContain('--ag-header-column-border: none;')
  })

  it('K13: the pinned part’s 4 px shadow on every row (v2.css:441 `box-shadow:4px 0 6px -3px rgb(20 28 38 / .10)`; 15a open point 3) — the DS’s shadow colour', () => {
    expect(ruleOf('.fw-agr .nds-ag-wrap .ag-grid-pinned-left-cells')).toContain('box-shadow: 4px 0 6px -3px rgb(var(--nds-shadow-rgb) / 0.1);')
  })

  it('K13 b: the heads row wears no tone — the DS head on --nds-surface-raised (v2.css:437), never the slate strip tint; only the strip’s bands are tinted', () => {
    expect(grid).toMatch(/\{ groupId: 'orders-band', headerName: t\('strip\.orders'\), headerClass: bandClass\('slate'\), children: \[lines\] \},\n\s+\]\n\s+return bands\n/)
    expect(grid).not.toContain('groupToneHeaderClasses')
    expect(grid).not.toContain('withGroupHeaderClass')
    expect(grid).not.toContain('const groupOf')
    expect(ruleOf('.fw-agr .nds-ag-nexus .ag-header-cell.nds-ag-head-tone--start')).toBe('')
  })

  it('K20: the card’s top bar as the design’s `.sheetbar` — 8 px 12 px (v2.css:430), its sm buttons 30 px (v2.css:431): 46 px; the bulk bar keeps its own', () => {
    expect(ruleOf('.fw-agr-card > .nds-toolbar:first-child')).toContain('padding: var(--nds-space-8) var(--nds-space-12);')
    expect(ruleOf('.fw-agr-card > .nds-toolbar:first-child .nds-btn.sm')).toContain('height: var(--nds-control-h-md); /* 30px */')
    // the top bar comes first in the card's toolbar slot, the bulk bar after it
    expect(grid).toMatch(/toolbar=\{\n\s+<>\n\s+\{topBar\}\n\s+\{bulkBar\}\n\s+<\/>\n\s+\}/)
    expect(grid).toContain('className="fw-agr-card"')
    expect(grid).toContain('<Button size="sm" heldReason={busy.has(\'step:new\') ? t(\'busy\') : null} onClick={onStepAdd}>')
  })

  it('K21: the card’s edge 1 px --nds-border-subtle with the faint lift (base.css:169, v2.css:591-594); the foot at least 44 px, 6 px 12 px (v2.css:468)', () => {
    const card = ruleOf('.nds-gridcard.fw-agr-card')
    expect(card).toContain('border-color: var(--nds-border-subtle);')
    expect(card).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.05), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.04);')
    expect(ruleOf('.dark .nds-gridcard.fw-agr-card')).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.25);')
    const foot = ruleOf('.fw-agr .nds-grid-footstrip')
    expect(foot).toContain('box-sizing: border-box;')
    expect(foot).toContain('min-height: 44px;')
    expect(foot).toContain('padding: var(--nds-space-6) var(--nds-space-12);')
    expect(grid).toContain('<GridFooterStrip>')
  })
})

describe('owr-buildc-f12 — the add row’s pickers (walk W18; prototype sheet.js:257)', () => {
  const css = readFileSync(new URL('./agreed-grid.css', import.meta.url), 'utf8')
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }

  it('the product picker carries its own class and the picked product’s whole name as its title; the material picker none of it', () => {
    const long: AgreedSheet = { ...EMPTY_SHEET, choices: [{ styleId: 'st-long', product: 'Seed leather jacket with a long name', materialValueId: 'mv-cowhide', material: 'Cowhide' }] }
    const html = productCell(context('office', OFFICE, long), rowOf(long, 0))
    expect(html).toContain('class="fw-agr-pick fw-agr-pick-product"')
    expect(html).toContain('title="Seed leather jacket with a long name"')
    expect(html.match(/fw-agr-pick-product/g)?.length).toBe(1)
    // the second product picked: its name is the title
    const second = productCell(context('office', OFFICE, EMPTY_SHEET, { pick: { styleId: 'st-jacket', materialValueId: 'mv-cowhide' } }), rowOf(EMPTY_SHEET, 0))
    expect(second).toContain('title="JACKET · Jacket"') // owr-s4-ns-16b (pin moved): the code before the name, as the saved row's title
    // nothing to pick: the words of "—" stay its title (K9)
    const none = productCell(context('office', OFFICE, { ...EMPTY_SHEET, choices: [] }), rowOf({ ...EMPTY_SHEET, choices: [] }, 0))
    expect(none).toContain('title="No product to add."')
  })

  it('never half and half: the product picker takes the room left (flex 1 1 auto), the material picker keeps its own width (at most half the row)', () => {
    // owr-buildc-f12 (pin moved; W18): was `.fw-agr-add .nds-select { flex: 1 1 0; }` for both pickers
    const both = ruleOf('.fw-agr-add .nds-select')
    expect(both).toContain('flex: none;')
    expect(both).toContain('max-width: 50%;')
    expect(both).not.toContain('flex: 1 1 0;')
    const product = ruleOf('.fw-agr-add .nds-select:has(> .fw-agr-pick-product)')
    expect(product).toContain('flex: 1 1 auto;')
    expect(product).toContain('max-width: none;')
  })
})

describe('owr-s4-ns-16b — two products of one name are told apart in the add row (no-stops 16-b; walk W18)', () => {
  const twins: AgreedSheet = {
    ...EMPTY_SHEET,
    choices: [
      { styleId: 'st-a', product: 'Race suit', productCode: 'RS-01', materialValueId: 'mv-cowhide', material: 'Cowhide' },
      { styleId: 'st-b', product: 'race  suit ', productCode: 'RS-02', materialValueId: 'mv-cowhide', material: 'Cowhide' },
      { styleId: 'st-c', product: 'Gloves', productCode: 'GL-01', materialValueId: 'mv-kangaroo', material: 'Kangaroo' },
      { styleId: 'st-d', product: 'TEE-09', productCode: 'TEE-09', materialValueId: null, material: null },
      { styleId: 'st-e', product: 'Hoodie', materialValueId: null, material: null },
    ],
  }

  it('says the code in the option only when another product has the same name (case and spaces aside); the title always says it', () => {
    expect(productChoicesOf(twins.choices).map((choice) => [choice.words, choice.title])).toEqual([
      ['Race suit · RS-01', 'RS-01 · Race suit'],
      ['race  suit  · RS-02', 'RS-02 · race  suit '],
      ['Gloves', 'GL-01 · Gloves'],
      ['TEE-09', 'TEE-09'], // a product named by its code never says it twice
      ['Hoodie', 'Hoodie'], // an answer without the code reads as before
    ])
    // the design's short words stay short: no product of the seed shares a name
    expect(productChoicesOf(SEED_SHEET.choices).map((choice) => choice.words)).toEqual(['Race suit', 'Jacket', 'Gloves', 'Hoodie'])
  })

  it('draws the options with the code and the picked one’s title "code · name"', () => {
    const html = productCell(context('office', OFFICE, twins, { pick: { styleId: 'st-b', materialValueId: 'mv-cowhide' } }), rowOf(twins, 0))
    expect(html).toContain('>Race suit · RS-01</option>')
    expect(html).toContain('>race  suit  · RS-02</option>')
    expect(html).toContain('>Gloves</option>')
    expect(html).toContain('title="RS-02 · race  suit "')
  })
})

describe('a price that is half typed', () => {
  const field = (typed: Map<string, HalfTyped>, value = '560.0000') => render(createElement(MoneyField, { typed, id: 'a', value, placeholder: '—', label: 'Price', busy: false, onCommit: async () => true }))

  it('is taken over by the field that the table draws anew; the rule itself: lib/typed-cell/field', () => {
    expect(field(new Map([['a', { text: '77', began: '560', inside: true, waits: false }]]))).toContain('value="77"')
    expect(field(new Map())).toContain('value="560')
    // What waits for an answer is marked.
    expect(field(new Map([['a', { text: '77', began: '530', inside: false, waits: true }]]))).toContain('aria-invalid="true"')
    expect(field(new Map())).not.toContain('aria-invalid')
  })

  it('shows its cents after the reader\'s own mark, as the page writes the price beside it', () => {
    expect(field(new Map(), '1240.5000')).toContain('value="1240.5"')
    expect(render(createElement(MoneyField, { id: 'a', value: '1240.5000', placeholder: '—', label: 'Prezzo', busy: false, onCommit: async () => true }), 'it')).toContain('value="1240,5"')
    // What is typed with either mark is known as the same price: leaving the field writes nothing.
    const source = readFileSync(new URL('./view/AgreedCells.tsx', import.meta.url), 'utf8')
    expect(source).toContain('says: typedShown(plainAmount(value), locale), onWrite: onCommit, plain: (text) => typedShown(pricePlain(text), locale)')
  })

  it('no field of the grid takes over what the server says by itself: both ask the one rule', () => {
    const cells = readFileSync(new URL('./view/AgreedCells.tsx', import.meta.url), 'utf8')
    expect(cells.match(/useTypedField\(/g)).toHaveLength(2)
    expect(cells).not.toMatch(/setText\((plainAmount|step)/)
  })
})
