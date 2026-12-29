import { AGREED_WORDS } from '@nexus/factory-domain/pricing/agreed'
import { PRICES_WRITE_WORDS, priceRefusalWords } from '@nexus/factory-domain/pricing/write-words'
import { readFileSync } from 'node:fs'
import { createElement, Fragment } from 'react'
import { describe, expect, it } from 'vitest'
import type { RowVerb } from '@nexus/ui/grid'
import { OFFICE_DRAFT_WORDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { ApiError } from '../api/errors'
import { CATALOGUE, catalogueFor, createTranslator } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { DRAFT_21, EMPTY_PRICES, OFFICE_PRICES, ORDER_14, ORDER_15, PORTAL_PRICES } from './fixtures'
// owr-s4-35 (full list row 1): each door's own addresses, the "+" (`add`) among them.
import { officeOrderHref } from '../../areas/finance/prices-by-customer/model'
import { portalActsOf, portalOrderHref } from '../../portal/customer/prices/sheet/model'
import { begunCells } from '../typed-cell/model'
import { euroWords, plainAmount, sameAmount } from './decimal-sum'
import {
  ADD_PIECE_STATUS,
  ADD_PIECE_TERMS,
  COLUMN_WIDTH,
  GROUP_TONE,
  NS,
  NUMBER_COLUMNS,
  PRICE_ROW_PX,
  SHEET_HEAD_PX,
  SHEET_SCROLLER,
  SHEET_STRIP_PX,
  SHEET_TOTALS_PX,
  TOAST_KEYS,
  addPieceHrefOf,
  afterFailedRead,
  cardSubOf,
  changedKeysOf,
  columnsOf,
  csvOf,
  draftRefusalOf,
  equalOf,
  factoryTagOf,
  groupsOf,
  isCardsRoom,
  isPriceTab,
  kpiTilesOf,
  lineKey,
  listTipOf,
  lockedGroupOf,
  mainActOf,
  mayAddPiece,
  mayBack,
  mayDeleteDraft,
  mayTypeOurs,
  mayTypeOwn,
  cardEqualOf,
  orderEqualOf,
  orderKey,
  orderNameOf,
  orderPictureOf,
  orderStepsOf,
  pieceNoOf,
  priceRowHeightOf,
  priceTyped,
  readTermsKey,
  refusalToastOf,
  refusalWhyOf,
  refusedAnswerOf,
  sheetFaceOf,
  sheetRowsOf,
  sideActOf,
  takeableOf,
  toastOf,
  totalsOf,
  touchesPrices,
  type PricesDoor,
} from './model'
import { priceOrderSchema, type PriceOrder, type PricesRead } from './schema'
import { fixedDepartments } from '../department/model'
import { PriceCards } from './view/PriceCards'
import { PriceKpis } from './view/PriceKpis'
import { PricesNote } from './view/PricesNote'
import { IdentityCell, OrderPicture, ValueCell, actColumnOf, type GridRow, type PricesContext } from './view/PriceCells'
import { sums } from '../testing/sums'

/**
 * owr-s4-4 step 4.1 — THE PRICES SHEET (one part, two doors): a typed price in Decimal and its three refusals, the factory price's tag per
 * source and door, the equal states, the totals in Decimal, the columns and strip per door, who types where, KPI words, the rows that
 * flash, every toast word for word, the phone cards. Look rows P1–P15 (design/order-workflow-rest-2026-11-29/look/S4-prices.md).
 */

const en = createTranslator('en', catalogueFor('en', NS, 'office'))
const it_ = createTranslator('it', catalogueFor('it', NS, 'office'))
const SEED = { id: 'party-c1', code: 'SEED', name: 'Seed Racing' }
const order14 = ORDER_14('Your order 14', null)
const [equalLine, unequalLine, openLine] = order14.lines
const draft = DRAFT_21('', null) // owr-s4-10: the portal's draft carries no number
const byHand = ORDER_15('SEED-SO-0110', SEED)

describe('owr-s4-4 4.1 — a typed price (prototype sheetSetLine yprice / fprice)', () => {
  it('a number or a sum is worked out in Decimal: =480+20 → 500.00, 0.1+0.2 → 0.30 exactly', () => {
    expect(priceTyped('=480+20')).toEqual({ kind: 'value', value: '500.00' })
    expect(priceTyped('0.1+0.2')).toEqual({ kind: 'value', value: '0.30' })
    expect(priceTyped('0')).toEqual({ kind: 'value', value: '0.00' })
    expect(priceTyped('999999')).toEqual({ kind: 'value', value: '999999.00' })
    expect(priceTyped('')).toEqual({ kind: 'empty' })
  })

  it('refused with the design’s words (P6), the typed value stays', () => {
    expect(priceTyped('-5')).toEqual({ kind: 'negative' })
    expect(priceTyped('−5')).toEqual({ kind: 'negative' })
    expect(priceTyped('=480-500')).toEqual({ kind: 'negative' })
    expect(priceTyped('1000000')).toEqual({ kind: 'big' })
    expect(priceTyped('abc')).toEqual({ kind: 'bad' })
    expect(en(refusalToastOf('price', 'portal').key)).toBe('Type a number, or a sum like =480+20.')
    expect(en(refusalToastOf('negative', 'portal').key)).toBe('A price cannot be under 0.')
    expect(en(refusalToastOf('big', 'portal').key)).toBe('A price has 6 digits at most: up to € 999,999.')
    const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toMatch(/if \(refused \|\| typed\.kind === 'unclear'\) \{\n\s+typedRef\.current\.set\(cell, raw\)/)
    expect(sheet).toContain('const typed = typedRef.current.get(`${row.key}|${id}`)')
  })
})

describe('owr-s4-4 4.1 — the factory price’s tag and the equal states', () => {
  it('agreed · offered · by hand (office) / special (portal); a list price has NO tag (owr-s4-10: it is no agreed price), its hover says the list; no price, no tag', () => {
    const word = (line: typeof equalLine, door: PricesDoor) => {
      const tag = factoryTagOf(line!, door)
      return tag ? en(tag.key) : null
    }
    expect(word(equalLine, 'portal')).toBe('agreed')
    expect(word(draft.lines[0], 'portal')).toBe('offered')
    expect(word(byHand.lines[0], 'office')).toBe('by hand')
    expect(word(byHand.lines[0], 'portal')).toBe('special')
    expect(word(openLine, 'office')).toBeNull()
    // owr-s4-10 (the "agreed" bug: lines tagged "agreed" while the customer's Agreed prices page held 0 prices): moved pin, it was "agreed".
    const list = { ...equalLine!, factory: { ...equalLine!.factory, source: 'LIST' as const } }
    expect(word(list, 'office')).toBeNull()
    expect(word(list, 'portal')).toBeNull()
    expect(en(listTipOf(list)!)).toBe('From the price list: no agreed price yet.')
    expect(listTipOf(equalLine!)).toBeNull()
    expect(listTipOf({ ...list, factory: { ...list.factory, price: null } })).toBeNull()
    const hand = factoryTagOf(byHand.lines[0]!, 'office')!
    expect(en(hand.tip, { price: sums('€ 300') })).toBe(sums('Typed by hand. The agreed price is € 300.'))
  })

  it('a line: "✓ Equal", "≠ € 40" (yours is lower) or nothing; an order: "≠ 1 of 2", "✓ Equal" or nothing', () => {
    expect(equalOf(equalLine!)).toEqual({ kind: 'equal' })
    expect(equalOf(unequalLine!)).toEqual({ kind: 'notEqual', diff: '40.00', lower: true })
    expect(equalOf(openLine!)).toEqual({ kind: 'none' })
    expect(orderEqualOf(order14)).toEqual({ kind: 'notEqual', unequal: 1, compared: 2 })
    expect(orderEqualOf(byHand)).toEqual({ kind: 'equal' })
    expect(orderEqualOf(draft)).toEqual({ kind: 'none' })
    // Two products, one of them without our price yet: the two prices that are there agree, the order is not equal.
    const half = { ...byHand, totals: { ...byHand.totals, compared: 1, unequal: 0, open: 1 } }
    expect(orderEqualOf(half)).toEqual({ kind: 'partly', open: 1 })
    expect(cardEqualOf(half)).toEqual({ kind: 'partly', open: 1 })
    expect(cardEqualOf(byHand)).toEqual({ kind: 'equal' })
    expect([en('eq.partly', { count: 1 }), en('eq.partly', { count: 3 })]).toEqual(['1 line misses a price', '3 lines miss a price'])
    expect(textOf(render(createElement(PriceCards, { orders: [half], door: 'portal', t: en, locale: 'en', hrefOf: () => '/x' })))).toContain('1 line misses a price')
    expect(en('eq.someOf', { unequal: 1, compared: 2 })).toBe('≠ 1 of 2')
    expect(en('win.lower.portal')).toBe('yours is lower')
    expect(en('win.lower.office')).toBe('theirs is lower')
  })
})

describe('owr-s4-4 4.1 — the totals row (the server’s order totals, summed in Decimal)', () => {
  it('"Totals of 3 orders", or of the selected ones', () => {
    const all = totalsOf(PORTAL_PRICES.orders, new Set())
    expect(all).toEqual({ orders: 3, selected: false, pieces: 17, own: '1560.00', factory: '2140.00', unequal: 1, compared: 3, diff: '-40.00' })
    const one = totalsOf(PORTAL_PRICES.orders, new Set([orderKey(order14)]))
    expect(one).toMatchObject({ orders: 1, selected: true, own: '1000.00', factory: '1040.00' })
    expect(en('totals.all', { count: 3 })).toBe('Totals of 3 orders')
    expect(en('totals.selected', { count: 1 })).toBe('Totals of 1 selected order')
    expect(totalsOf([], new Set())).toMatchObject({ orders: 0, own: null, factory: null })
  })

  it('money wall: the rules never turn money into a JavaScript number', () => {
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    expect(model).not.toMatch(/\bNumber\(|parseFloat/)
  })
})

describe('owr-s4-4 4.1 — columns, strip, who types where', () => {
  it('the office adds "Customer"; the strip: Order · Production · the customer’s prices · = · the factory’s; the lock on the side one cannot change', () => {
    // N12: no 'act' data column or band — the act column is the design system's actionsColumn after the bands (view/PriceCells actColumnOf)
    expect(columnsOf('portal')).toEqual(['what', 'pieces', 'where', 'ownPrice', 'ownTotal', 'equal', 'factoryPrice', 'factoryTotal'])
    expect(columnsOf('office')).toContain('customer')
    expect(groupsOf(columnsOf('office')).map((band) => band.group)).toEqual(['order', 'production', 'yours', 'eq', 'ours'])
    expect(lockedGroupOf('portal')).toBe('ours')
    expect(lockedGroupOf('office')).toBe('yours')
    expect(en('strip.yours.portal')).toBe('Your prices — you calculate')
    expect(en('strip.yours.office')).toBe('The customer’s prices')
    expect(en('strip.ours.portal')).toBe('Factory prices')
    expect(en('strip.ours.office')).toBe('Our prices')
    expect(en('col.ownPrice.office')).toBe('Their price (each)')
    expect(en('col.factoryPrice.portal')).toBe('Factory price (each)')
  })

  // owb-of-wf4 (the Owner 2026-11-30 "Follow the design": sheet.js:110 fprice `ed: !portal && money`, any life). Was: "the office types
  // ours on an ORDER line only" — a DRAFT line refused ("Confirm the order first; then type our price.", gone with its words).
  it('the customer types its own price where the read allows it; the office types ours on a line of any life; the undo arrow on a hand price', () => {
    expect(mayTypeOwn('portal', unequalLine!)).toBe(true)
    expect(mayTypeOwn('office', unequalLine!)).toBe(false)
    expect(mayTypeOwn('portal', { ...unequalLine!, own: { ...unequalLine!.own, editable: false } })).toBe(false)
    expect(mayTypeOurs('office', true)).toBe(true)
    expect(mayTypeOurs('office', false)).toBe(false)
    expect(mayTypeOurs('portal', true)).toBe(false)
    expect(TOAST_KEYS).not.toContain('refused.confirmFirst')
    expect(mayBack('office', byHand.lines[0]!, true)).toBe(true)
    expect(mayBack('office', equalLine!, true)).toBe(false)
    expect(mayBack('portal', byHand.lines[0]!, true)).toBe(false)
    // a DRAFT / SENT line typed by hand (the request line's own price of ours): the same arrow
    expect(mayBack('office', { ...draft.lines[0]!, factory: { ...draft.lines[0]!.factory, source: 'HAND', agreed: '300.00' } }, true)).toBe(true)
  })
})

describe('owr-s4-4 — the act column, the design’s acts per state (prototype sheetCell act; S2’s mainActOf / sideActOf rule)', () => {
  const all = { send: true, confirm: true, withdraw: true, askCancel: true }
  const none = { send: false, confirm: false, withdraw: false, askCancel: false }
  it('portal: "Send…" on a draft, else Open; Withdraw before Confirm, Ask to cancel while confirmed / in production / ready', () => {
    expect(mainActOf(draft, 'portal', all)).toBe('send')
    expect(mainActOf(draft, 'portal', none)).toBe('open')
    expect(mainActOf(order14, 'portal', all)).toBe('open')
    // owr-s4-f7 (PORTAL H11): the "×" withdraws a SENT order, as S2's Orders sheet; a draft has its bin (owr-s4-23).
    expect(sideActOf(draft, 'portal', all)).toBeNull()
    expect(sideActOf({ life: 'SENT' }, 'portal', all)).toBe('withdraw')
    expect(sideActOf(order14, 'portal', all)).toBe('askCancel')
    expect(sideActOf({ life: 'DELIVERED' }, 'portal', all)).toBeNull()
    expect(sideActOf(order14, 'portal', none)).toBeNull()
  })
  it('office: "Confirm" on a draft or a sent order with the right; never the customer’s icon acts', () => {
    expect(mainActOf(draft, 'office', all)).toBe('confirm')
    expect(mainActOf({ kind: 'SENT', life: 'SENT' }, 'office', all)).toBe('confirm')
    expect(mainActOf(draft, 'office', none)).toBe('open')
    expect(mainActOf(byHand, 'office', all)).toBe('open')
    expect(sideActOf(draft, 'office', all)).toBeNull()
    expect(en('act.send')).toBe('Send…')
    expect(en('act.withdraw')).toBe('Withdraw this order. It is kept under “Withdrawn”.')
    expect(en('act.askCancel')).toBe('Ask the factory to cancel this order')
  })
})

describe('owr-s4-4 4.2 — KPIs and tabs', () => {
  it('the five tiles in words (singular / plural), the three that filter name their tab (P1, P4)', () => {
    const tiles = kpiTilesOf(PORTAL_PRICES.kpis, 'portal')
    expect(tiles.map((tile) => en(tile.key, tile.count === undefined ? undefined : { count: tile.count }))).toEqual(['Line not equal', 'Lines with a price missing', 'Lines equal', 'Your own total — your notes', 'Official total — only the factory changes it'])
    expect(tiles.map((tile) => tile.tab)).toEqual(['neq', 'open', 'eq', null, null])
    expect(en(kpiTilesOf(OFFICE_PRICES.kpis, 'office')[3]!.key)).toBe('The customer’s own total')
    expect(['all', 'neq', 'open', 'eq'].every((tab) => isPriceTab(tab))).toBe(true)
    expect(isPriceTab('nope')).toBe(false)
    expect(en('tabs.open')).toBe('A price is missing')
  })
})

describe('owr-s4-4 4.4 — live: the rows that changed flash once', () => {
  it('a new read names the changed line and its order; nothing on the first read', () => {
    const after: PricesRead = { ...PORTAL_PRICES, orders: [{ ...order14, lines: [equalLine!, { ...unequalLine!, factory: { ...unequalLine!.factory, price: '480.00' }, equal: 'EQUAL', diff: '0.00' }, openLine!] }, ...PORTAL_PRICES.orders.slice(1)] }
    expect(changedKeysOf(PORTAL_PRICES, after).sort()).toEqual([lineKey(order14, unequalLine!), orderKey(order14)].sort())
    expect(changedKeysOf(null, after)).toEqual([])
    expect(changedKeysOf(PORTAL_PRICES, PORTAL_PRICES)).toEqual([])
    expect(touchesPrices('agreed_price.changed')).toBe(true)
    expect(touchesPrices('sales_order.brand_price_changed')).toBe(true)
    expect(touchesPrices('portal_order_request.line_changed')).toBe(true)
    expect(touchesPrices('party.updated')).toBe(false)
  })

  it('reduced motion: no flash (the CSS)', () => {
    const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\n\s+\.ag-row\.fw-prs-flash \.ag-cell \{\n\s+animation: none;/)
  })
})

describe('owr-s4-4 4.1 — Take the factory price and every toast (prototype app.js)', () => {
  it('reaches each line whose own price differs from (or misses) a priced factory price, and that the customer may change (P5)', () => {
    expect(takeableOf([order14]).map(({ line }) => line.lineId)).toEqual(['l2'])
    expect(takeableOf([draft]).map(({ line }) => line.lineId)).toEqual(['d1'])
    expect(takeableOf([byHand])).toEqual([])
  })

  it('the toasts word for word; a typed price says nothing (the toolbar says "Saved")', () => {
    const say = (toast: ReturnType<typeof toastOf>) => (toast ? en(toast.key, toast.params) : null)
    expect(say(toastOf({ kind: 'take', lines: [{ order: order14, line: unequalLine! }], scope: 'one' }, { ok: true, count: 1 }, 'portal'))).toBe('The two prices are equal now.')
    expect(say(toastOf({ kind: 'take', lines: [], scope: 'bulk' }, { ok: true, count: 2 }, 'portal'))).toBe('2 lines took the factory price.')
    expect(say(toastOf({ kind: 'take', lines: [], scope: 'bulk' }, { ok: true, count: 0 }, 'portal'))).toBe('Every selected line is equal already.')
    expect(say(toastOf({ kind: 'back', order: byHand, line: byHand.lines[0]! }, { ok: true, count: 1 }, 'office'))).toBe('The agreed price is back.')
    expect(toastOf({ kind: 'own', order: order14, line: unequalLine!, price: '500.00' }, { ok: true, count: 1 }, 'portal')).toBeNull()
    expect(say(toastOf({ kind: 'ours', order: order14, line: unequalLine!, price: '500.00' }, { ok: false, why: 'forbidden' }, 'office'))).toBe('Shown to people who see prices.')
    expect(say(toastOf({ kind: 'own', order: order14, line: unequalLine!, price: '500.00' }, { ok: false, why: 'forbidden' }, 'portal'))).toBe('Prices are not part of your access.')
  })

  it('an API error becomes its reason (never a 500 page)', () => {
    expect(refusalWhyOf(new ApiError('conflict', 409, 'conflict', AGREED_WORDS.stale.en))).toBe('stale')
    expect(refusalWhyOf(new ApiError('conflict', 409, 'conflict', 'changed', null, [{ path: 'version', message: '3' }]))).toBe('stale')
    // Anything else the server refuses has its own reason, and the toast says that one.
    const held = refusedAnswerOf(new ApiError('conflict', 409, 'conflict', PRICES_WRITE_WORDS.frozenLine.en))
    expect(held).toEqual({ ok: false, why: 'held', words: PRICES_WRITE_WORDS.frozenLine.en })
    expect(toastOf({ kind: 'ours', order: order14, line: unequalLine!, price: '500.00' }, held, 'office')).toMatchObject({ words: PRICES_WRITE_WORDS.frozenLine.en, tone: 'danger' })
    expect(priceRefusalWords(PRICES_WRITE_WORDS.frozenLine.en, 'it')).toBe(PRICES_WRITE_WORDS.frozenLine.it)
    expect(refusalWhyOf(new ApiError('invalid', 422, 'BAD', 'bad'))).toBe('price')
    // A rule of the order that says no to the line is no wrong number: its own words, in both languages.
    const rule = refusedAnswerOf(new ApiError('invalid', 400, 'validation_failed', 'The order cannot be amended like this.', null, [{ path: 'body/lines/0/sizes', message: PRICES_WRITE_WORDS.closedShort.en }]))
    expect(rule).toEqual({ ok: false, why: 'held', words: PRICES_WRITE_WORDS.closedShort.en })
    expect(priceRefusalWords(PRICES_WRITE_WORDS.closedShort.en, 'it')).toBe('Questa riga è chiusa in difetto: prima riaprila.')
    expect(refusalWhyOf(new ApiError('forbidden', 403, 'forbidden', 'no'))).toBe('forbidden')
    expect(refusalWhyOf(new ApiError('not_found', 404, 'not_found', 'gone'))).toBe('gone')
    expect(refusalWhyOf(new Error('boom'))).toBe('failed')
  })

  it('every toast key, and every key of the part, in English AND Italian (same keys); every literal key a view or a door reads exists', () => {
    const enKeys = Object.keys(CATALOGUE.en[NS] ?? {}).sort()
    expect(Object.keys(CATALOGUE.it[NS] ?? {}).sort()).toEqual(enKeys)
    const has = (key: string) => enKeys.includes(key) || enKeys.includes(`${key}_other`)
    for (const key of TOAST_KEYS) expect(has(key), key).toBe(true)
    // owr-s4-23: + the "Delete this draft?" window (its `del.go.${door}` and literal keys)
    const files = ['./view/PricesSheet.tsx', './view/PriceCells.tsx', './view/EqualWindow.tsx', './view/DeleteDraftWindow.tsx', './view/PriceCards.tsx', './view/CustomiseWindow.tsx', './view/PricesNote.tsx', './view/PriceKpis.tsx', '../../portal/customer/prices/sheet/PricesPage.tsx']
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8')
      for (const match of source.matchAll(/\bt\('([a-zA-Z.]+)'/g)) expect(has(match[1]!), `${file}: ${match[1]}`).toBe(true)
      for (const match of source.matchAll(/\bt\(`([a-zA-Z.]+)\.\$\{door\}`/g)) for (const door of ['office', 'portal']) expect(has(`${match[1]}.${door}`), `${file}: ${match[1]}.${door}`).toBe(true)
    }
    for (const column of columnsOf('office')) for (const door of ['office', 'portal']) expect(has(`col.${column}.${door}`), `col.${column}.${door}`).toBe(true)
    expect(it_('win.title')).toBe('I due prezzi non sono uguali')
  })
})

describe('owr-s4-4 — the cells and the phone cards', () => {
  const ctx = (door: PricesDoor, over: Partial<PricesContext> = {}): PricesContext => ({
    door,
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(PORTAL_PRICES.orders, new Set()),
    mayPrice: door === 'office',
    acts: { send: true, confirm: door === 'office', withdraw: door === 'portal', askCancel: door === 'portal' },
    department: (no) => fixedDepartments(createTranslator('en', catalogueFor('en', 'department', 'office'))).find((dept) => dept.no === no) ?? null,
    hrefOf: (order, act) => `/x/${order.id}${act && act !== 'open' ? `?${act}` : ''}`,
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
    ...over,
  })
  const cell = (context: PricesContext, row: GridRow, column: string) => render(createElement(ValueCell, { data: row, context, sheetColumn: column } as unknown as Parameters<typeof ValueCell>[0]))
  const rows = sheetRowsOf([order14, draft, byHand], new Set())
  const rowOf = (key: string) => rows.find((row) => row.key === key)! as GridRow

  it('the portal’s factory price: lock + "agreed" + € 520; "≠ € 40" is a button that opens the window (P3)', () => {
    const line2 = rowOf(lineKey(order14, unequalLine!))
    expect(textOf(cell(ctx('portal'), line2, 'factoryPrice'))).toBe('agreed € 520')
    expect(cell(ctx('portal'), line2, 'equal')).toContain('<button')
    expect(textOf(cell(ctx('portal'), line2, 'equal'))).toBe('≠ € 40')
  })

  it('the portal’s own price on a draft says "Type a price or =a sum"; the office’s on a draft says "Not priced yet", on an ORDER "Type our price" (P10)', () => {
    const draftLine = rowOf(lineKey(draft, draft.lines[0]!))
    expect(textOf(cell(ctx('portal'), draftLine, 'ownPrice'))).toBe('Type a price or =a sum')
    expect(textOf(cell(ctx('office'), rowOf(lineKey(order14, openLine!)), 'factoryPrice'))).toBe('Type our price')
  })

  it('the office’s hand price: the undo arrow "Back to the agreed price (€ 300)", the tag "by hand" (P9)', () => {
    const html = cell(ctx('office'), rowOf(lineKey(byHand, byHand.lines[0]!)), 'factoryPrice')
    expect(html).toContain(sums('aria-label="Back to the agreed price (€ 300)"'))
    expect(textOf(html)).toBe('by hand € 280')
  })

  it('the order row: subject, pieces, both totals, "≠ 1 of 2"; the totals row "Totals of 3 orders"', () => {
    const p = rowOf(orderKey(order14))
    expect(textOf(cell(ctx('portal'), p, 'what'))).toBe('Team suits 2027')
    expect(textOf(cell(ctx('portal'), p, 'ownTotal'))).toBe('€ 1,000')
    expect(textOf(cell(ctx('portal'), p, 'equal'))).toBe('≠ 1 of 2')
    const totals = { key: 'totals', kind: 'T', order: null, line: null } as GridRow
    expect(textOf(cell(ctx('portal'), totals, 'what'))).toBe('Totals of 3 orders')
    expect(textOf(cell(ctx('portal'), totals, 'ownTotal'))).toBe('€ 1,560')
  })

  it('a line row as the design: the C, the line’s picture, "Piece n of m"; "Where it is" = the stage of its work (else "—")', () => {
    const identity = (row: GridRow) => render(createElement(IdentityCell, { data: row, context: ctx('portal') } as unknown as Parameters<typeof IdentityCell>[0]))
    const first = rowOf(lineKey(order14, equalLine!))
    expect(identity(first)).toContain('example-suit-1')
    expect(textOf(identity(first))).toBe('C Piece 1 of 3')
    expect(cell(ctx('office'), first, 'where')).toContain('data-dept="4"')
    expect(textOf(cell(ctx('office'), rowOf(lineKey(order14, unequalLine!)), 'where'))).toContain('Cutting')
    expect(textOf(cell(ctx('office'), rowOf(lineKey(order14, openLine!)), 'where'))).toBe('—')
    // owr-s4-f6 (row 17; prototype sheet.js:105): the slowest basket's department, the office's red problem flag; a portal line the read
    // sends no department for (a "Status" customer, or none in work) reads the order's life
    expect(cell(ctx('office'), rowOf(lineKey(order14, unequalLine!)), 'where')).toContain('fw-prs-problem')
    expect(cell(ctx('office'), first, 'where')).not.toContain('fw-prs-problem')
    expect(cell(ctx('portal'), rowOf(lineKey(order14, unequalLine!)), 'where')).not.toContain('fw-prs-problem')
    expect(cell(ctx('portal'), rowOf(lineKey(order14, openLine!)), 'where')).toContain('fw-prs-life')
  })

  it('owr-s4-f2 (PRODUCTS row 15; P sheet.js:85, :105): "Where it is" is a door — the P row to the order page, a piece to the office’s Production tab / the portal’s order page; "—" opens nothing; Enter opens it', () => {
    const p = cell(ctx('office'), rowOf(orderKey(order14)), 'where')
    expect(p).toContain('class="fw-prs-door"')
    expect(p).toContain(`href="/x/${order14.id}"`)
    expect(p).toContain('title="Open the order"')
    expect(cell(ctx('office'), rowOf(lineKey(order14, equalLine!)), 'where')).toContain(`href="/x/${order14.id}?where"`)
    // the portal line with no department reads the order's life: a door to the order page too
    expect(cell(ctx('portal'), rowOf(lineKey(order14, openLine!)), 'where')).toContain(`href="/x/${order14.id}?where"`)
    expect(cell(ctx('office'), rowOf(lineKey(order14, openLine!)), 'where')).not.toContain('href=')
    // each door's own address for `where`
    expect(officeOrderHref('/w/seed', order14, 'where')).toBe(`/w/seed/sales/orders/${order14.id}?tab=production`)
    expect(portalOrderHref('/p/beta', order14, 'where')).toBe(`/p/beta/orders/${order14.id}`)
    // Enter on the cell clicks its door (the grid focuses the cell, not the link)
    const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain("if (key === 'Enter' && event.column?.getColId() === 'where') {")
    expect(sheet).toContain("querySelector<HTMLAnchorElement>('a.fw-prs-door'))?.click()")
  })

  // N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design system's
  // actionsColumn — was a data column of 84 px, not pinned. Per row the verbs the old cell drew: links to today's pages, or the page's acts.
  const verbsOf = (context: PricesContext, row: GridRow) => (actColumnOf(() => context).cellRendererParams as { primary: (data: GridRow) => readonly RowVerb<GridRow>[] }).primary(row)
  const label = (verb: RowVerb<GridRow>) => textOf(render(createElement(Fragment, null, verb.label)))

  it('N12: the act column is the design system’s actionsColumn, after the bands and pinned right; no width, band or class of the old column', () => {
    const column = actColumnOf(() => ctx('portal'))
    expect(column.colId).toBe('actions')
    expect(column.pinned).toBe('right')
    expect(column.lockPinned).toBe(true)
    expect(column.resizable).toBe(false)
    expect(column.headerName).toBe('')
    const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain('return [...bands, actColumnOf(() => ({ t, door, acts: propsRef.current.acts, hrefOf: propsRef.current.hrefOf, onRowAct: propsRef.current.onRowAct }))]')
    expect(sheet).not.toContain("=== 'act'")
    expect(COLUMN_WIDTH).not.toHaveProperty('act')
    expect(GROUP_TONE).not.toHaveProperty('act')
    expect(readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')).not.toContain('fw-prs-acts')
  })

  it('the act column: portal "Send…" on a draft, Open + Ask to cancel on an order; office "Confirm" on a draft (links to today’s pages)', () => {
    const draftRow = rowOf(orderKey(draft))
    const portalDraft = verbsOf(ctx('portal'), draftRow)
    expect(portalDraft.map((verb) => [verb.id, verb.tone, label(verb)])).toEqual([['send', 'primary', 'Send…']])
    expect(portalDraft[0]!.href?.(draftRow)).toBe('/x/req-21?send')
    const orderRow = rowOf(orderKey(order14))
    const portalOrder = verbsOf(ctx('portal'), orderRow)
    expect(portalOrder.map((verb) => [verb.id, verb.tone ?? 'default'])).toEqual([['open', 'default'], ['askCancel', 'default']])
    expect(label(portalOrder[0]!)).toBe('Open')
    expect(portalOrder[0]!.href?.(orderRow)).toBe(`/x/${order14.id}`)
    expect(portalOrder[1]!.ariaLabel?.(orderRow)).toBe('Ask the factory to cancel this order')
    expect(render(createElement(Fragment, null, portalOrder[1]!.label))).toContain('lucide-x')
    expect(portalOrder[1]!.href?.(orderRow)).toBe(`/x/${order14.id}?askCancel`)
    const officeDraft = verbsOf(ctx('office'), draftRow)
    expect(officeDraft.map((verb) => [verb.id, verb.tone, label(verb)])).toEqual([['confirm', 'primary', 'Confirm']])
    expect(officeDraft[0]!.href?.(draftRow)).toBe('/x/req-21?confirm')
    expect(verbsOf(ctx('office'), orderRow).map((verb) => verb.id)).toEqual(['open']) // the office: never the customer's "x"
    // a piece and the totals: no button
    expect(verbsOf(ctx('portal'), rowOf(lineKey(order14, equalLine!)))).toEqual([])
    expect(verbsOf(ctx('office'), { key: 'totals', kind: 'T', order: null, line: null })).toEqual([])
  })

  // owr-s4-f7 (PORTAL H11; prototype sheet.js:91-92): where the page acts in place, Send… and the "×" are buttons that call it — no link.
  it('owr-s4-f7 the act column acts in place: Send…, Withdraw and Ask to cancel are buttons that call the page; Open stays a link', () => {
    const asked: string[] = []
    const inPlace = ctx('portal', { onRowAct: (order, act) => void asked.push(`${order.id}:${act}`) })
    const draftRow = rowOf(orderKey(draft))
    const [send] = verbsOf(inPlace, draftRow)
    expect(label(send!)).toBe('Send…')
    expect(send!.href).toBeUndefined()
    send!.onClick?.(draftRow)
    const orderRow = rowOf(orderKey(order14))
    const [open, cancel] = verbsOf(inPlace, orderRow)
    expect(open!.href?.(orderRow)).toBe(`/x/${order14.id}`)
    expect(cancel!.ariaLabel?.(orderRow)).toBe('Ask the factory to cancel this order')
    expect(cancel!.href).toBeUndefined()
    cancel!.onClick?.(orderRow)
    const sent = { ...draft, kind: 'SENT' as const, life: 'SENT' }
    expect(sideActOf(sent, 'portal', inPlace.acts)).toBe('withdraw')
    expect(mainActOf(sent, 'portal', inPlace.acts)).toBe('open')
    const sentRow: GridRow = { key: orderKey(sent), kind: 'P', order: sent, line: null }
    const withdraw = verbsOf(inPlace, sentRow)[1]!
    expect(withdraw.ariaLabel?.(sentRow)).toBe('Withdraw this order. It is kept under “Withdrawn”.')
    withdraw.onClick?.(sentRow)
    expect(asked).toEqual([`${draft.id}:send`, `${order14.id}:askCancel`, `${draft.id}:withdraw`])
  })

  it('the phone: one card per order — number, subject, the equal state, the own total, the lock + the official total; no order, no card (P7, P15)', () => {
    const html = render(createElement(PriceCards, { orders: [order14, draft], door: 'portal', t: en, locale: 'en', hrefOf: (order: { id: string }) => `/x/${order.id}` }))
    const text = textOf(html)
    expect(text).toContain('Your order 14')
    expect(text).toContain('≠ € 40')
    expect(text).toContain('€ 1,000')
    expect(text).toContain('€ 1,040')
    expect(text).toContain('A price is missing')
    expect(render(createElement(PriceCards, { orders: EMPTY_PRICES.orders, door: 'portal', t: en, locale: 'en', hrefOf: () => '' }))).toBe('')
    expect(isCardsRoom(390)).toBe(true)
    expect(isCardsRoom(1440)).toBe(false)
  })

  it('owr-s4-f2b (PRODUCTS row 16; sheet.js:128): a line with a mockup and a door that opens it — the picture is the button "Open the mockup of piece n"', () => {
    const withMockup: PriceOrder = { ...order14, lines: order14.lines.map((line, at) => (at === 0 ? { ...line, mockup: { fileId: 'file-1', name: 'Made-up suit.pdf' } } : line)) }
    const first = sheetRowsOf([withMockup], new Set()).find((row) => row.key === lineKey(withMockup, withMockup.lines[0]!))! as GridRow
    const opened: string[] = []
    const opens = render(createElement(IdentityCell, { data: first, context: ctx('portal', { onOpenMockup: (mockup: { fileId: string }) => opened.push(mockup.fileId) }) } as unknown as Parameters<typeof IdentityCell>[0]))
    expect(opens).toContain('class="fw-prs-mockup"')
    expect(opens).toContain('aria-label="Open the mockup of piece 1"')
    // No door to open it (or no mockup): the picture alone, as before.
    expect(render(createElement(IdentityCell, { data: first, context: ctx('portal') } as unknown as Parameters<typeof IdentityCell>[0]))).not.toContain('fw-prs-mockup')
    const second = sheetRowsOf([withMockup], new Set()).find((row) => row.key === lineKey(withMockup, withMockup.lines[1]!))! as GridRow
    expect(render(createElement(IdentityCell, { data: second, context: ctx('portal', { onOpenMockup: () => undefined }) } as unknown as Parameters<typeof IdentityCell>[0]))).not.toContain('fw-prs-mockup')
  })

  it('owr-s4-10 (P1 bug): a line is "Piece n of m" by its place in the order, never its stored position (10, 20)', () => {
    const tens: PriceOrder = { ...order14, lines: order14.lines.slice(0, 2).map((line, at) => ({ ...line, seq: (at + 1) * 10 })) }
    expect(tens.lines.map((line) => pieceNoOf(tens, line))).toEqual([1, 2])
    const second = sheetRowsOf([tens], new Set()).find((row) => row.key === lineKey(tens, tens.lines[1]!))! as GridRow
    const identity = render(createElement(IdentityCell, { data: second, context: ctx('portal') } as unknown as Parameters<typeof IdentityCell>[0]))
    expect(textOf(identity)).toBe('C Piece 2 of 2')
    const what = textOf(cell(ctx('portal'), second, 'what'))
    expect(what).toContain('Race suit 2')
    expect(what).not.toContain('Race suit 20')
    expect(csvOf([tens], 'portal', {}, en, 'en').split('\n')[2]).toContain(',Race suit 2,')
  })

  // owr-s4-16 (pin moved to the new truth): `orderNameOf` takes the reader's language (a SENT order's "Your order 7" words); a SENT order
  // with no number read (sent before the number existed, or an older answer) still says "Your order".
  it('owr-s4-10 (P1, P7): an order is named by the read’s number; a draft "Draft"; the portal’s sent order with no number "Your order" — never the office’s series', () => {
    expect(orderNameOf({ kind: 'ORDER', number: 'Your order 14' }, 'portal', en, 'en')).toBe('Your order 14')
    expect(orderNameOf({ kind: 'DRAFT', number: '' }, 'portal', en, 'en')).toBe('Draft')
    expect(orderNameOf({ kind: 'SENT', number: '' }, 'portal', en, 'en')).toBe('Your order')
    expect(orderNameOf({ kind: 'DRAFT', number: '' }, 'office', en, 'en')).toBe('Draft')
    expect(orderNameOf({ kind: 'SENT', number: 'SEED-RQ-0001' }, 'office', en, 'en')).toBe('SEED-RQ-0001')
    expect(orderNameOf({ kind: 'SENT', number: '' }, 'portal', it_, 'it')).toBe('Il vostro ordine')
    expect(orderNameOf({ kind: 'DRAFT', number: '  ' }, 'portal', it_, 'it')).toBe('Bozza')
    const p = render(createElement(IdentityCell, { data: rowOf(orderKey(draft)), context: ctx('portal') } as unknown as Parameters<typeof IdentityCell>[0]))
    expect(textOf(p)).toContain('Draft')
    expect(textOf(render(createElement(PriceCards, { orders: [draft], door: 'portal', t: en, locale: 'en', hrefOf: () => '/x' })))).toContain('Draft')
  })

  it('owr-s4-16 (look S4 P7): a SENT request with its number reads "Your order 7" on the sheet row and the phone card, en + it; a draft never; the office keeps its series', () => {
    const seven = { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } }
    const sent7: PriceOrder = { ...DRAFT_21('', null), kind: 'SENT', id: 'req-22', life: 'SENT', yourNumber: seven }
    expect(orderNameOf(sent7, 'portal', en, 'en')).toBe('Your order 7')
    expect(orderNameOf(sent7, 'portal', it_, 'it')).toBe('Il vostro ordine 7')
    // A draft: "Draft" even with a stray number (D7: a draft taken back keeps its number in the database).
    expect(orderNameOf({ ...draft, yourNumber: { seq: 8, words: { en: 'Your order 8', it: 'Il vostro ordine 8' } } }, 'portal', en, 'en')).toBe('Draft')
    expect(orderNameOf({ ...draft, yourNumber: null }, 'portal', it_, 'it')).toBe('Bozza')
    // No number read (sent before the number existed; an older answer): "Your order", as before.
    expect(orderNameOf({ ...sent7, yourNumber: null }, 'portal', en, 'en')).toBe('Your order')
    expect(orderNameOf({ ...sent7, yourNumber: undefined }, 'portal', it_, 'it')).toBe('Il vostro ordine')
    // The office names the row by its own series, as before (the read sends it no `yourNumber`; even with one, its own number).
    expect(orderNameOf({ ...sent7, number: 'SEED-RQ-0022', yourNumber: null }, 'office', en, 'en')).toBe('SEED-RQ-0022')
    expect(orderNameOf({ ...sent7, number: 'SEED-RQ-0022' }, 'office', en, 'en')).toBe('SEED-RQ-0022')
    // The sheet's P row and the phone card, in both languages.
    const row = sheetRowsOf([sent7], new Set()).find((entry) => entry.kind === 'P')! as GridRow
    const identity = (context: PricesContext) => textOf(render(createElement(IdentityCell, { data: row, context } as unknown as Parameters<typeof IdentityCell>[0])))
    expect(identity(ctx('portal'))).toContain('Your order 7')
    expect(identity(ctx('portal', { t: it_, locale: 'it' }))).toContain('Il vostro ordine 7')
    expect(identity(ctx('portal'))).not.toContain('Draft')
    const card = (locale: 'en' | 'it') => textOf(render(createElement(PriceCards, { orders: [sent7], door: 'portal', t: locale === 'en' ? en : it_, locale, hrefOf: () => '/x' })))
    expect(card('en')).toContain('Your order 7')
    expect(card('it')).toContain('Il vostro ordine 7')
    // The read keeps the field; an older answer without it, or a broken one, parses (no number: "Your order").
    const read = (yourNumber: unknown) => priceOrderSchema.parse({ ...sent7, yourNumber })
    expect(read(seven).yourNumber).toEqual(seven)
    expect(read(null).yourNumber).toBeNull()
    expect(read(undefined).yourNumber).toBeUndefined()
    expect(read({ seq: 'seven' }).yourNumber).toBeUndefined()
  })

  it('owr-s4-10 (P1 bug): a status code outside the nine life words is said in them — PARTLY_SHIPPED reads "Shipped", never the raw code', () => {
    const partly = { ...order14, life: 'PARTLY_SHIPPED' }
    const p = sheetRowsOf([partly], new Set()).find((row) => row.kind === 'P')! as GridRow
    const html = cell(ctx('portal'), p, 'where')
    expect(textOf(html)).toBe('Shipped')
    expect(html).not.toContain('PARTLY_SHIPPED')
  })

  it('owr-s4-10: a factory price from the list shows no tag, only its price, with the list’s words on hover', () => {
    const listed: PriceOrder = { ...order14, lines: [{ ...equalLine!, factory: { ...equalLine!.factory, source: 'LIST' } }] }
    const html = cell(ctx('portal'), sheetRowsOf([listed], new Set()).find((row) => row.kind === 'C')! as GridRow, 'factoryPrice')
    expect(textOf(html)).toBe('€ 520')
    expect(html).toContain('title="From the price list: no agreed price yet."')
  })

  it('Export: one line per order line, money as the server’s decimal strings', () => {
    const csv = csvOf([order14], 'office', { order: 'Order', customer: 'Customer' }, en, 'en')
    expect(csv.split('\n')[0]).toBe('Order,Customer,subject,product,material,pieces,own,ownTotal,equal,factory,factoryTotal')
    expect(csv.split('\n')[2]).toBe('Your order 14,,Team suits 2027,Race suit 2,Kangaroo,1,480.00,480.00,NOT_EQUAL,520.00,520.00')
  })

  it('owr-f1-b (owr-s4-16): the export names the order as the screen does — a SENT request "Your order 7" (en + it), a draft "Draft"; the office its series', () => {
    const seven = { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } }
    const sent7: PriceOrder = { ...DRAFT_21('', null), kind: 'SENT', id: 'req-22', life: 'SENT', yourNumber: seven }
    const orderCells = (orders: readonly PriceOrder[], door: 'portal' | 'office', t: typeof en, locale: 'en' | 'it') =>
      csvOf(orders, door, {}, t, locale).trim().split('\n').slice(1).map((line) => line.split(',')[0])
    // The same words as the sheet's row (`orderNameOf`), on every line of the order — never an empty cell.
    expect(orderCells([sent7], 'portal', en, 'en')).toEqual(sent7.lines.map(() => orderNameOf(sent7, 'portal', en, 'en')))
    expect(orderCells([sent7], 'portal', en, 'en')[0]).toBe('Your order 7')
    expect(orderCells([sent7], 'portal', it_, 'it')[0]).toBe('Il vostro ordine 7')
    expect(orderCells([{ ...sent7, yourNumber: null }], 'portal', en, 'en')[0]).toBe('Your order')
    expect(orderCells([draft], 'portal', en, 'en')[0]).toBe('Draft')
    expect(orderCells([draft], 'portal', it_, 'it')[0]).toBe('Bozza')
    expect(orderCells([{ ...sent7, number: 'SEED-RQ-0022' }], 'office', en, 'en')[0]).toBe('SEED-RQ-0022')
    expect(orderCells([order14], 'portal', en, 'en')[0]).toBe('Your order 14')
    // The view hands the export the sheet's own words and language (no copy of the rule).
    expect(readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')).toContain('csvOf(base, door, head, t, locale)')
  })
})

describe('owr-s4-10 — the sheet’s keys, toolbar and selection band (its source)', () => {
  const source = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')

  it('P6: while a cell edits, the grid keeps Enter / Tab / Esc — the typed price is handed in and a refusal says its words', () => {
    expect(source).toContain('!params.editing && rendererOwnsKeyboard(params)')
    expect(source).not.toContain('suppressKeyboardEvent: rendererOwnsKeyboard,')
  })

  it('P5-a: the selection is ONE band under the toolbar ("Find an order…" stays), Clear at its right end with the ×', () => {
    expect(source).toContain('className="fw-prs-bulk"')
    expect(source).not.toContain('{bulkBar ?? (')
    expect(source.indexOf('{bulkBar}')).toBeGreaterThan(source.indexOf('</GridToolbar>'))
    expect(source.indexOf('fw-prs-grow')).toBeLessThan(source.indexOf("{t('bulk.clear')}"))
  })

  it('P1: Customise and Export in the toolbar are words only; the foot\'s count is small and grey', () => {
    expect(source).not.toContain('SlidersHorizontal')
    expect(source).toContain('className="fw-prs-foot"')
  })
})

describe('owr-s4-13 — the Prices page on the shared kit (look S4 K1 note, K3 tiles, K4 row and foot, K5 empty tab, K6 scroll hint)', () => {
  const source = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')

  it('K1: the note is lib/note (prototype js/sheet.js:235): role note, the lock, the bold first sentence, ONE paragraph, the ghost door "Agreed prices 2027" with its tag inline after the words — never the DS Banner', () => {
    const html = render(createElement(PricesNote, { door: 'portal', agreedHref: '/w/demo/agreed-prices', year: 2027 }))
    expect(html).toMatch(/^<div class="fw-note is-info has-door" role="note"><span class="fw-note-ic" aria-hidden="true"><svg[^>]*lucide-lock/)
    expect(html).toContain('<span class="fw-note-lead">Only people who may see prices open this page.</span> A factory price comes from the prices you agreed for the year.')
    const door = html.match(/<a [^>]*>[\s\S]*?<\/a>/)?.[0] ?? ''
    expect(door).toContain('class="nds-btn ghost fw-note-door"')
    expect(door).toContain('href="/w/demo/agreed-prices"')
    expect(door).toContain('lucide-tag')
    expect(textOf(door)).toBe('Agreed prices 2027')
    expect(html).not.toContain('nds-banner')
    expect(textOf(render(createElement(PricesNote, { door: 'office', agreedHref: '/x', year: 2027 })))).toBe(
      'Only people who may see prices open this page. A price fills itself from the prices agreed for the year. You can type another price for one line; the sheet marks it “by hand”. Agreed prices 2027',
    )
    const note = readFileSync(new URL('./view/PricesNote.tsx', import.meta.url), 'utf8')
    expect(note).toContain("from '../../note/Note'")
    expect(note).not.toContain('Banner')
  })

  it('K3: the five tiles are lib/kpi-tile (prototype js/sheet.js:233-234): icon tile, the number BEFORE the words, the tone per tile, the three counts are buttons (the open tab pressed), the totals only count', () => {
    const html = render(createElement(PriceKpis, { kpis: PORTAL_PRICES.kpis, door: 'portal', tab: 'neq', onTab: () => undefined, t: en, locale: 'en' }))
    expect(html.startsWith('<div class="fw-kpis">')).toBe(true)
    const tiles = html.match(/<(?:button|div) [^>]*class="fw-kpi [^"]*"[^>]*>/g) ?? []
    expect(tiles).toEqual([
      '<button type="button" class="fw-kpi fw-dept-tone-red" aria-pressed="true">',
      '<button type="button" class="fw-kpi fw-dept-tone-yellow" aria-pressed="false">',
      '<button type="button" class="fw-kpi fw-dept-tone-emerald" aria-pressed="false">',
      '<div class="fw-kpi fw-dept-tone-emerald">',
      '<div class="fw-kpi fw-dept-tone-violet">',
    ])
    // the design's icons, in order: alert · hourglass · check · chart · lock
    const icons = [...html.matchAll(/<span class="fw-kpi-ic" aria-hidden="true"><svg[^>]*class="lucide ([a-z-]+)/g)].map((match) => match[1])
    expect(icons).toEqual(['lucide-triangle-alert', 'lucide-hourglass', 'lucide-check', 'lucide-chart-column', 'lucide-lock'])
    // the number first, the words under it; singular at 1
    expect(textOf(html)).toBe(`1 Line not equal 2 Lines with a price missing 2 Lines equal ${euroWords('1560.00', 'en')} Your own total — your notes ${euroWords('2140.00', 'en')} Official total — only the factory changes it`.replace(/\s+/g, ' '))
    for (const tile of html.split('class="fw-kpi ').slice(1)) expect(tile.indexOf('fw-kpi-n')).toBeLessThan(tile.indexOf('fw-kpi-l'))
    const italian = render(createElement(PriceKpis, { kpis: PORTAL_PRICES.kpis, door: 'portal', tab: 'all', onTab: () => undefined, t: it_, locale: 'it' }), 'it')
    expect(textOf(italian)).toContain('1 Riga non uguale')
    expect(italian).not.toContain('aria-pressed="true"')
    expect(kpiTilesOf(EMPTY_PRICES.kpis, 'office').map((tile) => tile.tone)).toEqual(['red', 'yellow', 'emerald', 'emerald', 'violet'])
    // the sheet draws the tiles through PriceKpis; the DS MetricStrip is gone
    // owr-s4-15a (moved pin, honest error): the tiles are drawn only from a read — never from zeros
    expect(source).toContain('{read && <PriceKpis kpis={read.kpis} door={door} tab={tab} onTab={onKpiTab} t={t} locale={locale} />}')
    expect(source).not.toContain('MetricStrip')
    expect(source).not.toContain('fw-prs-kpil')
  })

  it('K4: a row is the design’s 40 px (prototype css/v2.css:436 `.sheet td{height:40px}`), never the DS media row (52)', () => {
    expect(PRICE_ROW_PX).toBe(40)
    expect(source).toContain('rowHeight={PRICE_ROW_PX}')
    expect(source).not.toContain('rows="media"')
  })

  it('K4 foot: "n rows" 12.5 px grey, "Live · last change" green (--ok-fg = the DS success-strong) with the 8 px pulsing dot, still under reduced motion (prototype css/v2.css:468-474)', () => {
    expect(css).toMatch(/\.fw-prs-foot \{\n\s+color: var\(--nds-text-2\);\n\s+font-size: var\(--nds-font-size-sm-plus\);/)
    expect(css).toMatch(/\.fw-prs-live \{[^}]*gap: var\(--nds-space-6\);[^}]*color: var\(--nds-success-strong\);[^}]*font-size: var\(--nds-font-size-sm-plus\);[^}]*font-weight: var\(--nds-font-weight-semibold\);/)
    expect(css).toMatch(/\.fw-prs-live > i \{[^}]*width: 8px;[^}]*height: 8px;[^}]*animation: fw-prs-pulse 2s infinite;/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^@]*\.fw-prs-live > i \{\n\s+animation: none;/)
    expect(css).toMatch(/\.fw-prs-lock \{\n\s+color: var\(--nds-text-2\);\n\s+font-size: var\(--nds-font-size-sm\);/)
  })

  it('K5: an empty tab (no row) drops `fill` for auto height with no minimum body and no viewport-tall host — the sheet ends after its totals row; with rows (or on the first read) it fills', () => {
    expect(source).toContain('const emptyTab = rows.length === 0 && !props.loading')
    expect(source).toContain("className={emptyTab ? 'fw-prs-empty' : undefined}")
    expect(source).toContain('fill={!emptyTab}')
    expect(source).toContain("domLayout={emptyTab ? 'autoHeight' : 'normal'}")
    expect(source).not.toMatch(/<NexusGrid<GridRow>\n\s+fill\n/)
    expect(css).toMatch(/\.nds-grid-sheet\.fw-prs-empty \{\n\s+height: auto;\n\s+min-height: 0;/)
    expect(css).toMatch(/\.fw-prs-empty \.ag-root-wrapper \{\n\s+--ag-auto-height-min-body-height: 0px;/)
    expect(css).toMatch(/\.fw-prs-empty \.ag-layout-auto-height \.ag-grid-scrolling-rows \{\n\s+min-height: 0;/)
    expect(sheetRowsOf(EMPTY_PRICES.orders, new Set())).toEqual([])
  })

  it('K6: the scroll hint (lib/scroll-hint) wraps the grid and reads the grid’s own viewport (no second scroll box); it hands the sheet’s height on to the grid', () => {
    expect(SHEET_SCROLLER).toBe('.ag-grid-viewport')
    expect(source).toContain('<ScrollHint scroller={SHEET_SCROLLER} className="fw-prs-shint">')
    const hint = source.slice(source.indexOf('<ScrollHint'), source.indexOf('</ScrollHint>'))
    expect(hint).toContain('<NexusGrid<GridRow>')
    expect(source.indexOf('<ScrollHint')).toBeGreaterThan(source.indexOf('<GridSheet'))
    expect(css).toMatch(/\.fw-prs-shint \{\n\s+display: flex;\n\s+flex: 1 1 0;\n\s+flex-direction: column;\n\s+min-height: 0;/)
  })
})

describe('owr-s4-14a — look round 2 (K10 heads, K11 order picture, P5-a Clear, P6 editor, P14 card line)', () => {
  const source = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const portalCtx = (): PricesContext => ({
    door: 'portal',
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(PORTAL_PRICES.orders, new Set()),
    mayPrice: false,
    acts: { send: true, confirm: false, withdraw: true, askCancel: true },
    department: () => null,
    hrefOf: (order) => `/x/${order.id}`,
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
  })
  const identity = (row: GridRow) => render(createElement(IdentityCell, { data: row, context: portalCtx() } as unknown as Parameters<typeof IdentityCell>[0]))

  it('K10: the column heads row reads plain (no tone on any head); only the strip wears the group’s tone, with a 2 px line in its solid tone (v2.css:437-440)', () => {
    // owr-s4-20a (moved pin, look S4 K13 b; v2.css:437): plain = the DS head on --nds-surface-raised, never the slate tint the heads wore
    // through `groupOf` → `tone: 'slate'` (withGroupHeaderClass is gone)
    expect(source).not.toContain("return { group: COLUMN_GROUP[colId as PriceColumn], tone: 'slate' }")
    expect(source).not.toContain('groupToneHeaderClasses')
    expect(source).not.toContain('withGroupHeaderClass')
    expect(source).not.toContain('return { group, tone: GROUP_TONE[group] }')
    expect(source).toContain("return [...groupToneClasses(tone, false), 'fw-prs-band', `fw-prs-band-${tone}`]")
    expect(source).toContain("headerClass: bandClass('identity')")
    expect(source).toContain('headerClass: bandClass(group)')
    expect(css).toMatch(/\.fw-prs \.ag-header-group-cell\.fw-prs-band \{\n\s+box-shadow: inset 0 -2px 0 var\(--fw-prs-band-solid, /)
    // every tone a band wears has its solid step (the DS's --nds-grid-tone-<tone>-solid = the design's --t-solid)
    for (const tone of new Set(['slate', ...Object.values(GROUP_TONE)])) expect(css, tone).toContain(`.fw-prs-band-${tone} {\n  --fw-prs-band-solid: var(--nds-grid-tone-${tone}-solid);`)
  })

  it('K10: the money heads end where their numbers end (v2.css:444 `.sheet th.num{text-align:right}`) — the DS numeric head class', () => {
    for (const column of ['ownPrice', 'ownTotal', 'factoryPrice', 'factoryTotal', 'pieces'] as const) expect(NUMBER_COLUMNS.has(column), column).toBe(true)
    expect(source).toContain("headerClass: NUMBER_COLUMNS.has(id) ? 'nds-ag-head-num' : undefined")
  })

  it('K11: an order’s picture is built from its lines — the first piece’s with "+n" for the others (js/ui.js:14 orderPic); none: the placeholder', () => {
    expect(orderPictureOf(order14)).toEqual({ url: '/api/files/example-suit-1/small', product: 'Race suit', count: 3 })
    expect(orderPictureOf(draft)).toEqual({ url: null, product: '', count: 1 })
    const p = identity(sheetRowsOf([order14], new Set()).find((row) => row.kind === 'P')! as GridRow)
    expect(p).toContain('class="fw-rpic fw-rpic-log"')
    expect(p).toContain('example-suit-1')
    expect(p).toContain('<span class="fw-rpic-more">+2</span>')
    expect(p).not.toContain('nds-thumb')
    const none = identity(sheetRowsOf([draft], new Set()).find((row) => row.kind === 'P')! as GridRow)
    expect(none).toContain('fw-rpic-none')
    const cards = render(createElement(PriceCards, { orders: [order14], door: 'portal', t: en, locale: 'en', hrefOf: () => '/x' }))
    expect(cards).toContain('class="fw-rpic fw-rpic-board"')
    expect(cards).toContain('<span class="fw-rpic-more">+2</span>')
    expect(readFileSync(new URL('./view/PriceCards.tsx', import.meta.url), 'utf8')).not.toContain('PricePicture')
  })

  it('P14: a phone card’s line joins only the parts that exist — never "· Seed Racing"', () => {
    expect(cardSubOf({ subject: '', customer: SEED }, 'office')).toBe('Seed Racing')
    expect(cardSubOf({ subject: 'Team suits 2027', customer: SEED }, 'office')).toBe('Team suits 2027 · Seed Racing')
    expect(cardSubOf({ subject: 'Team suits 2027', customer: null }, 'office')).toBe('Team suits 2027')
    expect(cardSubOf({ subject: 'Team suits 2027', customer: SEED }, 'portal')).toBe('Team suits 2027')
    const noSubject = ORDER_15('SEED-SO-0004', SEED)
    const text = textOf(render(createElement(PriceCards, { orders: [{ ...noSubject, subject: '' }], door: 'office', t: en, locale: 'en', hrefOf: () => '/x' })))
    expect(text).toContain('Seed Racing')
    expect(text).not.toContain('· Seed Racing')
  })

  it('P5-a: "× Clear" in the design’s link blue (js/ui.js:197 `btn sm ghost`, base.css:135)', () => {
    expect(source).toContain('<Button size="sm" variant="quiet" className="fw-prs-clear" onClick={clear}>')
    expect(css).toMatch(/\.fw-prs-bulk \.fw-prs-clear \{\n\s+color: var\(--nds-text-link\);/)
  })

  it('P6: the price typed in the open editor sits on the right, like the numbers (js/sheet.js:121 `cin num`, v2.css:456)', () => {
    expect(css).toMatch(/\.fw-prs \.ag-cell\.fw-prs-cell-num\.ag-cell-inline-editing \.ag-input-field-input \{\n\s+text-align: right;/)
    expect(source).toContain("if (NUMBER_COLUMNS.has(id)) classes.push('fw-prs-cell-num')")
  })
})

describe('owr-s4-15a — look round 3 (K13 lines and heads, K15 card money line, K16 count, the ≠ window, the honest error)', () => {
  const source = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const win = readFileSync(new URL('./view/EqualWindow.tsx', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
  const hook = readFileSync(new URL('./use-prices-read.ts', import.meta.url), 'utf8')

  it('K13: the heads row 40 px and the strip 30 px, as the design’s table (v2.css:436 `.sheet th{height:40px}`, :438 `tr.strip th{height:30px}`)', () => {
    expect(SHEET_HEAD_PX).toBe(40)
    expect(SHEET_STRIP_PX).toBe(30)
    expect(source).toContain('headerHeight={SHEET_HEAD_PX}')
    expect(source).toContain('groupHeaderHeight={SHEET_STRIP_PX}')
  })

  it('K13: a 1 px line after every cell, body and heads (v2.css:436), the pinned edge ONE 1 px --nds-border line (:441), group edges 1 px — never the DS 2 px mark', () => {
    expect(css).toMatch(/\.fw-prs \.nds-ag-wrap \.ag-root-wrapper \{\n\s+--ag-column-border: 1px solid var\(--nds-border-subtle\);\n\s+--ag-pinned-column-border: 1px solid var\(--nds-border\);/)
    expect(css).toMatch(/\.fw-prs \.nds-ag-wrap \.ag-header-cell,\n\.fw-prs \.nds-ag-wrap \.ag-header-group-cell \{\n\s+--ag-header-column-border: 1px solid var\(--nds-border-subtle\);\n\s+--ag-header-column-border-height: 100%;/)
    // owr-s4-20a (moved pins, look S4 K13 a / b): the order column's last head and its band DRAW the edge (1 px --nds-border) — never
    // `none`; no head carries a tone any more, so the rule that took the DS's 2 px start mark off a head is gone with it
    expect(css).toMatch(/\.fw-prs \.nds-ag-wrap \.ag-header-cell\.ag-header-cell-last-left-pinned,\n\.fw-prs \.nds-ag-wrap \.ag-grid-pinned-left-cells \.ag-header-group-cell\.fw-prs-band \{\n\s+--ag-header-column-border: 1px solid var\(--nds-border\);/)
    expect(css).not.toContain('--ag-header-column-border: none;')
    expect(css).not.toContain('.fw-prs .nds-ag-nexus .ag-header-cell.nds-ag-head-tone--start {')
    // the strip's band keeps no left edge of its own (start = false) and its 2 px solid line (K10)
    expect(source).toContain("return [...groupToneClasses(tone, false), 'fw-prs-band', `fw-prs-band-${tone}`]")
  })

  it('K13: the lines of an order (C rows) on the raised surface (v2.css:445 `.sheet tr.C td{background:var(--nds-surface-raised)}`), the order white', () => {
    expect(source).toContain('`fw-prs-row is-${params.data.kind.toLowerCase()}`')
    expect(css).toMatch(/\.fw-prs \.ag-row\.fw-prs-row\.is-c \{\n\s+--ag-data-background-color: var\(--nds-surface-raised\);[^}]*\n\s+background-color: var\(--nds-surface-raised\);/)
    expect(css).not.toMatch(/\.fw-prs-row\.is-p \{/)
    expect(sheetRowsOf([order14], new Set()).map((row) => row.kind)).toEqual(['P', 'C', 'C', 'C'])
  })

  it('K15: the phone card’s money line reads the phone’s 16 px and the own total bold (js/sheet.js:237, base.css:49)', () => {
    expect(css).toMatch(/\.fw-prs-cardline \{\n\s+flex-wrap: wrap;\n\s+gap: var\(--nds-space-6\) var\(--nds-space-10\);[^}]*font-size: 16px;\n\}/)
    expect(css).not.toMatch(/\.fw-prs-cardline \{[^}]*font-size: var\(--nds-font-size-sm\)/)
    expect(css).toMatch(/\.fw-prs-cardline > b \{\n\s+font-weight: var\(--nds-font-weight-bold\);/)
    const card = render(createElement(PriceCards, { orders: [order14], door: 'portal', t: en, locale: 'en', hrefOf: () => '/x' }))
    expect(card).toMatch(/<span class="fw-prs-cardline">[\s\S]*<b class="fw-prs-num">/)
  })

  it('K16: the toolbar count — "n orders" bold, then "· n piece lines" in the count’s muted words (js/sheet.js:163)', () => {
    expect(source).toContain("<b>{t('toolbar.orders', { count: orders.length })}</b> · {t('toolbar.lines', { count: lineCount })}")
    expect(source).not.toContain("count={`${t('toolbar.orders'")
    expect(en('toolbar.orders', { count: 13 })).toBe('13 orders')
    expect(en('toolbar.lines', { count: 18 })).toBe('18 piece lines')
  })

  it('the ≠ window: the LINE’s picture through the rows’ picture part at 84 × 105 (js/sheet.js:271 `itemPic(it, 84, { cls:\'lg tall\' })`), and the design’s banknote', () => {
    expect(win).toContain('<OrderPicture order={{ id: order.id, lines: [line] }} label={title} size="board" />')
    expect(win).not.toContain('PricePicture')
    expect(win).not.toContain('order.picture')
    expect(win).toContain('icon={Banknote}')
    expect(win).not.toContain('Landmark')
    expect(cells).not.toContain('export function PricePicture')
    expect(css).not.toContain('.fw-prs-pic')
    expect(css).toMatch(/\.fw-prs-win-head \.fw-rpic\.fw-rpic-board \{\n\s+--fw-rpic-size: 84px;\n\s+height: 105px;\n\s+border-radius: var\(--nds-radius-2xl\);/)
    // the line's own picture, no "+n"; a line with none: the placeholder (never the order's empty `picture`)
    expect(orderPictureOf({ lines: [equalLine!] })).toEqual({ url: '/api/files/example-suit-1/small', product: 'Race suit', count: 1 })
    const drawn = render(createElement(OrderPicture, { order: { id: order14.id, lines: [equalLine!] }, label: 'Race suit 1', size: 'board' }))
    expect(drawn).toContain('class="fw-rpic fw-rpic-board"')
    expect(drawn).toContain('example-suit-1')
    expect(drawn).not.toContain('fw-rpic-more')
    expect(render(createElement(OrderPicture, { order: { id: order14.id, lines: [unequalLine!] }, label: 'Race suit 2', size: 'board' }))).toContain('fw-rpic-none')
  })

  it('honest error: with no read the sheet draws the read’s words — never zero tiles, zero tab counts or a zero totals row', () => {
    expect(sheetFaceOf(false, true, false)).toBe('reading')
    expect(sheetFaceOf(false, false, true)).toBe('failed')
    expect(sheetFaceOf(false, true, true)).toBe('reading')
    expect(sheetFaceOf(true, false, true)).toBe('sheet')
    expect(sheetFaceOf(true, true, false)).toBe('sheet')
    expect(source).toContain('const face = sheetFaceOf(read !== null, props.loading, props.error !== null)')
    expect(source).not.toContain('EMPTY_KPIS')
    expect(source).not.toContain('EMPTY_TABS')
    expect(source).toContain('const tabRow = tabCounts ? (')
    expect(source).toContain("{face === 'reading' && (")
    expect(source).toContain("{face === 'sheet' &&")
    // the error's words (the Banner with Try again) stand whether a read is on screen or not
    expect(source).toMatch(/\{props\.error && \(\n\s+<Banner\n\s+tone="danger"/)
    expect(en('page.reading')).toBe('Reading the prices…')
    expect(it_('page.reading')).toBe('Lettura dei prezzi…')
    expect(en('page.failed')).toBe('The prices could not be read.')
  })

  it('honest error: a failed read always says so; the read of the SAME terms stays under the words, a read of other terms is dropped', () => {
    const all = readTermsKey({ tab: 'all', q: '' }, '')
    expect(readTermsKey({ tab: 'all', q: ' ' }, '')).toBe(all)
    expect(readTermsKey({ tab: 'neq', q: '' }, '')).not.toBe(all)
    expect(readTermsKey({ tab: 'all', q: 'suit' }, '')).not.toBe(all)
    expect(readTermsKey({ tab: 'all', q: '' }, 'party-c1')).not.toBe(all)
    expect(afterFailedRead(PORTAL_PRICES, all, all)).toBe(PORTAL_PRICES)
    expect(afterFailedRead(PORTAL_PRICES, all, readTermsKey({ tab: 'eq', q: '' }, ''))).toBeNull()
    expect(afterFailedRead(null, null, all)).toBeNull()
    expect(hook).toContain('const asked = readTermsKey(terms.current, doorKeyRef.current)')
    expect(hook).toContain('afterFailedRead(readRef.current, shownRef.current, asked) === null')
    expect(hook).toMatch(/\.catch\(\(\) => \{[\s\S]*setState\('failed'\)\n\s+\}\)/)
    expect(hook).not.toContain("setState(readRef.current ? 'ready' : 'failed')")
    // both doors show the words whenever the read failed, with Try again
    for (const page of ['../../portal/customer/prices/sheet/PricesPage.tsx', '../../areas/finance/prices-by-customer/PricesByCustomerPage.tsx']) {
      const text = readFileSync(new URL(page, import.meta.url), 'utf8')
      expect(text, page).toContain("error={prices.state === 'failed' ? t('page.failed') : null}")
      expect(text, page).toContain('onRetry={prices.retry}')
    }
  })

  it('the foot’s lock keeps its size when the sentence wraps (as the agreed grid’s K14)', () => {
    expect(css).toMatch(/\.fw-prs-lock > svg \{\n\s+flex: none;/)
  })
})

describe('owr-s4-20a — look round 4 (K13 edge + heads + shadow, K18 state chip, K19 ≠ window, K21 card + foot + totals row)', () => {
  const source = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
  const win = readFileSync(new URL('./view/EqualWindow.tsx', import.meta.url), 'utf8')
  /** The declarations of the FIRST rule whose selector is exactly `selector`. */
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }
  const ctx = (door: PricesDoor): PricesContext => ({
    door,
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(PORTAL_PRICES.orders, new Set()),
    mayPrice: door === 'office',
    acts: { send: true, confirm: door === 'office', withdraw: door === 'portal', askCancel: door === 'portal' },
    department: (no) => fixedDepartments(createTranslator('en', catalogueFor('en', 'department', 'office'))).find((dept) => dept.no === no) ?? null,
    hrefOf: (order) => `/x/${order.id}`,
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
  })
  const where = (door: PricesDoor, order: PriceOrder) =>
    render(createElement(ValueCell, { data: sheetRowsOf([order], new Set()).find((row) => row.kind === 'P')! as GridRow, context: ctx(door), sheetColumn: 'where' } as unknown as Parameters<typeof ValueCell>[0]))

  it('K13 a: the order column’s edge runs through the strip and the heads too — its last head and its band draw the 1 px --nds-border line (v2.css:441 `.sheet .ci`)', () => {
    expect(ruleOf('.fw-prs .nds-ag-wrap .ag-header-cell.ag-header-cell-last-left-pinned,\n.fw-prs .nds-ag-wrap .ag-grid-pinned-left-cells .ag-header-group-cell.fw-prs-band')).toContain('--ag-header-column-border: 1px solid var(--nds-border);')
    // the band in the pinned part is the order column's: every strip band carries `fw-prs-band`
    expect(source).toContain("{ groupId: 'identity-band', headerName: t(`strip.identity.${door}`), headerClass: bandClass('identity'), children: [identity] }")
    expect(source).toContain("return [...groupToneClasses(tone, false), 'fw-prs-band', `fw-prs-band-${tone}`]")
    expect(ruleOf('.fw-prs .nds-ag-wrap .ag-root-wrapper')).toContain('--ag-pinned-column-border: 1px solid var(--nds-border);')
    expect(css).not.toContain('--ag-header-column-border: none;')
  })

  it('K13: the pinned part’s 4 px shadow on every row (v2.css:441 `box-shadow:4px 0 6px -3px rgb(20 28 38 / .10)`; 15a open point 3) — the DS’s shadow colour', () => {
    expect(ruleOf('.fw-prs .nds-ag-wrap .ag-grid-pinned-left-cells')).toContain('box-shadow: 4px 0 6px -3px rgb(var(--nds-shadow-rgb) / 0.1);')
  })

  it('K13 b: the heads row wears no tone — the DS head on --nds-surface-raised (v2.css:437), never the slate strip tint; only the strip’s bands are tinted', () => {
    // N12: the bands as they are, then the act column (the design system's actionsColumn) after them
    expect(source).toMatch(/children: ids\.map\(dataColumn\),\n\s+\}\)\),\n\s+\]\n(\s+\/\/ .*\n)*\s+return \[\.\.\.bands, actColumnOf\(/)
    expect(source).not.toContain('const groupOf')
    expect(source).not.toContain('groupToneHeaderClasses')
    expect(css).not.toContain('.fw-prs .nds-ag-nexus .ag-header-cell.nds-ag-head-tone--start {')
  })

  it('K18: the order’s state chip in "Where it is" is the md StateChip (its 13 px mark) at the design’s chip size — office 12 px / 24 px, portal 13 px / 26 px (ui.js:30, v2.css:70, :77)', () => {
    const office = where('office', draft)
    expect(office).toContain('<span class="fw-prs-life" data-door="office"><span class="nds-pill neutral md fw-sheet-st is-line" data-life="DRAFT"')
    expect(office).toContain('width="13"')
    expect(textOf(office)).toBe('Draft')
    const portal = where('portal', draft)
    expect(portal).toContain('<span class="fw-prs-life" data-door="portal"><span class="nds-pill neutral md fw-sheet-st is-line" data-life="DRAFT"')
    // a status code outside the nine life words still reads in them, at the same size (owr-s4-10)
    const partly = where('portal', { ...order14, life: 'PARTLY_SHIPPED' })
    expect(partly).toContain('<span class="fw-prs-life" data-door="portal"><span class="nds-pill ')
    expect(partly).toContain(' md fw-sheet-st')
    expect(textOf(partly)).toBe('Shipped')
    // a code the domain does not know stays plain words, with no chip (pin moved, owr-s4-f2 row 15: inside the cell's door)
    expect(where('office', { ...order14, life: 'SOMETHING_ELSE' })).toMatch(/^<a class="fw-prs-door"[^>]*><span class="fw-prs-muted">SOMETHING_ELSE<\/span><\/a>$/)
    expect(cells).toContain('<LifeChip life={order.life} door={ctx.door} />')
    expect(cells).not.toContain('<StateChip life={life as OrderLife} />')
    const chip = ruleOf('.fw-prs-life > .nds-pill.md')
    expect(chip).toContain('height: 24px;')
    expect(chip).toContain('font-size: var(--nds-font-size-sm); /* 12px */')
    expect(chip).toContain('line-height: 1.2;')
    const portalChip = ruleOf(".fw-prs-life[data-door='portal'] > .nds-pill.md")
    expect(portalChip).toContain('height: 26px;')
    expect(portalChip).toContain('font-size: var(--nds-font-size-base); /* 13px */')
  })

  it('K19: the ≠ window as the design’s (v2.css:472 `.pricecmp .pc`): tiles 12 px 14 px, corner 10, label 12 px with its lock 5 px before, the small line 12 px, every word on the 1.45 line (base.css:58) → 95 px tiles; the title 1.1 em (v2.css:869: office 14.3 px, portal 17.6 px); width 560 stays', () => {
    expect(ruleOf('.fw-prs-win')).toContain('line-height: 1.45;')
    const title = ruleOf('.fw-prs-win-title')
    expect(title).toContain('font-size: 1.1em;')
    expect(title).toContain('font-weight: var(--nds-font-weight-bold);')
    expect(title).not.toContain('--nds-font-size-lg')
    const tile = ruleOf('.fw-prs-cmp-tile')
    expect(tile).toContain('padding: var(--nds-space-12) var(--nds-space-14);')
    expect(tile).toContain('border-radius: var(--nds-radius-xl); /* 10px */')
    expect(tile).not.toContain('--nds-radius-md')
    const label = ruleOf('.fw-prs-cmp-k')
    expect(label).toContain('gap: var(--nds-space-5);')
    expect(label).toContain('font-size: var(--nds-font-size-sm); /* 12px */')
    expect(label).toContain('font-weight: var(--nds-font-weight-bold);')
    expect(ruleOf('.fw-prs-cmp-s')).toContain('font-size: var(--nds-font-size-sm); /* 12px */')
    expect(ruleOf('.fw-prs-cmp-v')).toContain('font-size: var(--nds-font-size-xl);')
    // the parts the rules name, and the window's width (owr-s4-17: the DS md, 560 px)
    expect(win).toContain('<div className="fw-prs-win">')
    expect(win).toContain('<div className="fw-prs-win-title">')
    expect(win).toContain('<div className="fw-prs-cmp-k">{t(`win.own.${door}`)}</div>')
    expect(win).toContain('<p className="fw-prs-muted fw-prs-win-line">{t(`win.line.${door}`)}</p>')
    expect(win).toContain('size="md"')
  })

  it('K21: the sheet’s card edge 1 px --nds-border-subtle with the faint lift (base.css:169, v2.css:591-594); the foot at least 44 px (v2.css:468)', () => {
    const card = ruleOf('.fw-prs .nds-gridcard.nds-grid-sheet')
    expect(card).toContain('border-color: var(--nds-border-subtle);')
    expect(card).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.05), 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.04);')
    expect(ruleOf('.dark .fw-prs .nds-gridcard.nds-grid-sheet')).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.25);')
    const foot = ruleOf('.fw-prs .nds-gridcard.nds-grid-sheet .nds-grid-footstrip')
    expect(foot).toContain('flex: 0 0 auto;')
    expect(foot).toContain('height: auto;')
    expect(foot).toContain('min-height: 44px;')
    expect(source).toContain('<GridSheet')
    expect(source).toContain('<GridFooterStrip>')
  })

  it('K21: the totals row 44 px (v2.css:465 `.sheet tfoot td{…height:44px}`; 15a open point 4) — the page’s own row height, every other row 40 px', () => {
    expect(SHEET_TOTALS_PX).toBe(44)
    expect(priceRowHeightOf({ node: { rowPinned: 'bottom' } })).toBe(44)
    expect(priceRowHeightOf({ node: { rowPinned: null } })).toBe(40)
    expect(priceRowHeightOf({ node: {} })).toBe(40)
    expect(source).toContain('rowHeight={PRICE_ROW_PX}')
    expect(source).toContain('getRowHeight={priceRowHeightOf}')
    expect(source).toContain('pinnedBottomRowData={PINNED_BOTTOM}')
  })
})

// owr-s4-20d (look S4 K17, P1 / P8): the ORDER's department bar after its name on the P row — prototype js/sheet.js:127 `<span class="grow">`
// + `deptBar(o)`, js/ui.js:59, css/v2.css:134-137 (the dots) and :1353 (`.idc .deptbar{flex:0 1 54px;min-width:0;overflow:hidden}`); the
// phone cards draw none (oplus.js:59). The ONE part (lib/orders-sheet DeptDots), the read's `departments` (S2's ONE server rule).
describe('owr-s4-20d — K17 the order’s department bar on the P row', () => {
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const dotsCss = readFileSync(new URL('../orders-sheet/orders-sheet.css', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
  const cards = readFileSync(new URL('./view/PriceCards.tsx', import.meta.url), 'utf8')
  /** The declarations of the FIRST rule whose selector is exactly `selector`. */
  const ruleIn = (text: string, selector: string): string => {
    const at = text.indexOf(`${selector} {`)
    return at < 0 ? '' : text.slice(at, text.indexOf('}', at))
  }
  const depts = fixedDepartments(createTranslator('en', catalogueFor('en', 'department', 'office')))
  const ctx = (door: PricesDoor): PricesContext => ({
    door,
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(PORTAL_PRICES.orders, new Set()),
    mayPrice: door === 'office',
    acts: { send: true, confirm: door === 'office', withdraw: door === 'portal', askCancel: door === 'portal' },
    department: (no) => depts.find((dept) => dept.no === no) ?? null,
    hrefOf: (order) => `/x/${order.id}`,
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
  })
  const route = (): NonNullable<PriceOrder['departments']> => [
    { no: 1, state: 'DONE' },
    { no: 4, state: 'NOW' },
    { no: 5, state: 'TO_COME' },
  ]
  const inWork: PriceOrder = { ...order14, departments: route() }
  const sent: PriceOrder = { ...DRAFT_21('', null), kind: 'SENT', id: 'req-22', life: 'SENT', departments: route() }
  const rowsOf = (order: PriceOrder) => sheetRowsOf([order], new Set()) as GridRow[]
  const identity = (door: PricesDoor, row: GridRow) => render(createElement(IdentityCell, { data: row, context: ctx(door) } as unknown as Parameters<typeof IdentityCell>[0]))
  const pRow = (door: PricesDoor, order: PriceOrder) => identity(door, rowsOf(order).find((row) => row.kind === 'P')!)

  it('the read keeps the field; an older answer without it, or a broken one, still parses (no bar)', () => {
    expect(priceOrderSchema.parse(inWork).departments).toEqual(route())
    expect(priceOrderSchema.parse(order14).departments).toBeUndefined() // order14 carries no `departments` (an older answer)
    expect(priceOrderSchema.parse({ ...inWork, departments: null }).departments).toBeNull()
    expect(priceOrderSchema.parse({ ...inWork, departments: [{ no: 'x', state: 'SOMEWHERE' }] }).departments).toBeUndefined()
    expect(priceOrderSchema.parse({ ...inWork, departments: 'all' }).departments).toBeUndefined()
    // the rest of the row still reads
    expect(priceOrderSchema.parse({ ...inWork, departments: 'all' }).lines).toHaveLength(3)
  })

  it('the steps: an ORDER row’s in their order, done · now · later (S2’s map); a request none even if a read sent some; no read none', () => {
    expect(orderStepsOf(inWork)).toEqual([
      { no: 1, state: 'done' },
      { no: 4, state: 'now' },
      { no: 5, state: 'later' },
    ])
    expect(orderStepsOf(order14)).toEqual([])
    expect(orderStepsOf({ ...inWork, departments: null })).toEqual([])
    expect(orderStepsOf({ ...inWork, departments: [] })).toEqual([])
    expect(orderStepsOf(sent)).toEqual([])
    expect(orderStepsOf({ ...draft, departments: route() })).toEqual([])
  })

  it('the P row draws the ONE part after the name, at both doors: one dot per department in its tone, in order, with its state and its words', () => {
    for (const door of ['portal', 'office'] as const) {
      const html = pRow(door, inWork)
      expect(html.match(/class="fw-osh-dots"/g), door).toHaveLength(1)
      expect(html).toContain('class="fw-osh-dots" role="img"')
      expect(html.match(/<i class="fw-dept-tone-/g)).toHaveLength(3)
      expect(html).toContain('<i class="fw-dept-tone-blue" data-state="done">')
      expect(html).toContain('<i class="fw-dept-tone-cyan" data-state="now">')
      expect(html).toContain('<i class="fw-dept-tone-purple" data-state="later">')
      expect([...html.matchAll(/data-state="(\w+)"/g)].map((match) => match[1])).toEqual(['done', 'now', 'later'])
      expect(html).toContain('aria-label="The route: 3 steps: Pattern done · Stitching here now · Quality to come"')
      expect(html).toContain('--fw-osh-dn:3')
      // after the name (the design's `idt` · `grow` · `deptbar`): the name's link, then the grow, then the bar
      const name = html.indexOf('fw-prs-door')
      const grow = html.indexOf('class="fw-prs-grow"')
      const bar = html.indexOf('class="fw-osh-dots"')
      expect(name, door).toBeGreaterThan(-1)
      expect(grow, door).toBeGreaterThan(name)
      expect(bar, door).toBeGreaterThan(grow)
      expect(textOf(html)).toContain('Your order 14')
    }
    expect(cells).toContain('<DeptDots steps={steps} department={ctx.department} />')
    expect(cells).toContain("import { DeptDots } from '../../orders-sheet/view/DeptDots'")
  })

  // owr-s4-21: every row here is a request or an IN_PRODUCTION order — no "+" either (core.js:496 canEditOrder: of the orders, only a
  // CONFIRMED one), so no grow; the CONFIRMED order's grow before its "+" is pinned in the owr-s4-21 describe
  // owr-s4-23: this context holds no delete right (`acts.deleteDraft` absent) and no `onDeleteDraft` — so no bin on the Draft row either;
  // a draft's grow before its bin is pinned in the owr-s4-23 describe
  // Pin moved (owr-s4-35, full list row 1): an office request row (Draft, Sent) takes the "+" now — so its grow; never a bar.
  it('none on a request row (Sent, Draft), on an order the read sends none for, on a line row; no grow either (the row as before), no "+" (owr-s4-21)', () => {
    for (const door of ['portal', 'office'] as const) {
      for (const order of [order14, { ...inWork, departments: null }, { ...inWork, departments: [] }]) {
        const html = pRow(door, order)
        expect(html, `${door} ${order.id}`).not.toContain('fw-osh-dots')
        expect(html, `${door} ${order.id}`).not.toContain('fw-prs-grow')
        expect(html, `${door} ${order.id}`).not.toContain('fw-prs-add')
      }
      for (const order of [sent, { ...draft, departments: route() }]) {
        const html = pRow(door, order)
        expect(html, `${door} ${order.id}`).not.toContain('fw-osh-dots')
        // owr-s4-35: the office's "+" on a request (this context may confirm); the portal's needs a draft keeper (not this context)
        expect(html.includes('fw-prs-add'), `${door} ${order.id}`).toBe(door === 'office')
      }
      const line = rowsOf(inWork).find((row) => row.kind === 'C')!
      expect(identity(door, line)).not.toContain('fw-osh-dots')
    }
  })

  it('the design’s sizes: the bar takes 54 px and gives way first (v2.css:1353), the dots 6 px high, 3 px apart, round (v2.css:134-135)', () => {
    const bar = ruleIn(css, '.fw-prs-id > .fw-osh-dots')
    expect(bar).toContain('flex: 0 1 54px;')
    expect(bar).toContain('min-width: 0;')
    expect(bar).toContain('overflow: hidden;')
    expect(ruleIn(dotsCss, '.fw-osh-dots')).toContain('gap: 3px;')
    const dot = ruleIn(dotsCss, '.fw-osh-dots > i')
    expect(dot).toContain('height: 6px;')
    expect(dot).toContain('border-radius: var(--nds-radius-pill);')
    // the grow before it is the sheet's own (flex 1)
    expect(ruleIn(css, '.fw-prs-grow')).toContain('flex: 1 1 auto;')
  })

  it('none on a phone card (oplus.js:59): the cards draw no bar, at both doors', () => {
    for (const door of ['portal', 'office'] as const) {
      const html = render(createElement(PriceCards, { orders: [inWork, sent], door, t: en, locale: 'en', hrefOf: (order: { id: string }) => `/x/${order.id}` }))
      expect(html, door).toContain('Your order 14')
      expect(html, door).not.toContain('fw-osh-dots')
    }
    expect(cards).not.toContain('DeptDots')
    expect(cards).not.toContain('orderStepsOf')
  })
})

// owr-s4-21 — S4's last look items on the Prices sheet: the office's "+" (Add a piece to this order) on the P row (prototype js/sheet.js:127
// `canEditOrder … ibtn('sheetAddLine', o.id, 'plus', 'Add a piece to this order', 'ghost')`, core.js:705 `sheetAddLine`, css/v2.css:458
// `.idc .ibtn{width:26px;height:26px}`; S2's door owr-s2-27 `?tab=lines&add=1`), the office C-row department chip at 12 px / 24 px (look
// round 5 P8; v2.css:70, :77), the ≠ window's labels at the tile's left padding (look round 5 P3 / P12; v2.css:472).
describe('owr-s4-21 — the office’s "+", the C-row department chip, the ≠ window’s labels (look S4 round 5)', () => {
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const deptCss = readFileSync(new URL('../department/department.css', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
  const cards = readFileSync(new URL('./view/PriceCards.tsx', import.meta.url), 'utf8')
  const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const win = readFileSync(new URL('./view/EqualWindow.tsx', import.meta.url), 'utf8')
  const s2Door = readFileSync(new URL('../../areas/sales/orders/record/lines-add-door.ts', import.meta.url), 'utf8')
  /** The declarations of the FIRST rule whose selector is exactly `selector`. */
  const ruleOf = (text: string, selector: string): string => {
    const at = text.indexOf(`${selector} {`)
    return at < 0 ? '' : text.slice(at, text.indexOf('}', at))
  }
  const depts = fixedDepartments(createTranslator('en', catalogueFor('en', 'department', 'office')))
  const ctx = (door: PricesDoor, over: Partial<PricesContext> = {}): PricesContext => ({
    door,
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(OFFICE_PRICES.orders, new Set()),
    mayPrice: door === 'office',
    acts: { send: door === 'portal', confirm: door === 'office', withdraw: door === 'portal', askCancel: door === 'portal' },
    department: (no) => depts.find((dept) => dept.no === no) ?? null,
    // owr-s4-35: each door's own addresses (the "+" asks `add`): the office's `/w/seed/…`, the portal's `/p/beta/…`.
    hrefOf: (order, act) => (door === 'office' ? officeOrderHref('/w/seed', order, act) : portalOrderHref('/p/beta', order, act)),
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
    ...over,
  })
  const pRowOf = (order: PriceOrder) => sheetRowsOf([order], new Set()).find((row) => row.kind === 'P')! as GridRow
  const identity = (context: PricesContext, order: PriceOrder) => render(createElement(IdentityCell, { data: pRowOf(order), context } as unknown as Parameters<typeof IdentityCell>[0]))
  const office14 = ORDER_14('SEED-SO-0107', SEED) // IN_PRODUCTION
  const confirmed = ORDER_15('SEED-SO-0110', SEED) // CONFIRMED
  const officeDraft = DRAFT_21('SEED-REQ-0021', SEED)
  const officeSent: PriceOrder = { ...officeDraft, kind: 'SENT', id: 'req-22', life: 'SENT' }
  const PLUS_HREF = 'href="/w/seed/sales/orders/so-0110?tab=lines&amp;add=1"'

  // Pins moved (owr-s4-35, full list row 1, the Owner's yes 2026-12-02): the office's "+" on a DRAFT and a SENT request too, the portal's on
  // a DRAFT (a draft keeper) — core.js:496 canEditOrder as the design; the portal's SENT row keeps none (G1: Take it back first).
  it('the rule (core.js:496 canEditOrder): the office, an ORDER row only while CONFIRMED, orders.manage', () => {
    expect(ADD_PIECE_STATUS).toBe('CONFIRMED')
    expect(mayAddPiece({ kind: 'ORDER', life: 'CONFIRMED' }, 'office', { confirm: true })).toBe(true)
    // the design: of the orders only a confirmed one — never In production, never Ready (though the order page may still amend them);
    // never once anything shipped, a final order, an order still waiting for its approval
    for (const life of ['IN_PRODUCTION', 'READY', 'PENDING_APPROVAL', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED', 'SOMETHING_ELSE']) expect(mayAddPiece({ kind: 'ORDER', life }, 'office', { confirm: true }), life).toBe(false)
    // owr-s4-35: a request row while it is a DRAFT or SENT (its own status); never one refused, withdrawn or accepted meanwhile
    expect(mayAddPiece({ kind: 'DRAFT', life: 'DRAFT' }, 'office', { confirm: true })).toBe(true)
    expect(mayAddPiece({ kind: 'SENT', life: 'SENT' }, 'office', { confirm: true })).toBe(true)
    for (const [kind, life] of [['DRAFT', 'SENT'], ['SENT', 'REFUSED'], ['SENT', 'WITHDRAWN'], ['SENT', 'ACCEPTED'], ['SENT', 'CONFIRMED']] as const) expect(mayAddPiece({ kind, life }, 'office', { confirm: true }), `${kind} ${life}`).toBe(false)
    for (const kind of ['DRAFT', 'SENT'] as const) expect(mayAddPiece({ kind, life: kind }, 'office', { confirm: false }), kind).toBe(false)
    // the portal: a DRAFT for a draft keeper only; never a SENT row (G1), never an order, never without the right
    expect(mayAddPiece({ kind: 'DRAFT', life: 'DRAFT' }, 'portal', { confirm: false, addToDraft: true })).toBe(true)
    expect(mayAddPiece({ kind: 'DRAFT', life: 'DRAFT' }, 'portal', { confirm: true, addToDraft: false })).toBe(false)
    expect(mayAddPiece({ kind: 'DRAFT', life: 'DRAFT' }, 'portal', { confirm: true })).toBe(false)
    expect(mayAddPiece({ kind: 'SENT', life: 'SENT' }, 'portal', { confirm: true, addToDraft: true })).toBe(false)
    // never an order at the portal; never for an office person without orders.manage (the right the order page's "Add a line" asks)
    expect(mayAddPiece({ kind: 'ORDER', life: 'CONFIRMED' }, 'portal', { confirm: true, addToDraft: true })).toBe(false)
    expect(mayAddPiece({ kind: 'ORDER', life: 'CONFIRMED' }, 'office', { confirm: false })).toBe(false)
    expect(mayAddPiece(office14, 'office', ctx('office').acts)).toBe(false) // IN_PRODUCTION
    expect(mayAddPiece(confirmed, 'office', ctx('office').acts)).toBe(true) // CONFIRMED
  })

  it('owr-s4-35: the portal’s right — a draft keeper (portal.orderDrafts.edit), never in a preview', () => {
    expect(portalActsOf(['portal.orderDrafts.edit'], false).addToDraft).toBe(true)
    expect(portalActsOf(['portal.orderDrafts.edit'], true).addToDraft).toBe(false)
    expect(portalActsOf(['portal.orderRequests.manage'], false).addToDraft).toBe(false)
  })

  it('owr-s4-35: where a request’s "+" goes — S2’s `?draft=<id>&add=1` on each door’s own request page (owr-s2-fl1 add-door.ts)', () => {
    const s2Draft = readFileSync(new URL('../order-draft/add-door.ts', import.meta.url), 'utf8')
    expect(s2Draft).toContain("export const ADD_TERM = 'add'")
    expect(s2Draft).toContain("if (add !== '1') return 'drop'")
    expect(officeOrderHref('/w/seed', officeDraft, 'add')).toBe('/w/seed/sales/orders/new?draft=req-21&add=1')
    expect(officeOrderHref('/w/seed', officeSent, 'add')).toBe('/w/seed/sales/orders/new?draft=req-22&add=1')
    expect(officeOrderHref('/w/seed', confirmed, 'add')).toBe('/w/seed/sales/orders/so-0110?tab=lines&add=1')
    expect(officeOrderHref('/w/seed', officeDraft, 'confirm')).toBe('/w/seed/sales/orders/new?draft=req-21&confirm=1')
    expect(officeOrderHref('/w/seed', officeDraft)).toBe('/w/seed/sales/orders/new?draft=req-21')
    expect(portalOrderHref('/p/beta', officeDraft, 'add')).toBe('/p/beta/orders/new?draft=req-21&add=1')
    // the row's own door is unchanged: a request on its request page
    expect(portalOrderHref('/p/beta', officeDraft)).toBe('/p/beta/orders/requests/req-21')
    expect(portalOrderHref('/p/beta', officeSent, 'add')).toBe('/p/beta/orders/requests/req-22')
  })

  it('where it goes: the order’s own page with S2’s door terms, `?tab=lines&add=1` exactly (owr-s2-27 lines-add-door.ts)', () => {
    expect(ADD_PIECE_TERMS).toBe('tab=lines&add=1')
    expect(addPieceHrefOf('/w/seed/sales/orders/so-0107')).toBe('/w/seed/sales/orders/so-0107?tab=lines&add=1')
    expect(addPieceHrefOf('/w/seed/sales/orders/so-0107?from=prices')).toBe('/w/seed/sales/orders/so-0107?from=prices&tab=lines&add=1')
    // S2's door reads exactly these two terms: `add` = '1' with `tab` = 'lines' (else the tab only, no window)
    // owr-s2-fl1 (#2561): the term lives ONE place now (lib/order-draft/add-door), the order page's door re-exports it
    expect(s2Door).toContain("export { ADD_TERM, withoutAddTerm, type AddDoor } from '../../../../lib/order-draft/add-door'")
    expect(s2Door).toContain("if (asked.add !== '1' || asked.tab !== 'lines') return 'drop'")
    expect(cells).toContain('<Link href={ctx.hrefOf(order, \'add\')} title={t(\'id.addPiece\')} aria-label={t(\'id.addPiece\')}>')
  })

  it('the office P row of a CONFIRMED order: the "+" after the name and the bar — a DS quiet icon link, its words its name and its tip, in English and Italian', () => {
    const withBar: PriceOrder = { ...confirmed, departments: [{ no: 1, state: 'NOW' }, { no: 4, state: 'TO_COME' }] }
    const html = identity(ctx('office'), withBar)
    expect(html.match(/fw-prs-add/g)).toHaveLength(1)
    expect(html).toMatch(/<a [^>]*class="nds-btn quiet sm icon fw-prs-add"[^>]*>/)
    expect(html).toContain(PLUS_HREF)
    expect(html).toContain('title="Add a piece to this order"')
    expect(html).toContain('aria-label="Add a piece to this order"')
    expect(html).toContain('lucide-plus')
    // the design's order: the name · the grow · the bar · the "+"
    const name = html.indexOf('fw-prs-door')
    const grow = html.indexOf('<span class="fw-prs-grow" aria-hidden="true"></span>')
    const bar = html.indexOf('class="fw-osh-dots"')
    const plus = html.indexOf('fw-prs-add')
    expect(name).toBeGreaterThan(-1)
    expect(grow).toBeGreaterThan(name)
    expect(bar).toBeGreaterThan(grow)
    expect(plus).toBeGreaterThan(bar)
    // no bar (the read sent none): the grow, then the "+" — once each
    const bare = identity(ctx('office'), confirmed)
    expect(bare).toContain('href="/w/seed/sales/orders/so-0110?tab=lines&amp;add=1"')
    expect(bare.match(/class="fw-prs-grow"/g)).toHaveLength(1)
    expect(bare).not.toContain('fw-osh-dots')
    expect(bare.indexOf('fw-prs-add')).toBeGreaterThan(bare.indexOf('class="fw-prs-grow"'))
    // Italian
    const italian = identity(ctx('office', { t: it_, locale: 'it' }), confirmed)
    expect(italian).toContain('title="Aggiungi un pezzo a questo ordine"')
    expect(italian).toContain('aria-label="Aggiungi un pezzo a questo ordine"')
    expect(en('id.addPiece')).toBe('Add a piece to this order')
    expect(it_('id.addPiece')).toBe('Aggiungi un pezzo a questo ordine')
  })

  it('keyboard: the "+" is a link (Tab reaches it, Enter opens it), and the grid leaves a door’s keys to it', () => {
    expect(identity(ctx('office'), confirmed)).toMatch(/<a [^>]*href="[^"]+"[^>]*class="nds-btn quiet sm icon fw-prs-add"|<a [^>]*class="nds-btn quiet sm icon fw-prs-add"[^>]*href="[^"]+"/)
    expect(sheet).toContain('suppressKeyboardEvent: (params: { readonly editing: boolean; readonly event: KeyboardEvent }) => !params.editing && rendererOwnsKeyboard(params),')
  })

  // Pin moved (owr-s4-35, full list row 1): a DRAFT or SENT request row takes the office's "+" now; the portal's DRAFT row too.
  it('owr-s4-35: the office’s "+" on a DRAFT and a SENT request, the portal’s on a DRAFT — each to its own request page’s add=1', () => {
    for (const order of [officeDraft, officeSent]) {
      const html = identity(ctx('office'), order)
      expect(html.match(/fw-prs-add/g), order.id).toHaveLength(1)
      expect(html, order.id).toContain(`href="/w/seed/sales/orders/new?draft=${order.id}&amp;add=1"`)
      expect(html, order.id).toContain('title="Add a piece to this order"')
      expect(html, order.id).not.toContain('tab=lines')
    }
    // the office reader without orders.manage: none on a request either
    expect(identity(ctx('office', { acts: { send: false, confirm: false, withdraw: false, askCancel: false } }), officeDraft)).not.toContain('fw-prs-add')
    // the portal: a draft keeper's DRAFT row — to its own draft page with the picker once
    const keeper = ctx('portal', { acts: { send: true, confirm: false, withdraw: true, askCancel: true, deleteDraft: true, addToDraft: true } })
    const draft = identity(keeper, officeDraft)
    expect(draft.match(/fw-prs-add/g)).toHaveLength(1)
    expect(draft).toContain('href="/p/beta/orders/new?draft=req-21&amp;add=1"')
    // KEPT: the portal's SENT row has none (G1: Take it back first), nor an order, nor a reader who keeps no drafts
    expect(identity(keeper, officeSent)).not.toContain('fw-prs-add')
    expect(identity(keeper, confirmed)).not.toContain('fw-prs-add')
    expect(identity(ctx('portal', { acts: { send: true, confirm: true, withdraw: true, askCancel: true } }), officeDraft)).not.toContain('fw-prs-add')
  })

  it('none on an order at the portal, none past Confirmed (In production, Ready, …), none without orders.manage', () => {
    // the portal, even for a reader whose acts would say yes
    expect(identity(ctx('portal'), confirmed)).not.toContain('fw-prs-add')
    expect(identity(ctx('portal', { acts: { send: true, confirm: true, withdraw: true, askCancel: true, addToDraft: true } }), confirmed)).not.toContain('fw-prs-add')
    for (const life of ['IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'PENDING_APPROVAL']) {
      const html = identity(ctx('office'), { ...confirmed, life })
      expect(html, life).not.toContain('fw-prs-add')
      expect(html, life).not.toContain('fw-prs-grow')
    }
    // order 14 itself (IN_PRODUCTION): none
    expect(identity(ctx('office'), office14)).not.toContain('fw-prs-add')
    const reader = identity(ctx('office', { acts: { send: false, confirm: false, withdraw: false, askCancel: false } }), confirmed)
    expect(reader).not.toContain('fw-prs-add')
    expect(reader).not.toContain('fw-prs-grow')
    // a line row never has one
    const line = sheetRowsOf([confirmed], new Set()).find((row) => row.kind === 'C')! as GridRow
    expect(render(createElement(IdentityCell, { data: line, context: ctx('office') } as unknown as Parameters<typeof IdentityCell>[0]))).not.toContain('fw-prs-add')
  })

  it('none on a phone card (oplus.js:59), at both doors', () => {
    for (const door of ['portal', 'office'] as const) {
      const html = render(createElement(PriceCards, { orders: [office14, confirmed], door, t: en, locale: 'en', hrefOf: (order: { id: string }) => `/w/seed/sales/orders/${order.id}` }))
      expect(html, door).toContain('SEED-SO-0110')
      expect(html, door).not.toContain('fw-prs-add')
      expect(html, door).not.toContain('tab=lines')
    }
    expect(cards).not.toContain('mayAddPiece')
    expect(cards).not.toContain('addPieceHrefOf')
  })

  it('the design’s size: 26 px square, never giving way (v2.css:458 `.idc .ibtn{width:26px;height:26px}`, :1353 `flex:none`)', () => {
    const rule = ruleOf(css, '.fw-prs-id > .nds-btn.sm.icon.fw-prs-add')
    expect(rule).toContain('flex: none;')
    expect(rule).toContain('width: 26px;')
    expect(rule).toContain('height: 26px;')
    expect(cells).toContain('<Button asChild size="sm" variant="quiet" className="icon fw-prs-add">')
    expect(cells).toContain('<Plus size={16} aria-hidden />')
  })

  it('P8: a line’s department chip in "Where it is" — the office 12 px / 24 px, the portal keeps 13 px / 26 px (v2.css:70, :77)', () => {
    const cRow = sheetRowsOf([office14], new Set()).find((row) => row.kind === 'C')! as GridRow // piece 1: Sewing → department 4
    const where = (door: PricesDoor) => render(createElement(ValueCell, { data: cRow, context: ctx(door), sheetColumn: 'where' } as unknown as Parameters<typeof ValueCell>[0]))
    // pins moved (owr-s4-f2 row 15): the chip inside the cell's door
    expect(where('office')).toMatch(/^<a class="fw-prs-door"[^>]*><span class="fw-prs-dept" data-door="office"><span class="fw-dept-chip [^"]*"[^>]*data-dept="4">/)
    expect(where('portal')).toMatch(/^<a class="fw-prs-door"[^>]*><span class="fw-prs-dept" data-door="portal"><span class="fw-dept-chip [^"]*"[^>]*data-dept="4">/)
    expect(textOf(where('office'))).toContain('Stitching')
    // the office's 12 px; the chip sizes by its em (2 em high: 24 px at 12 px, 26 px at the cell's 13 px)
    expect(ruleOf(css, ".fw-prs-dept[data-door='office'] > .fw-dept-chip")).toContain('font-size: var(--nds-font-size-sm); /* 12px */')
    expect(css).not.toContain(".fw-prs-dept[data-door='portal']")
    expect(ruleOf(deptCss, '.fw-dept-chip')).toContain('min-height: 2em;')
    const box = ruleOf(css, '.fw-prs-dept')
    expect(box).toContain('display: inline-flex;')
    expect(box).toContain('min-width: 0;')
    // no department: "—" as before
    const open = sheetRowsOf([office14], new Set()).filter((row) => row.kind === 'C')[2]! as GridRow
    expect(textOf(render(createElement(ValueCell, { data: open, context: ctx('office'), sheetColumn: 'where' } as unknown as Parameters<typeof ValueCell>[0])))).toBe('—')
  })

  it('P3 / P12: every tile’s label at the tile’s left padding, the middle "Not equal" too — only its value and small line are centred (v2.css:472 `.pc.mid{text-align:center}`, `.pc .k{display:flex}`)', () => {
    expect(css).not.toContain('.fw-prs-cmp-tile.is-neq .fw-prs-cmp-k')
    expect(css).not.toMatch(/\.fw-prs-cmp-k[^{]*\{[^}]*justify-content/)
    const label = ruleOf(css, '.fw-prs-cmp-k')
    expect(label).toContain('display: flex;')
    expect(label).not.toContain('justify-content')
    expect(ruleOf(css, '.fw-prs-cmp-tile.is-neq')).toContain('text-align: center;')
    expect(win).toContain("<div className=\"fw-prs-cmp-k\">{t('win.notEqual')}</div>")
  })
})

// owr-s4-23 — look S4 round 5 part 2 (design/order-workflow-rest-2026-11-29/look/S4-prices.md § "Real side — round 5 part 2"): K22 the P row's
// identity cell at the design's sizes (prototype css/v2.css:458 `.idc{gap:8px}`, :460 `.rb{width:20px;height:20px}`, js/sheet.js:127
// `orderPage(o, 30)` + :765 `.pic.page{width:calc(var(--s) * 1.414)}` = 42 x 30; measured `build/scratch/owr-s4/look-s4/r5b-prices/
// proto-r5b-2.log`: chev@10/22 rb@40/20 covbtn@68/42 linkbtn@118) and the draft row's bin (js/sheet.js:127 `o.life === 'draft' && (door ===
// 'portal' || maySell()) ? ibtn('modal', 'bindraft|' + o.id, 'trash', 'Delete this draft (it was never sent)', 'ghost')`; the window
// js/app.js:65 `bindraft` → js/ui.js:280 askModal; the toast app.js:217 binDraft) — through each door's EXISTING delete only.
describe('owr-s4-23 — K22 the P row’s identity sizes, and the draft row’s bin that asks first', () => {
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  const rpicCss = readFileSync(new URL('../record-picture/record-picture.css', import.meta.url), 'utf8')
  const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
  const cards = readFileSync(new URL('./view/PriceCards.tsx', import.meta.url), 'utf8')
  const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')
  const win = readFileSync(new URL('./view/DeleteDraftWindow.tsx', import.meta.url), 'utf8')
  /** The declarations of the rule whose selector is exactly `selector`, written at the start of a line. */
  const ruleOf = (text: string, selector: string): string => {
    const at = text.indexOf(`\n${selector} {`)
    return at < 0 ? '' : text.slice(at, text.indexOf('}', at))
  }
  const ctx = (door: PricesDoor, over: Partial<PricesContext> = {}): PricesContext => ({
    door,
    t: en,
    locale: 'en',
    shut: new Set(),
    totals: totalsOf(OFFICE_PRICES.orders, new Set()),
    mayPrice: door === 'office',
    acts: { send: door === 'portal', confirm: door === 'office', withdraw: door === 'portal', askCancel: door === 'portal', deleteDraft: true },
    department: () => null,
    hrefOf: (order) => `/x/${order.id}`,
    onToggle: () => undefined,
    onEqual: () => undefined,
    onBack: () => undefined,
    onDeleteDraft: () => undefined,
    ...over,
  })
  const cellOf = (context: PricesContext, row: GridRow) => render(createElement(IdentityCell, { data: row, context } as unknown as Parameters<typeof IdentityCell>[0]))
  const pRow = (context: PricesContext, order: PriceOrder) => cellOf(context, sheetRowsOf([order], new Set()).find((row) => row.kind === 'P')! as GridRow)
  const portalDraft = DRAFT_21('', null) // the portal reads no number on a draft (owr-s4-10)
  // the office: the read's `mayDiscard` (S2's office discard rule, S2's yes 2026-12-01) — true on a draft the office started
  const officeDraft: PriceOrder = { ...DRAFT_21('', SEED), mayDiscard: true } // never sent: no number (D7); started in the office
  const customerDraft: PriceOrder = { ...DRAFT_21('', SEED), id: 'req-23', mayDiscard: false } // the customer started it: the customer's to delete
  const unsaidDraft: PriceOrder = DRAFT_21('', SEED) // an older answer: no `mayDiscard`
  const takenBack: PriceOrder = { ...DRAFT_21('SEED-REQ-0021', SEED), mayDiscard: true } // taken back keeps its number: withdrawn by the server, never deleted
  const sent: PriceOrder = { ...DRAFT_21('', SEED), kind: 'SENT', id: 'req-22', life: 'SENT' }
  const BIN = /<button [^>]*class="nds-btn quiet sm icon fw-prs-bin"[^>]*>/

  // ---- K22 ------------------------------------------------------------------------------------------------------------------
  it('K22: the P row is 8 px apart, its "P" 20 px, its picture 42 × 30 — the name starts at 118 px as the design’s (proto linkbtn@118)', () => {
    expect(ruleOf(css, '.fw-prs-id.fw-prs-id-order')).toContain('gap: var(--nds-space-8);')
    const badge = ruleOf(css, '.fw-prs-id.fw-prs-id-order > .fw-prs-badge')
    expect(badge).toContain('width: 20px;')
    expect(badge).toContain('height: 20px;')
    const picture = ruleOf(css, '.fw-prs-id.fw-prs-id-order > .fw-rpic.fw-rpic-log')
    expect(picture).toContain('width: 42px;')
    expect(picture).not.toContain('height') // the picture part's `log` keeps its 30 px height, its corner and its "+n"
    expect(ruleOf(rpicCss, '.fw-rpic-log')).toContain('--fw-rpic-size: 30px;')
    // the cell's 10 px + chevron 22 + 8 + "P" 20 + 8 + picture 42 + 8 = 118 (was 10 + 22 + 6 + 18 + 6 + 30 + 6 = 98)
    expect(ruleOf(css, '.fw-prs-chev')).toContain('width: 22px;')
    expect(10 + 22 + 8 + 20 + 8 + 42 + 8).toBe(118)
  })

  // lead af step 1 (moved pin): the C row is at the design's sizes too (its own rules, next test); only the totals row keeps the shared ones
  it('K22: the P row carries `fw-prs-id-order` at both doors, the C row `fw-prs-id-line`; the totals row keeps the shared 6 px and the 18 px badge', () => {
    for (const door of ['portal', 'office'] as const) {
      const html = pRow(ctx(door), ORDER_14(door === 'portal' ? 'Your order 14' : 'SEED-SO-0107', door === 'portal' ? null : SEED))
      expect(html, door).toMatch(/^<span class="fw-prs-id fw-prs-id-order">/)
      expect(html, door).toContain('class="fw-rpic fw-rpic-log"')
      const line = cellOf(ctx(door), sheetRowsOf([order14], new Set()).find((row) => row.kind === 'C')! as GridRow)
      expect(line, door).toMatch(/^<span class="fw-prs-id fw-prs-id-line">/)
      expect(line, door).not.toContain('fw-prs-id-order')
    }
    expect(cellOf(ctx('office'), { key: 'totals', kind: 'T', order: null, line: null })).toMatch(/^<span class="fw-prs-id fw-prs-id-total">/)
    expect(css).toMatch(/\n\.fw-prs-id,\n\.fw-prs-fprice,\n\.fw-prs-cardline \{[^}]*gap: var\(--nds-space-6\);/)
    expect(ruleOf(css, '.fw-prs-badge')).toContain('width: 18px;')
    // owr-s4-26 (moved): the P row's class, with `is-act` when the row holds an act ("+" or bin)
    expect(cells).toContain("<span className={addPiece || onBin ? 'fw-prs-id fw-prs-id-order is-act' : 'fw-prs-id fw-prs-id-order'}>")
  })

  // ---- the rule -------------------------------------------------------------------------------------------------------------
  it('the bin’s rule: a DRAFT row only, for who may delete it at the door; the office only a draft never sent that the read says it may delete', () => {
    expect(mayDeleteDraft(portalDraft, 'portal', { deleteDraft: true })).toBe(true)
    expect(mayDeleteDraft(officeDraft, 'office', { deleteDraft: true })).toBe(true)
    expect(mayDeleteDraft({ kind: 'DRAFT', number: '  ', mayDiscard: true }, 'office', { deleteDraft: true })).toBe(true)
    // S2's yes 2026-12-01 (moved pin: was true on any unnumbered office draft): the customer's own draft, or a read that does not say — no
    // office bin; the portal never asks the field (its own drafts)
    expect(mayDeleteDraft(customerDraft, 'office', { deleteDraft: true })).toBe(false)
    expect(mayDeleteDraft(unsaidDraft, 'office', { deleteDraft: true })).toBe(false)
    expect(mayDeleteDraft({ kind: 'DRAFT', number: '' }, 'office', { deleteDraft: true })).toBe(false)
    expect(mayDeleteDraft({ ...portalDraft, mayDiscard: false }, 'portal', { deleteDraft: true })).toBe(true)
    // a draft taken back (it keeps its first Send's number): the server withdraws it, it is never deleted — no office bin
    expect(mayDeleteDraft(takenBack, 'office', { deleteDraft: true })).toBe(false)
    // never a sent request, never an order (whatever its status)
    for (const door of ['portal', 'office'] as const) {
      expect(mayDeleteDraft(sent, door, { deleteDraft: true }), door).toBe(false)
      expect(mayDeleteDraft(order14, door, { deleteDraft: true }), door).toBe(false)
      expect(mayDeleteDraft(byHand, door, { deleteDraft: true }), door).toBe(false)
      // never without the right (false or absent)
      expect(mayDeleteDraft(officeDraft, door, { deleteDraft: false }), door).toBe(false)
      expect(mayDeleteDraft(officeDraft, door, {}), door).toBe(false)
    }
  })

  // ---- the bin on the row ---------------------------------------------------------------------------------------------------
  it('a DRAFT row draws the bin after the "+" place — a DS quiet icon button, lucide Trash2, its words its name and its tip, at both doors', () => {
    for (const [door, order] of [['portal', portalDraft], ['office', officeDraft]] as const) {
      const html = pRow(ctx(door), order)
      expect(html.match(/fw-prs-bin/g), door).toHaveLength(1)
      expect(html, door).toMatch(BIN)
      expect(html, door).toContain('title="Delete this draft (it was never sent)"')
      expect(html, door).toContain('aria-label="Delete this draft (it was never sent)"')
      expect(html, door).toContain('lucide-trash2')
      // S2's yes 2026-12-01 (moved pin: the office's was held): a working bin at both doors, never held
      expect(html, door).not.toContain('aria-disabled')
      expect(html, door).not.toContain('nds-tooltip')
      // the design's order: the name · the grow · (no bar on a draft) · the "+" · the bin. Pin moved (owr-s4-35, full list row 1): the
      // office's draft takes its "+" now (this context may confirm); the portal's needs a draft keeper (this context is not)
      const name = html.indexOf('fw-prs-door')
      const grow = html.indexOf('<span class="fw-prs-grow" aria-hidden="true"></span>')
      const bin = html.indexOf('fw-prs-bin')
      expect(name, door).toBeGreaterThan(-1)
      expect(grow, door).toBeGreaterThan(name)
      expect(bin, door).toBeGreaterThan(grow)
      expect(html.match(/class="fw-prs-grow"/g), door).toHaveLength(1)
      if (door === 'office') expect(html.indexOf('fw-prs-add'), door).toBeGreaterThan(grow)
      if (door === 'office') expect(bin, door).toBeGreaterThan(html.indexOf('fw-prs-add'))
      if (door === 'portal') expect(html, door).not.toContain('fw-prs-add')
      expect(html, door).not.toContain('fw-osh-dots')
      expect(textOf(html), door).toContain('Draft')
    }
    // after the "+" (prototype: deptBar · "+" · bin): the "+" first in the source, then the bin
    expect(cells.indexOf('className="icon fw-prs-bin"')).toBeGreaterThan(cells.indexOf('className="icon fw-prs-add"'))
    expect(cells).toContain('<Button size="sm" variant="quiet" className="icon fw-prs-bin" title={t(`del.bin.${ctx.door}`)} aria-label={t(`del.bin.${ctx.door}`)} onClick={() => onBin(order)}>')
    expect(cells).toContain('<Trash2 size={16} aria-hidden />')
  })

  it('the bin’s words in Italian: the office "Elimina …", the portal (voi) "Eliminate …"', () => {
    expect(pRow(ctx('office', { t: it_, locale: 'it' }), officeDraft)).toContain('title="Elimina questa bozza (non è mai stata inviata)"')
    expect(pRow(ctx('portal', { t: it_, locale: 'it' }), portalDraft)).toContain('aria-label="Eliminate questa bozza (non è mai stata inviata)"')
    expect(en('del.bin.office')).toBe('Delete this draft (it was never sent)')
    expect(en('del.bin.portal')).toBe('Delete this draft (it was never sent)')
  })

  it('keyboard: the bin is a button at both doors (Tab reaches it, Enter and Space press it); the grid leaves a door’s keys to it', () => {
    expect(pRow(ctx('portal'), portalDraft)).toMatch(/<button [^>]*class="nds-btn quiet sm icon fw-prs-bin"/)
    expect(pRow(ctx('office'), officeDraft)).toMatch(/<button [^>]*class="nds-btn quiet sm icon fw-prs-bin"/)
    expect(sheet).toContain('suppressKeyboardEvent: (params: { readonly editing: boolean; readonly event: KeyboardEvent }) => !params.editing && rendererOwnsKeyboard(params),')
  })

  it('no bin: on a Sent row, an order, a draft taken back (office), without the right, without the window’s door, on a line row, on a phone card', () => {
    for (const door of ['portal', 'office'] as const) {
      for (const order of [sent, order14, byHand]) expect(pRow(ctx(door), order), `${door} ${order.id}`).not.toContain('fw-prs-bin')
      const draftHere = door === 'portal' ? portalDraft : officeDraft
      expect(pRow(ctx(door, { acts: { send: true, confirm: true, withdraw: true, askCancel: true, deleteDraft: false } }), draftHere), door).not.toContain('fw-prs-bin')
      expect(pRow(ctx(door, { acts: { send: true, confirm: true, withdraw: true, askCancel: true } }), draftHere), door).not.toContain('fw-prs-bin')
      expect(pRow(ctx(door, { onDeleteDraft: undefined }), draftHere), door).not.toContain('fw-prs-bin')
      // no bin, no grow: the row as before — at the portal; the office's draft keeps its "+" (owr-s4-35), so its grow
      expect(pRow(ctx(door, { onDeleteDraft: undefined }), draftHere).includes('fw-prs-grow'), door).toBe(door === 'office')
      const line = sheetRowsOf([draftHere], new Set()).find((row) => row.kind === 'C')! as GridRow
      expect(cellOf(ctx(door), line), door).not.toContain('fw-prs-bin')
      const phone = render(createElement(PriceCards, { orders: [draftHere], door, t: en, locale: 'en', hrefOf: (order: { id: string }) => `/x/${order.id}` }))
      expect(phone, door).not.toContain('fw-prs-bin')
    }
    expect(pRow(ctx('office'), takenBack)).not.toContain('fw-prs-bin')
    // the office: the customer's own draft, and a read that does not say — no bin (never one that fails, never a held one); its "+"
    // stays (owr-s4-35: the office adds to a customer's draft as the design, core.js:496), so its grow
    for (const order of [customerDraft, unsaidDraft]) {
      const html = pRow(ctx('office'), order)
      expect(html, order.id).not.toContain('fw-prs-bin')
      expect(html, order.id).toContain('fw-prs-add')
      expect(html, order.id).not.toContain('aria-disabled')
    }
    expect(cards).not.toContain('mayDeleteDraft')
    expect(cards).not.toContain('Trash2')
  })

  it('the design’s size: 26 px square, never giving way (v2.css:458 `.idc .ibtn{width:26px;height:26px}`, :1353 `flex:none`), as the "+"', () => {
    const rule = ruleOf(css, '.fw-prs-id > .nds-btn.sm.icon.fw-prs-bin')
    expect(rule).toContain('flex: none;')
    expect(rule).toContain('width: 26px;')
    expect(rule).toContain('height: 26px;')
    // the held bin is gone (S2's yes): no tooltip anchor rule in the cell
    expect(css).not.toContain('.fw-prs-id > .nds-tooltip')
  })

  // ---- it asks first --------------------------------------------------------------------------------------------------------
  it('the bin ASKS first: a press opens "Delete this draft?" for that draft — never a delete on its own', () => {
    // A page that offers an Undo (the portal's) deletes at once; the office's asks first.
    expect(sheet).toContain("const onDeleteDraft = useCallback((order: PriceOrder) => (propsRef.current.deletesAtOnce ? void run({ kind: 'deleteDraft', order }) : setDeleting(orderKey(order))), [run])")
    // owr-s4-f7: the bin stays in the context, beside the in-place acts (owr-s4-f2b, pin moved: + the mockup opener after them)
    expect(sheet).toContain('onBack, onDeleteDraft, ...(rowActs ? { onRowAct } : {}), ...(opensMockup ? { onOpenMockup } : {}) }),')
    // the window stands while the draft is a DRAFT in the read; the delete is its act only
    expect(sheet).toContain("orders.find((entry) => orderKey(entry) === deleting && entry.kind === 'DRAFT')")
    expect(sheet).toContain('<DeleteDraftWindow')
    expect(sheet).toContain("onDelete={() => void run({ kind: 'deleteDraft', order: deletingOrder }).then(() => setDeleting(null))}")
    expect(sheet).toContain('onClose={() => setDeleting(null)}')
    expect(sheet.match(/kind: 'deleteDraft'/g)).toHaveLength(2)
    expect(cells).not.toContain("kind: 'deleteDraft'")
    // a delete is no typed value: the toolbar's autosave words do not move
    expect(sheet).toContain("const typing = act.kind !== 'deleteDraft'")
    expect(sheet).toContain("if (typing) setSave('saving')")
  })

  it('the window as the design’s `bindraft`: 520 wide, the red trash tile, "Delete this draft?", name · subject, the sentence, Cancel + the red "Delete the draft"', () => {
    expect(win).toContain('<WindowShell')
    expect(win).toContain("import { WindowShell } from '../../window-shell/view/WindowShell'")
    expect(win).toMatch(/\n\s+width=\{520\}/)
    expect(win).toContain('icon={Trash2}')
    expect(win).toContain('tone="red"')
    expect(win).toContain("title={t('del.title')}")
    expect(win).toContain('subtitle={subject ? `${name} · ${subject}` : name}')
    expect(win).toContain("act={{ words: t(`del.go.${door}`), onAct: onDelete, danger: true, busy, icon: <Trash2 size={14} aria-hidden /> }}")
    expect(win).toContain("<p className=\"fw-prs-muted fw-prs-del-text\">{t('del.body')}</p>")
    // it fetches nothing: no API, no call of its own
    expect(win).not.toMatch(/from '[^']*\/api[/']/)
    expect(win).not.toContain('discardDraft')
    expect(ruleOf(css, '.fw-prs-del-text')).toContain('margin: 0;')
    expect(en('del.title')).toBe('Delete this draft?')
    expect(en('del.body')).toBe('The draft was never sent: work never started on it. You cannot get it back.')
    expect(en('del.go.office')).toBe('Delete the draft')
    expect(en('del.go.portal')).toBe('Delete the draft')
    expect(it_('del.title')).toBe('Eliminare questa bozza?')
    expect(it_('del.go.office')).toBe('Elimina la bozza')
    expect(it_('del.go.portal')).toBe('Eliminate la bozza')
  })

  // ---- after the delete -----------------------------------------------------------------------------------------------------
  it('done: "The draft is deleted. It was never sent." (app.js:217 binDraft); a held delete says why in the door’s EXISTING words', () => {
    const say = (toast: ReturnType<typeof toastOf>) => (toast ? en(toast.key, toast.params) : null)
    const sayIt = (toast: ReturnType<typeof toastOf>) => (toast ? it_(toast.key, toast.params) : null)
    for (const door of ['portal', 'office'] as const) {
      const order = door === 'portal' ? portalDraft : officeDraft
      expect(say(toastOf({ kind: 'deleteDraft', order }, { ok: true, count: 1 }, door)), door).toBe('The draft is deleted. It was never sent.')
      expect(toastOf({ kind: 'deleteDraft', order }, { ok: true, count: 1 }, door)?.tone, door).toBe('success')
      // a 400 / 422 is no typed price here; a stale, a gone, an offline delete: the sheet's own words (the door reads again)
      expect(say(toastOf({ kind: 'deleteDraft', order }, { ok: false, why: 'price' }, door)), door).toBe('It did not work. Try again.')
      expect(say(toastOf({ kind: 'deleteDraft', order }, { ok: false, why: 'stale' }, door)), door).toBe('Somebody changed these prices just now. They are read again.')
      expect(say(toastOf({ kind: 'deleteDraft', order }, { ok: false, why: 'offline' }, door)), door).toBe('No connection. Try again in a moment.')
    }
    // held (403): the office — the domain's office words (a draft the customer started is the customer's to delete)
    expect(draftRefusalOf('forbidden', 'office')).toEqual({ key: 'refused.draftHeld.office', tone: 'danger' })
    expect(say(toastOf({ kind: 'deleteDraft', order: officeDraft }, { ok: false, why: 'forbidden' }, 'office'))).toBe(OFFICE_DRAFT_WORDS.DISCARD_HELD.en)
    expect(sayIt(toastOf({ kind: 'deleteDraft', order: officeDraft }, { ok: false, why: 'forbidden' }, 'office'))).toBe(OFFICE_DRAFT_WORDS.DISCARD_HELD.it)
    // the portal — the draft page's words (portal-ordering `draftPage.discardHeld`), never "Prices are not part of your access."
    const portalWords = (locale: 'en' | 'it') => catalogueFor(locale, 'portal-ordering', 'outside')['draftPage.discardHeld']
    expect(say(toastOf({ kind: 'deleteDraft', order: portalDraft }, { ok: false, why: 'forbidden' }, 'portal'))).toBe(portalWords('en'))
    expect(sayIt(toastOf({ kind: 'deleteDraft', order: portalDraft }, { ok: false, why: 'forbidden' }, 'portal'))).toBe(portalWords('it'))
    expect(portalWords('en')).toBe('Only the colleague who started this draft, or one who may send orders, discards it.')
    expect(say(toastOf({ kind: 'deleteDraft', order: portalDraft }, { ok: false, why: 'forbidden' }, 'portal'))).not.toBe('Prices are not part of your access.')
    for (const key of ['toast.draftDeleted', 'refused.draftHeld.office', 'refused.draftHeld.portal']) expect(TOAST_KEYS, key).toContain(key)
    // the other acts' words do not move
    expect(say(toastOf({ kind: 'own', order: order14, line: unequalLine!, price: '500.00' }, { ok: false, why: 'forbidden' }, 'portal'))).toBe('Prices are not part of your access.')
  })

  it('the portal’s Italian words of the bin and its window never say "tu"', () => {
    const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|sei|vuoi|devi)\b/i
    for (const key of ['del.bin.portal', 'del.title', 'del.body', 'del.go.portal', 'toast.draftDeleted', 'refused.draftHeld.portal']) expect(it_(key), key).not.toMatch(TU)
    expect(it_('toast.draftDeleted')).toBe('La bozza è eliminata. Non è mai stata inviata.')
  })

  // ---- lead af step 1: the C row lines up with the P row ----------------------------------------------------------------------
  it('the C row at the design’s sizes (v2.css:458 `.idc.child{padding-left:30px}` + `.idc{gap:8px}`, :460 `.rb` 20 px, js/sheet.js:128 `pic page` `--s:30px` → :765 × 1.414 = 42 × 30): its words start at 118 px, as the P row’s name', () => {
    expect(ruleOf(css, '.fw-prs-id-line')).toContain('padding-left: var(--nds-space-30);')
    expect(css).not.toContain('padding-left: var(--nds-space-22, 22px);')
    expect(ruleOf(css, '.fw-prs-id.fw-prs-id-line')).toContain('gap: var(--nds-space-8);')
    const badge = ruleOf(css, '.fw-prs-id.fw-prs-id-line > .fw-prs-badge')
    expect(badge).toContain('width: 20px;')
    expect(badge).toContain('height: 20px;')
    // the DS Thumbnail sizes its box inline (by density): the sheet's own rule outruns it, 42 × 30, the photo whole
    const thumb = ruleOf(css, '.fw-prs-id.fw-prs-id-line > .nds-thumb > :is(.nds-thumb-img, .nds-thumb-skel, .nds-thumb-empty)')
    expect(thumb).toContain('width: 42px !important;')
    expect(thumb).toContain('height: 30px !important;')
    expect(ruleOf(css, '.fw-prs-id.fw-prs-id-line > .nds-thumb > .nds-thumb-img')).toContain('object-fit: contain;')
    // the C row: cell 10 + padding 30 + "C" 20 + 8 + picture 42 + 8 = 118 = the P row: 10 + chevron 22 + 8 + "P" 20 + 8 + picture 42 + 8
    expect(10 + 30 + 20 + 8 + 42 + 8).toBe(10 + 22 + 8 + 20 + 8 + 42 + 8)
    // the C row's parts in the design's order: "C", its picture (the DS thumb), "Piece n of m"
    const line = cellOf(ctx('portal'), sheetRowsOf([order14], new Set()).find((row) => row.kind === 'C')! as GridRow)
    expect(line).toMatch(/^<span class="fw-prs-id fw-prs-id-line"><span class="fw-prs-badge is-line">C<\/span><div class="nds-thumb"/)
    expect(textOf(line)).toContain('Piece 1 of 3')
    // the totals row keeps its look: the design's totals cell is no `.idc` (js/sheet.js:170 `td.ci`)
    expect(css).not.toMatch(/\.fw-prs-id-total[^{]*\{[^}]*gap/)
  })

  // ---- honest UI (lead af; S2's yes 2026-12-01): the office's bin only where the read says the office may delete the draft ---------------
  it('the office: a working bin only on a draft the read says it may delete (`mayDiscard`, S2’s office discard rule); none on the customer’s own; never a held bin', () => {
    // the read's field: kept, an older (or broken) answer still parses — then no office bin
    expect(priceOrderSchema.parse(officeDraft).mayDiscard).toBe(true)
    expect(priceOrderSchema.parse(customerDraft).mayDiscard).toBe(false)
    expect(priceOrderSchema.parse(unsaidDraft).mayDiscard).toBeUndefined()
    expect(priceOrderSchema.parse({ ...officeDraft, mayDiscard: 'yes' }).mayDiscard).toBeUndefined()
    expect(priceOrderSchema.parse({ ...officeDraft, mayDiscard: 'yes' }).lines).toHaveLength(1)
    // the office's own draft: the working bin (a press opens the window, as at the portal)
    expect(pRow(ctx('office'), officeDraft)).toMatch(BIN)
    expect(pRow(ctx('office'), officeDraft)).not.toContain('aria-disabled')
    // the customer's own draft: no bin at all (the office never deletes it: Owner yes 1a)
    expect(pRow(ctx('office'), customerDraft)).not.toContain('fw-prs-bin')
    // the held state is gone: no held reason in the cell, no held-rule left in the model
    expect(cells).not.toContain('heldReason')
    expect(cells).not.toContain('draftBinHeldOf')
    expect(readFileSync(new URL('./model.ts', import.meta.url), 'utf8')).not.toContain('draftBinHeldOf')
    expect(readFileSync(new URL('./model.ts', import.meta.url), 'utf8')).toContain("return door === 'portal' || (order.number.trim() === '' && order.mayDiscard === true)")
    // a refusal that still comes (a race: the draft changed hands meanwhile) says why in the existing words, as before
    expect(en(draftRefusalOf('forbidden', 'office').key)).toBe(OFFICE_DRAFT_WORDS.DISCARD_HELD.en)
  })
})

// ---- owr-s4-25 (look S4 round 5 part 3, P8): the office "+" stays whole in its cell; the C badge without fill ---------------------
describe('owr-s4-25 — the order cell keeps its act whole; the C badge has no fill', () => {
  const css = readFileSync(new URL('./prices-sheet.css', import.meta.url), 'utf8')
  // a rule that starts its line (`.fw-prs-badge {` is also the end of `… > .fw-prs-badge {`)
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`\n${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }
  // owr-s4-26 (moved; round 5 part 4: the 0.001 shrink weight drew "…" on shipped rows whose dots still showed): the name never shrinks;
  // only a row with an act caps it (the cell less 158 px), so its "+" / bin stays whole.
  it('the dots give way first; the name never shrinks, and only a row with an act caps it at the cell less 158 px; the "+" and bin never shrink', () => {
    const name = ruleOf('.fw-prs-id.fw-prs-id-order > .fw-prs-door')
    expect(name).toContain('flex: none;')
    expect(name).not.toContain('text-overflow')
    expect(name).not.toContain('0.001')
    const capped = ruleOf('.fw-prs-id.fw-prs-id-order.is-act > .fw-prs-door')
    for (const part of ['max-width: calc(100% - 158px);', 'overflow: hidden;', 'text-overflow: ellipsis;']) expect(capped, part).toContain(part)
    const cells = readFileSync(new URL('./view/PriceCells.tsx', import.meta.url), 'utf8')
    expect(cells).toContain("className={addPiece || onBin ? 'fw-prs-id fw-prs-id-order is-act' : 'fw-prs-id fw-prs-id-order'}")
    expect(ruleOf('.fw-prs-id > .fw-osh-dots')).toContain('flex: 0 1 54px;')
    expect(ruleOf('.fw-prs-id > .fw-osh-dots')).toContain('min-width: 0;')
    expect(ruleOf('.fw-prs-id > .nds-btn.sm.icon.fw-prs-add')).toContain('flex: none;')
  })
  it('the C row\'s badge is transparent (css/v2.css:461 `.rb.c`); the P badge keeps its fill', () => {
    expect(ruleOf('.fw-prs-badge.is-line')).toContain('background: transparent;')
    expect(ruleOf('.fw-prs-badge')).toContain('background: var(--nds-surface-sunken);')
  })
})

describe('the mark of a price that is typed', () => {
  const sheet = readFileSync(new URL('./view/PricesSheet.tsx', import.meta.url), 'utf8')

  it('a cell opens with the reader\'s own mark ("540,5" in Italian), and what is compared stays the server\'s', () => {
    expect(sheet).toContain('return typedShown(saysOf(row, id), locale)')
    // Whether somebody else changed it, and whether it is the same price, is asked of the plain amounts: a comma is never taken for a change.
    expect(sheet).toContain('const says = saysOf(row, column)')
    expect(sheet).toContain('begun.began(cell, saysOf(event.data, id))')
    expect(sheet.match(/typedShown\(/g)).toHaveLength(1)
  })

  // The sheet's own steps with a typed price (`commit`): the cell begins, somebody or this person writes, Enter.
  const plainOf = (typed: string) => {
    const read = priceTyped(typed)
    return read.kind === 'value' ? plainAmount(read.value) : null
  }
  it('somebody else writes 1300 while an Italian types 1260,75: held and said, never a comma taken for a change', () => {
    const begun = begunCells(() => 0)
    begun.began('l1|ownPrice', '1250.5')
    expect(begun.ended('l1|ownPrice', '1300').changed).toBe(true)
    expect(sameAmount(plainOf('1260,75')!, '1300')).toBe(false)
    expect(euroWords('1300', 'it').replace(/\s/, ' ')).toBe('1300 €')
    // Told of the 1300: the same words with Enter again go.
    begun.knows('l1|ownPrice', '1300')
    begun.began('l1|ownPrice', '1300')
    expect(begun.ended('l1|ownPrice', '1300').changed).toBe(false)
  })
  it('1260,75 and at once 1270,25: two acts, the second is not stopped by one\'s own first', () => {
    const begun = begunCells(() => 0)
    begun.began('l1|ownPrice', '1250.5')
    expect(begun.ended('l1|ownPrice', '1250.5').changed).toBe(false)
    begun.knows('l1|ownPrice', plainOf('1260,75')!)
    begun.began('l1|ownPrice', '1250.5')
    // The first came home as the server writes it, while the second was typed.
    expect(begun.ended('l1|ownPrice', '1260.75').changed).toBe(false)
    expect([sameAmount(plainOf('1270,25')!, plainOf('1260,75')!), plainOf('1270,25')]).toEqual([false, '1270.25'])
  })
})
