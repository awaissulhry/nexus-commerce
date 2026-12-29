import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { UOMS } from '@nexus/factory-domain/product/units/units'
import { ApiError } from '../../../../lib/api/errors'
import { I18nProvider } from '../../../../lib/i18n/provider'
import en from '../../../../../messages/en/stock-now.json'
import it_ from '../../../../../messages/it/stock-now.json'
import { HistoryView, type HistoryModel } from '../history/view/HistoryView'
import { opensStockList, stockRights } from '../model'
import { stockWordsFor } from '../words'
import type { Act, Cover, StockNow } from './api'
import { act, countAct, countRow, countWindow, finishedRow, leatherItem, leatherRow, lyingPart, nowRow, PLACES, stockItem, stockNow } from './fixtures'
import { actSaid, backButton, countBody, countHeld, countKey, differencesOf, EMPTY_COUNT, FROM_HOLD, giveBody, giveDraft, giveHeld, groupsOf, holdDoorOf, isOver, mayAskWhich, moveBody, moveDraft, moveHeld, nowAddressOf, nowQueryOf, numberToBuy, placeOf, placesFor, problemOf, soughtRow, sourcesOf, stillToAsk, withOrder } from './model'
import { sayWith } from './say'
import { actWho } from './view/Acts'
import { ActBackWindow } from './view/ActBackWindow'
import { BandSlotContext } from '../../../../shell/office/band-slot'
import { StockTabs } from '../view/StockTabs'
import { CountWindow } from './view/CountWindow'
import { GiveWindow } from './view/GiveWindow'
import { MoveWindow } from './view/MoveWindow'
import { NowView, type NowModel } from './view/NowView'
import { NOBODY_ASKS, pick, pickedPieces, stillThere, whichBody, type Waits } from './which'

// A window draws itself over the page only in a browser: here its name, its body and its button stand in the page, so their words are read.
vi.mock('../../../../lib/window-shell/view/WindowShell', () => ({
  WindowShell: ({ title, subtitle, act, more, children }: { title: string; subtitle?: string; act?: { words: string; held?: string | null } | null; more?: unknown; children: unknown }) => createElement('section', null, title, ' ', subtitle, children as never, more as never, act ? createElement('button', null, act.words, ' | ', act.held ?? 'goes') : null),
}))

/** Stock › Now and Stock › History: what is shown to whom, what each window fills in, sends and holds, and the way back of every act. */
const nothing = () => undefined
const TODAY = '2026-12-22'
const say = { en: sayWith(stockWordsFor('en'), 'en', TODAY), it: sayWith(stockWordsFor('it'), 'it', TODAY) }
const render = (node: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {}, children: node } as never)).replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
const WAREHOUSE = ['inventory.stock.view', 'inventory.receive', 'inventory.issue', 'inventory.transfer', 'inventory.counts.view', 'inventory.counts.manage', 'inventory.locations.view', 'print.labels', 'tasks.manage']
const OPEN = { siteId: 'site-1', itemId: 'it-zip', colourId: null }
const model = (permissions: readonly string[], over: Partial<NowModel> = {}): NowModel => ({ prefix: '/w/SCA', permissions, rights: { ...stockRights(permissions), buy: 'ORDER', always: false }, counts: { deliveries: 3, counts: 1 }, list: stockNow(), failed: false, q: '', show: 'all', open: null, item: null, itemFailed: false, undoing: null, manySites: false, ...over })
const NO_KEYS = /(?:now|give|move|which|count|undo|act|pane|hold|waits|history|place|problem|col)\.[a-zA-Z_]+/

describe('the address', () => {
  it('keeps what stands open; an old link with its own words opens the long list of before', () => {
    const address = nowAddressOf(new URLSearchParams('show=missing&find=zip&item=it-zip&at=site-1'))
    expect(address).toEqual({ show: 'missing', find: 'zip', open: OPEN })
    expect(nowQueryOf(address)).toBe('?show=missing&find=zip&item=it-zip&at=site-1')
    expect(nowQueryOf({ show: 'all', find: ' ', open: null })).toBe('')
    // Another page names the material and not the plant: the row that misses it opens, not only the list.
    const seek = nowAddressOf(new URLSearchParams('item=it-zip')).seek!
    expect(seek).toEqual({ itemId: 'it-zip', colourId: null, siteId: null })
    const held = nowRow({ key: 'site-1|it-zip||HOLD|', hold: { why: 'TEST_WAITS', words: null, note: null }, missing: null, cover: null })
    expect(soughtRow([held, nowRow()], seek)).toEqual(nowRow())
    expect(soughtRow([held], seek)).toEqual(held)
    expect(soughtRow([leatherRow()], seek)).toBeNull()
    expect(soughtRow([leatherRow()], { itemId: 'it-cow', colourId: 'c-blue', siteId: null })).toBeNull()
    // No colour named: the one without a colour, never another colour of it while that one is there.
    const plain = nowRow({ key: 'site-1|it-cow|||', item: leatherRow().item, colour: null, missing: null, cover: null })
    const [red, other] = [leatherRow({ hold: null, missing: '9.0000' }), nowRow({ key: 'site-2|it-zip|||', siteId: 'site-2' })]
    expect(soughtRow([red, plain], { itemId: 'it-cow', colourId: null, siteId: null })).toEqual(plain)
    expect(soughtRow([red], { itemId: 'it-cow', colourId: null, siteId: null })).toEqual(red)
    // To buy it at one plant: that plant's row, not the first that misses it.
    const at = nowAddressOf(new URLSearchParams('item=it-zip&at=site-2&buy=1'))
    expect([at.open, soughtRow([nowRow(), other], at.seek!)]).toEqual([null, other])
    for (const plain of ['', 'show=hold', 'item=x&at=y&colour=z', 'item=x&buy=1']) expect(opensStockList('now', new URLSearchParams(plain)), plain).toBe(false)
    for (const old of ['view=lots', 'tile=reserved', 'q=zip', 'site=s', 'list=all']) expect(opensStockList('now', new URLSearchParams(old)), old).toBe(true)
    expect(opensStockList('history', new URLSearchParams('thing=x&of=y&at=z&show=given'))).toBe(false)
    for (const old of ['item=x', 'lot=y', 'open=mv-1', 'reasons=COUNT']) expect(opensStockList('history', new URLSearchParams(old)), old).toBe(true)
  })
})

describe('a missing thing', () => {
  const cover = (over: Partial<Cover> = {}): Cover => ({ onHold: '0.0000', comes: '0.0000', comesOn: null, late: '0.0000', written: '0.0000', orders: [], toBuy: '80.0000', buyer: null, ...over })
  const html = (over: Partial<Cover>, buy: NowModel['rights']['buy'] = 'ORDER', locale: 'en' | 'it' = 'en') => render(createElement(NowView, { model: model(WAREHOUSE, { rights: { ...stockRights(WAREHOUSE), buy, always: false }, list: stockNow({ rows: [nowRow({ cover: cover(over) })] }) }), say: say[locale], onAction: nothing }), locale)

  it('that is here on hold, or on its way, is not bought a second time', () => {
    for (const over of [{ onHold: '80.0000', toBuy: '0.0000' }, { comes: '80.0000', comesOn: '2026-12-28', toBuy: '0.0000' }]) for (const buy of ['ORDER', 'ASK', 'TELL'] as const) expect(html(over, buy)).not.toMatch(/>\s*(Buy…|Ask to buy…|Tell the buyer…)<\/button>/)
    expect(html({ onHold: '80.0000', toBuy: '0.0000' })).toContain('80 are here and wait for a check')
    expect(html({ comes: '80.0000', comesOn: '2026-12-28', toBuy: '0.0000' })).toContain('80 come by 28')
    expect(html({ comes: '80.0000', late: '80.0000', toBuy: '0.0000' })).toContain('80 are ordered and late')
    expect(html({ comes: '80.0000', comesOn: '2026-12-28', late: '2.0000', toBuy: '0.0000' })).toContain('2 of them are late')
    expect(html({ onHold: '80.0000', toBuy: '0.0000' }, 'ORDER', 'it')).toContain('80 sono qui e aspettano un controllo')
  })

  it('that somebody wrote on an order is said with the order, and who orders opens it instead of ordering again', () => {
    const written = { written: '80.0000', orders: [{ id: 'po-7', number: 'SEED-PO-0007', waitsYes: false }], toBuy: '0.0000' }
    const buyer = html(written)
    for (const text of ['80 are on SEED-PO-0007, which did not go yet', '/purchasing/orders/po-7', 'Open SEED-PO-0007']) expect(buyer, text).toContain(text)
    expect(html(written, 'ASK')).not.toContain('/purchasing/orders/po-7')
    expect(html({ ...written, orders: [{ id: 'po-7', number: 'SEED-PO-0007', waitsYes: true }] })).toContain('80 are on SEED-PO-0007, which waits for a yes')
    // A part of it is still to buy: that is the act.
    expect(html({ ...written, written: '50.0000', toBuy: '30.0000' })).toMatch(/>\s*Buy…<\/button>/)
  })

  it('that the buyer has on the list is not asked for again; who orders still orders it', () => {
    const listed = { buyer: { counted: true, askedBy: [] } }
    expect(html(listed, 'ASK')).toContain('the buyer has it on the list')
    expect(html({ buyer: { counted: false, askedBy: ['Seed Petra'] } }, 'ASK')).toContain('Seed Petra asked the buyer')
    expect([stillToAsk(cover(listed), 'ASK'), stillToAsk(cover(listed), 'TELL'), stillToAsk(cover(listed), 'ORDER'), stillToAsk(cover(), 'ASK'), stillToAsk(cover(), null), stillToAsk(null, 'ORDER')]).toEqual([false, false, true, true, false, false])
    // The window begins with what is left to buy; on top of what the buyer has, the person says the number.
    expect([numberToBuy(cover({ onHold: '30.0000', toBuy: '50.0000' }), 'ORDER'), numberToBuy(cover(listed), 'ASK'), numberToBuy(cover({ toBuy: '0.0000' }), 'ORDER')]).toEqual(['50.0000', null, null])
  })
})

describe('the list', () => {
  it('stands in its groups; a chip keeps what it names', () => {
    const rows = stockNow().rows
    expect(groupsOf(rows, 'all').map((entry) => [entry.group, entry.rows.length])).toEqual([['TRIMS', 1], ['LEATHER', 1], ['FINISHED', 1]])
    expect(groupsOf(rows, 'missing').flatMap((entry) => entry.rows.map((row) => row.item.id))).toEqual(['it-zip'])
    expect(groupsOf(rows, 'hold').flatMap((entry) => entry.rows.map((row) => row.item.id))).toEqual(['it-cow'])
    expect(groupsOf(rows, 'finished')).toHaveLength(1)
    expect(groupsOf(rows, 'fabric')).toEqual([])
  })
  it('says where, how much, for whom, and what is missing, with Buy beside it; what is on hold says so', () => {
    const html = render(createElement(NowView, { model: model(WAREHOUSE), say: say.en, onAction: nothing }))
    for (const text of ['A3-2', 'rack A', '80 missing', 'Buy…', 'on hold', '9 hides', 'lot L-0032', 'SEED-SO-0114 · Seed Racing', 'Trims', 'Finished pieces', 'Goods came in…', 'Count…', 'Place labels', 'Missing 1']) expect(html, text).toContain(text)
    expect(html).not.toMatch(NO_KEYS)
    const italian = render(createElement(NowView, { model: model(WAREHOUSE), say: say.it, onAction: nothing }), 'it')
    for (const text of ['ne mancano 80', '31,4 m²', 'bloccato', 'Compra…']) expect(italian, text).toContain(text)
    expect(italian).not.toMatch(NO_KEYS)
  })
  it('what is on hold says what it waits for, with the door to exactly that window for who may answer it', () => {
    const lab = ['quality.lots.view', 'quality.lots.test', 'quality.lots.release']
    const shown = (permissions: readonly string[], locale: 'en' | 'it' = 'it') => render(createElement(NowView, { model: model([...WAREHOUSE, ...permissions]), say: say[locale], onAction: nothing }), locale)
    const italian = shown(lab)
    for (const text of ['Aspetta la prova del cromo VI', 'Scrivi il risultato…', '/compliance/tests/lot-32?act=result']) expect(italian, text).toContain(text)
    // Who may look and not write opens the test; who sees no test at all reads only what it waits for.
    expect(shown(['quality.lots.view'])).toContain('Apri il lotto')
    expect(shown([])).toContain('Aspetta la prova del cromo VI')
    expect(shown([])).not.toContain('/compliance/tests')
    expect([holdDoorOf('CHECK', { id: 'l-1' }, 1, '/w/SCA', lab), holdDoorOf('TEST_WAITS', null, 2, '/w/SCA', lab), holdDoorOf('TEST_FAILED', { id: 'l-1' }, 1, '/w/SCA', lab), holdDoorOf('NOT_GOOD', null, 0, '/w/SCA', lab)]).toEqual([
      { key: 'release', href: '/w/SCA/compliance/tests/l-1?act=release' },
      { key: 'openAll', href: '/w/SCA/compliance/tests?view=waiting' },
      { key: 'open', href: '/w/SCA/compliance/tests/l-1' },
      // On the shelf for bad goods, kept without lots: there is no page to open.
      null,
    ])
  })
  it('a person who only looks has no act; who may not order asks', () => {
    const reader = render(createElement(NowView, { model: model(['inventory.stock.view'], { rights: { ...stockRights(['inventory.stock.view']), buy: null, always: false } }), say: say.en, onAction: nothing }))
    for (const text of ['Buy…', 'Count…', 'Goods came in…', 'Place labels']) expect(reader, text).not.toContain(text)
    const asks = render(createElement(NowView, { model: model(WAREHOUSE, { rights: { ...stockRights(WAREHOUSE), buy: 'ASK', always: false } }), say: say.en, onAction: nothing }))
    expect(asks).toContain('Ask to buy…')
  })
  it('the search also finds a hide, a basket and a box, each with its door', () => {
    const beyond: StockNow['beyond'] = [
      { kind: 'HIDE', id: 'h-1', code: '27-L-0031', name: 'Cowhide', quantity: '4.1000', uom: 'M2', place: { code: 'H1', name: 'hide rack 1' } },
      { kind: 'BASKET', id: 'b-1', name: 'B-0405', what: 'Racing suit', size: '52', orderId: 'so-112', orderNumber: 'SEED-SO-0112', customer: 'Seed Racing', where: { it: 'Cucitura', en: 'Stitching' }, ready: false, since: '2026-12-22T07:20:00.000Z' },
      { kind: 'BOX', id: 'sh-1', number: 'SEED-SH-0027', customer: 'Seed Racing', orderNumber: 'SEED-SO-0110', boxes: 1, status: 'SHIPPED', left: '2026-12-18T10:00:00.000Z', carrier: 'DHL' },
    ]
    const html = render(createElement(NowView, { model: model(WAREHOUSE, { q: '27', list: stockNow({ rows: [], beyond }) }), say: say.en, onAction: nothing }))
    for (const text of ['Hide 27-L-0031', 'H1', 'Racing suit, 52', 'Stitching', 'since today', 'SEED-SH-0027 · 1 box', 'On the way', '/production/bundles/b-1', '/warehouse/hides/h-1', '/warehouse/shipments/sh-1']) expect(html, text).toContain(text)
    expect(html).not.toMatch(NO_KEYS)
  })
})

describe('the thing beside the list', () => {
  const html = (over: Partial<NowModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(NowView, { model: model(WAREHOUSE, { open: OPEN, item: stockItem(), ...over }), say: say[locale], onAction: nothing }), locale)
  it('says who waits, at which step, what comes, and every act with its way back', () => {
    const text = html()
    for (const words of ['It is here', 'bought from Seed Zips · last order 200', 'Order SEED-SO-0112 needs it at Stitching on', '200 come on', 'Give to an order…', 'Move…', 'Count it…', '− 20', 'to order SEED-SO-0104', 'Walter Warehouse', 'Undo', 'Take back…', 'count of place A3', '+ 200', 'from Seed Zips', 'Open the delivery', 'warehouse/moves?thing=it-zip&at=site-1']) expect(text, words).toContain(words)
    expect(text).not.toMatch(NO_KEYS)
    expect(html({}, 'it')).not.toMatch(NO_KEYS)
  })
  it('never stands in a drawer: a window it opens would lie under it', () => {
    expect(readFileSync(join(__dirname, 'view/NowView.tsx'), 'utf8')).not.toMatch(/<Drawer|DetailDrawer/)
  })
  it('shows a button only to who may, and why something is on hold', () => {
    const none = html({ item: stockItem({ may: { give: false, over: false, move: false, count: false } }) })
    for (const words of ['Give to an order…</', 'Move…</', 'Count it…']) expect(none, words).not.toContain(words)
    const held = html({ open: { siteId: 'site-1', itemId: 'it-cow', colourId: 'c-red' }, item: leatherItem() })
    for (const words of ['On hold: its test is not here yet', 'HOLD', 'H1', '12 m²']) expect(held, words).toContain(words)
  })
})

describe('"Give to an order…"', () => {
  it('fills in the order that needs it first and what it needs, never more than is there', () => {
    const item = stockItem()
    const draft = giveDraft(item, false)
    expect([draft.needKey, draft.amount]).toEqual(['so-104', '20'])
    expect(giveBody(item, draft)).toEqual({ siteId: 'site-1', itemId: 'it-zip', itemColourId: null, orderId: 'so-104', quantity: '20' })
    expect(giveDraft(stockItem({ lying: [lyingPart({ quantity: '12.5000' })] }), true).amount).toBe('12,5')
    expect(giveBody(item, { ...withOrder(item, draft, 'wo-7', false), amount: '1', overReason: 'Two broke.' })).toEqual({ siteId: 'site-1', itemId: 'it-zip', itemColourId: null, workOrderId: 'wo-7', quantity: '1', overReason: 'Two broke.' })
  })
  it('holds with the reason: no number, more than there is, more than needed without a word or without the right', () => {
    const item = stockItem()
    const draft = giveDraft(item, false)
    expect(giveHeld(item, draft)).toBeNull()
    expect(giveHeld(item, { ...draft, amount: '' })?.key).toBe('give.held.amount')
    expect(giveHeld(item, { ...draft, amount: '41' })?.key).toBe('give.held.there')
    expect(giveHeld(item, { ...draft, amount: '21' })?.key).toBe('give.held.why')
    expect(giveHeld(item, { ...draft, amount: '21', overReason: 'One broke' })).toBeNull()
    expect(giveHeld(stockItem({ may: { ...item.may, over: false } }), { ...draft, amount: '21', overReason: 'One broke' })?.key).toBe('give.held.over')
    expect(giveHeld(stockItem({ needs: [] }), draft)?.key).toBe('give.held.order')
    // What lies in rolls with their own tags is the cutting table's: not filled in, said before anybody types, and held.
    const rolls = stockItem({ numbers: { ...item.numbers, inRolls: '28.0000' } })
    expect(giveDraft(rolls, false).amount).toBe('12')
    expect(giveHeld(rolls, { ...draft, amount: '13' })?.key).toBe('give.held.rolls')
    const said = render(createElement(GiveWindow, { state: { ref: OPEN, item: rolls, failed: false, draft: giveDraft(rolls, false), busy: false, problem: null }, say: say.en, onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }))
    expect(said).toContain('28 more lie in rolls with their own tags')
    expect(said).toContain('12 there')
  })
  it('says it in the window: the order with what it needs, the number, the button with the number', () => {
    const item = stockItem()
    const html = render(createElement(GiveWindow, { state: { ref: OPEN, item, failed: false, draft: giveDraft(item, false), busy: false, problem: null }, say: say.en, onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }))
    for (const words of ['Zip black, 60 cm · 40 there', 'SEED-SO-0104 · Seed Racing · needs 20', 'SEED-WO-0007 · has all it needs', 'value="20"', 'Give 20 | goes']) expect(html, words).toContain(words)
    expect(html).not.toMatch(NO_KEYS)
  })
  it('leather goes hide by hide, what is on hold is not offered; a hide too many asks why', () => {
    const item = leatherItem()
    const draft = giveDraft(item, false)
    expect(giveHeld(item, draft)?.key).toBe('give.held.hides')
    expect(isOver(item, { ...draft, hideIds: ['h-2'] })).toBe(false)
    expect(isOver(item, { ...draft, hideIds: ['h-1', 'h-2'] })).toBe(true)
    expect(giveBody(item, { ...draft, hideIds: ['h-1'] })).toEqual({ siteId: 'site-1', itemId: 'it-cow', itemColourId: 'c-red', orderId: 'so-104', hideIds: ['h-1'] })
    const html = render(createElement(GiveWindow, { state: { ref: OPEN, item, failed: false, draft: { ...draft, hideIds: ['h-1'] }, busy: false, problem: null }, say: say.en, onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }))
    for (const words of ['H-1 · 4 m² · H1 · L-0031', '1 hide · 4 m² together', '4 m² more lie here on hold', 'Give 4 m² | goes']) expect(html, words).toContain(words)
    expect(html).not.toContain('H-3')
    expect(html).not.toMatch(NO_KEYS)
  })
})

describe('"Move…"', () => {
  it('takes all of it from where most lies; only what differs is sent', () => {
    const item = stockItem({ lying: [lyingPart({ place: { id: 'p-b11', code: 'B1-1', name: 'rack B', blocked: false, forHold: false, away: false }, quantity: '3.0000' }), lyingPart()] })
    const sources = sourcesOf(item.lying)
    expect(sources.map((source) => [source.code, source.quantity])).toEqual([['A3-2', '40'], ['B1-1', '3']])
    const draft = moveDraft(sources, false)
    expect(moveHeld(sources[0], draft)?.key).toBe('move.held.to')
    const to = placeOf(PLACES, 'b1-1')!
    expect(to.id).toBe('p-b11')
    expect(moveBody(item, sources[0]!, { ...draft, to })).toEqual({ siteId: 'site-1', itemId: 'it-zip', itemColourId: null, fromLocationId: 'p-a32', toLocationId: 'p-b11' })
    expect(moveBody(item, sources[0]!, { ...draft, to, amount: '4' }).quantity).toBe('4')
    expect(moveHeld(sources[0], { ...draft, to, amount: '41' })?.key).toBe('move.held.there')
    expect(moveHeld(undefined, draft)?.key).toBe('move.held.nothing')
  })
  it('from the list of what is on hold it starts at the hold place; the older list names the place', () => {
    const part = (id: string, code: string, forHold: boolean, quantity: string) => lyingPart({ place: { id, code, name: code, blocked: false, forHold, away: false }, quantity, ...(forHold ? { hold: { why: 'QUALITY', words: null, note: null } as never } : {}) })
    const sources = sourcesOf([part('p-f2', 'F2', false, '5.0000'), part('p-hold', 'HOLD', true, '17.0000')])
    const from = (wanted?: string) => sources.find((source) => source.key === moveDraft(sources, false, wanted).source)!.code
    expect([from(), from(FROM_HOLD), from('p-hold'), from('p-gone')]).toEqual(['F2', 'HOLD', 'HOLD', 'F2'])
    expect(sourcesOf([part('p-f2', 'F2', false, '5.0000')]).map((source) => source.key)).toContain(moveDraft(sourcesOf([part('p-f2', 'F2', false, '5.0000')]), false, FROM_HOLD).source)
  })
  it('what is on a lorry or at a workshop is said, and in no number a person could take', () => {
    const lorry = lyingPart({ place: { id: 'p-tr', code: 'A1-TRANSIT', name: 'on the way to B1', blocked: false, forHold: false, away: true }, quantity: '30.0000' })
    const item = stockItem({ lying: [lyingPart(), lorry], numbers: { ...stockItem().numbers, away: '30.0000' } })
    expect(sourcesOf(item.lying).map((source) => source.code)).toEqual(['A3-2'])
    expect(giveHeld(item, { ...giveDraft(item, false), amount: '41' })?.key).toBe('give.held.there')
    const html = render(createElement(NowView, { model: model(WAREHOUSE, { open: OPEN, item, list: stockNow({ rows: [nowRow({ away: '30.0000' })] }) }), say: say.en, onAction: nothing }))
    for (const words of ['30 more are away: on the way to B1', '30 more away']) expect(html, words).toContain(words)
  })
  it('a place by its code or its label; never the same, a closed one, or an open one for a lot on hold', () => {
    expect(placeOf(PLACES, ' a1-a3-2 ')?.code).toBe('A3-2')
    expect(placeOf(PLACES, 'rack B')).toBeNull()
    const [open, held] = sourcesOf(leatherItem().lying)
    expect(placesFor(PLACES, open, false).map((place) => place.code)).toEqual(['A3-2', 'B1-1', 'HOLD-2'])
    expect(placesFor(PLACES, held, false).map((place) => place.code)).toEqual(['HOLD-2'])
    expect(placesFor(PLACES, open, true).map((place) => place.code)).toContain('F2')
  })
  it('hides go whole; those chosen are named, all of them are not', () => {
    const item = leatherItem()
    const sources = sourcesOf(item.lying)
    const draft = { ...moveDraft(sources, false), to: PLACES[1]! }
    expect(draft.hideIds).toEqual(['h-1', 'h-2'])
    expect(moveBody(item, sources[0]!, draft).hideIds).toBeUndefined()
    expect(moveBody(item, sources[0]!, { ...draft, hideIds: ['h-2'] }).hideIds).toEqual(['h-2'])
    expect(moveBody(item, sources[1]!, { ...draft, source: sources[1]!.key, hideIds: ['h-3'] })).toMatchObject({ onHold: true, fromLocationId: 'p-hold' })
    expect(moveHeld({ ...sources[0]!, inRolls: true }, draft)?.key).toBe('move.held.rolls')
  })
})

describe('"Count…"', () => {
  const facts = countWindow()
  const typed = { ...EMPTY_COUNT, typed: { [countKey(facts.lines[1]!)]: '304' } }
  it('only the differences are typed; every line goes with what the app said', () => {
    expect(differencesOf(facts, EMPTY_COUNT, false)).toBe(0)
    expect(differencesOf(facts, typed, false)).toBe(1)
    expect(countBody({ siteId: 'site-1', placeId: 'p-a32' }, facts, typed, false)).toEqual({
      siteId: 'site-1',
      locationId: 'p-a32',
      lines: [
        { locationId: 'p-a32', itemId: 'it-zip', itemColourId: null, lotId: null, hideId: null, says: '40.0000', counted: '40' },
        { locationId: 'p-a32', itemId: 'it-pull', itemColourId: 'c-red', lotId: null, hideId: null, says: '310.0000', counted: '304' },
      ],
    })
    expect(countBody({ siteId: 'site-1', itemId: 'it-zip', colourId: null }, countWindow({ lines: [countRow()] }), { typed: {}, found: [{ key: 'f', placeId: 'p-b11', place: 'B1-1', itemId: 'it-zip', colourId: null, name: 'Zip', uom: 'PCS', counted: '2' }] }, false)).toMatchObject({ noColour: true, lines: [{}, { locationId: 'p-b11', says: '0', counted: '2' }] })
  })
  it('holds while a number is missing or another count holds it', () => {
    expect(countHeld(facts, typed, false)).toBeNull()
    expect(countHeld(facts, { ...typed, typed: { [countKey(facts.lines[0]!)]: 'x' } }, false)).toEqual({ key: 'count.held.number', params: { thing: 'Zip black, 60 cm' } })
    expect(countHeld(countWindow({ countedBy: ['SC-1'] }), EMPTY_COUNT, false)?.key).toBe('count.held.counts')
    expect(countHeld(countWindow({ lines: [] }), EMPTY_COUNT, false)?.key).toBe('count.held.nothing')
  })
  it('says what differs beside each line', () => {
    const state = { sites: [{ id: 'site-1', name: 'Seed plant A1' }], scope: { siteId: 'site-1', placeId: 'p-a32' }, facts, places: PLACES, failed: false, placeText: '', draft: typed, adding: null, busy: false, problem: null }
    const actions = { onPlaceText: nothing, onPlace: nothing, onDraft: nothing, onAdding: nothing, onFound: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }
    const html = render(createElement(CountWindow, { state, say: say.en, prefix: '/w/SCA', differences: 1, actions }))
    for (const words of ['Count place A3', '2 things · you count, the app writes', '310', 'value="304"', '6 less', 'same', '1 difference', 'A big difference asks a second person.', 'Write the count | goes']) expect(html, words).toContain(words)
    expect(html).not.toMatch(NO_KEYS)
    expect(render(createElement(CountWindow, { state, say: say.it, prefix: '/w/SCA', differences: 1, actions }), 'it')).not.toMatch(NO_KEYS)
    // The place first, when nobody said it.
    expect(render(createElement(CountWindow, { state: { ...state, scope: null, facts: null }, say: say.en, prefix: '/w/SCA', differences: 0, actions }))).toContain('Write the count | Say which place.')
  })
})

describe('what happened', () => {
  it('is one sentence for each kind of act', () => {
    expect(actSaid(act())).toEqual({ key: 'act.GIVEN.order', params: { orders: 'SEED-SO-0104', count: 1 } })
    expect(actSaid(act({ orders: [] }))).toEqual({ key: 'act.GIVEN.work', params: { work: 'SEED-WO-0104' } })
    expect(actSaid(act({ kind: 'MOVED', to: ['B1-1'] }))).toEqual({ key: 'act.MOVED', params: { from: 'A3-2', to: 'B1-1' } })
    expect(actSaid(countAct())).toEqual({ key: 'act.COUNTED.place', params: { place: 'A3' } })
    expect(say.en.t('act.GIVEN.order', { orders: 'A, B', count: 2 })).toBe('to orders A, B')
  })
  it('Undo at once for today, a question for a count and older things, none where there is no way back', () => {
    const button = (value: Parameters<typeof backButton>[0]) => backButton(value, TODAY, say.en.dayOf)
    expect(button(act())).toBe('UNDO')
    expect(button(act({ at: '2026-12-20T07:10:00.000Z' }))).toBe('ASK')
    expect(button(countAct())).toBe('ASK')
    expect(button(act({ back: { way: 'DELIVERY' } }))).toBe('DELIVERY')
    expect(button(act({ back: { way: 'NONE', why: 'CUT' } }))).toBeNull()
  })
  it('a count names who counted and who wrote it into the stock; one name when it is one person', () => {
    const said = (over: Partial<Act>, locale: 'en' | 'it' = 'en') => actWho(countAct(over), say[locale])
    const count = countAct().count!
    expect(said({ by: 'Seed Sofia' })).toBe('counted by Seed Walter, written by Seed Sofia')
    expect(said({ by: 'Seed Sofia' }, 'it')).toBe('contato da Seed Walter, scritto da Seed Sofia')
    expect(said({ by: 'Seed Walter' })).toBe('Seed Walter')
    expect(said({ by: 'Seed Sofia', count: { ...count, countedBy: ['Seed Walter', 'Seed Vito'] } })).toBe('counted by Seed Walter, Seed Vito, written by Seed Sofia')
    // A plant that shows no worker's name: who wrote it, or nobody.
    expect(said({ by: 'Seed Sofia', count: { ...count, countedBy: [] } })).toBe('Seed Sofia')
    expect(said({ by: null, count: { ...count, countedBy: [] } })).toBeNull()
    expect(said({ by: 'Seed Sofia', isBack: true })).toBe('Seed Sofia')
    expect(actWho(act({ by: 'Seed Walter' }), say.en)).toBe('Seed Walter')
  })

  it('the heading of every tab is the name of the whole, in the row the shell keeps for it', () => {
    const claims: string[] = []
    const slot = { element: null, claim: () => (claims.push('claimed'), () => undefined) }
    const html = render(createElement(BandSlotContext.Provider, { value: slot }, createElement(StockTabs, { on: 'deliveries', prefix: '/w/SCA', permissions: WAREHOUSE, counts: null })))
    // Without a row of the shell the tabs alone name the page: no second heading.
    expect(html).not.toContain('<h1')
    expect(html).toContain('Deliveries')
    expect([stockWordsFor('en')('title'), stockWordsFor('it')('title')]).toEqual(['Stock', 'Giacenze'])
  })

  it('the history shows each act with its amount and its button, in both languages', () => {
    const history: HistoryModel = { prefix: '/w/SCA', permissions: WAREHOUSE, counts: null, acts: [act(), countAct(), act({ id: 'mv-3', back: { way: 'NONE', why: 'CUT' } }), act({ id: 'mv-4', isBack: true, back: { way: 'NONE', why: 'IS_BACK' } })], more: true, busy: false, failed: false, q: '', show: 'all', oneThing: false, undoing: null }
    const html = render(createElement(HistoryView, { model: history, say: say.en, onAction: nothing }))
    for (const words of ['Zip black, 60 cm', 'to order SEED-SO-0104', '− 20', 'Puller, Red', '− 6', 'Undo', 'Take back…', 'cut already', 'taken back', 'Show more']) expect(html, words).toContain(words)
    expect(html).not.toMatch(NO_KEYS)
    expect(render(createElement(HistoryView, { model: history, say: say.it, onAction: nothing }), 'it')).not.toMatch(NO_KEYS)
    expect(render(createElement(ActBackWindow, { state: { act: countAct(), note: '', busy: false, problem: null }, say: say.en, onNote: nothing, onPress: nothing, onClose: nothing }))).not.toMatch(NO_KEYS)
    const asked = render(createElement(ActBackWindow, { state: { act: countAct(), note: '', busy: false, problem: null }, say: say.en, onNote: nothing, onPress: nothing, onClose: nothing }))
    for (const words of ['The whole count goes back: 1 difference.', 'Puller, Red', '− 6', 'Take back | goes']) expect(asked, words).toContain(words)
    // A count two people said yes to: the press asks, and the words say who answers.
    const second = render(createElement(ActBackWindow, { state: { act: { ...countAct(), back: { way: 'PRESS', second: true } }, note: '', busy: false, problem: null }, say: say.en, onNote: nothing, onPress: nothing, onClose: nothing }))
    for (const words of ['a second person says yes to its way back too', 'Ask for it | goes']) expect(second, words).toContain(words)
    const waits = render(createElement(HistoryView, { model: { ...history, acts: [{ ...countAct(), back: { way: 'NONE', why: 'WAITS' } }, act({ id: 'mv-9', back: { way: 'NONE', why: 'QUALITY' } })] }, say: say.it, onAction: nothing }), 'it')
    for (const words of ['aspetta una seconda persona', 'solo la Qualità lo sblocca']) expect(waits, words).toContain(words)
    expect(waits).not.toMatch(NO_KEYS)
    const move = render(createElement(MoveWindow, { state: { ref: OPEN, item: stockItem(), places: PLACES, failed: false, draft: moveDraft(sourcesOf(stockItem().lying), false), waits: NOBODY_ASKS, busy: false, problem: null }, say: say.en, onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }))
    for (const words of ['Zip black, 60 cm · 40 on A3-2', 'All of it: 40.', 'Move | Say where it goes.']) expect(move, words).toContain(words)
    expect(move).not.toMatch(NO_KEYS)
    const leather = render(createElement(MoveWindow, { state: { ref: OPEN, item: leatherItem(), places: PLACES, failed: false, draft: { ...moveDraft(sourcesOf(leatherItem().lying), false), to: PLACES[1]! }, waits: NOBODY_ASKS, busy: false, problem: null }, say: say.it, onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }), 'it')
    for (const words of ['Vanno 2 di 2.', 'HOLD · 4 m² · bloccato', 'B1-1', 'Sposta | goes']) expect(leather, words).toContain(words)
    expect(leather).not.toMatch(NO_KEYS)
  })
})

describe('which garment is it', () => {
  const [one, two, bare] = [
    { moveId: 'mv-1', atMost: 1, number: 'SEED-SN-0002', since: '2026-12-21T09:05:00.000Z', came: 'RETURN' as const, paper: 'SEED-RMA-7' },
    { moveId: 'mv-2', atMost: 1, number: 'SEED-SN-0003', since: '2026-12-22T09:05:00.000Z', came: 'PARCEL' as const, paper: null },
    { moveId: 'mv-3', atMost: 3, number: null, since: '2026-12-22T10:15:00.000Z', came: 'PARCEL' as const, paper: 'SEED-SH-9' },
  ]
  const waits: Waits = { asks: true, pieces: 5, garments: [one, two, bare] }
  const jacket = stockItem({ item: { ...stockItem().item, id: 'it-jacket', kind: 'FINISHED' }, lying: [lyingPart({ place: { id: 'p-hold', code: 'HOLD', name: 'waits', blocked: false, forHold: true, away: false }, quantity: '5.0000' })] })
  const sources = sourcesOf(jacket.lying)
  const draft = { ...moveDraft(sources, false), to: PLACES[1]! }

  it('is read for finished garments that lie loose where they wait, and for nothing else', () => {
    expect(mayAskWhich(jacket, sources[0], PLACES)).toBe(true)
    expect(mayAskWhich(stockItem(), sourcesOf(stockItem().lying)[0], PLACES)).toBe(false)
    expect(mayAskWhich(leatherItem(), sourcesOf(leatherItem().lying)[0], PLACES)).toBe(false)
    expect(mayAskWhich(jacket, { ...sources[0]!, placeId: 'p-f2' }, PLACES)).toBe(false)
    expect(mayAskWhich(jacket, undefined, PLACES)).toBe(false)
  })
  it('nothing is chosen for the person, and the press waits until it is said', () => {
    expect(moveHeld(sources[0], draft, waits)?.key).toBe('which.held')
    const chosen = { ...draft, which: pick({}, two, 1, waits) }
    expect(moveHeld(sources[0], chosen, waits)).toBeNull()
    expect(moveBody(jacket, sources[0]!, chosen, waits)).toMatchObject({ fromLocationId: 'p-hold', quantity: '1', which: [{ moveId: 'mv-2', quantity: 1 }] })
    // Nobody asks: no word about which. Of garments it says how many the person saw: one that came since stays.
    expect(moveBody(jacket, sources[0]!, draft).quantity).toBe('5')
    expect(moveBody(jacket, sources[0]!, draft)).not.toHaveProperty('which')
    expect(moveHeld(sources[0], { ...draft, which: { 'mv-3': 3, 'mv-1': 1 } }, { ...waits, pieces: 3 })).toEqual({ key: 'which.tooMany', params: { count: 3 } })
  })
  it('all of them is one tick: it says how many the person saw, and nothing about which', () => {
    const all = { ...draft, which: 'ALL' as const }
    expect(moveHeld(sources[0], all, waits)).toBeNull()
    expect(moveBody(jacket, sources[0]!, all, waits).quantity).toBe('5')
    expect(moveBody(jacket, sources[0]!, all, waits)).not.toHaveProperty('which')
    expect(pickedPieces('ALL', waits)).toBe(5)
    // One tick taken away: the others stay.
    expect(pick('ALL', one, null, waits)).toEqual({ 'mv-2': 1, 'mv-3': 3 })
    // Read again: it was said of another list.
    expect(stillThere('ALL', waits)).toEqual({})
  })
  it('a number can be deleted and typed again; never more of one than lie there, and what left meanwhile is not chosen any more', () => {
    const empty = pick(pick({}, bare, 1, waits), bare, 0, waits)
    expect([empty, moveHeld(sources[0], { ...draft, which: empty }, waits)?.key]).toEqual([{ 'mv-3': 0 }, 'move.held.amount'])
    expect(moveHeld(sources[0], { ...draft, which: pick(empty, bare, 9, waits) }, waits)).toEqual({ key: 'which.tooMany', params: { count: 3 } })
    expect(pick({ 'mv-1': 1 }, one, null, waits)).toEqual({})
    const picks = pick(pick({}, one, 1, waits), bare, 3, waits)
    expect([pickedPieces(picks, waits), whichBody(picks)]).toEqual([4, [{ moveId: 'mv-1', quantity: 1 }, { moveId: 'mv-3', quantity: 3 }]])
    expect(stillThere(picks, { ...waits, garments: [{ ...bare, atMost: 2 }] })).toEqual({ 'mv-3': 2 })
  })
  it('each is known by its number, or by when and with what it came, in both languages', () => {
    const state = { ref: OPEN, item: jacket, places: PLACES, failed: false, draft: { ...draft, which: pick({}, bare, 2, waits) }, waits, busy: false, problem: null }
    const window = (over: object, locale: 'en' | 'it') => render(createElement(MoveWindow, { state: { ...state, ...over }, say: say[locale], onDraft: nothing, onPress: nothing, onAgain: nothing, onClose: nothing }), locale)
    const html = window({}, 'en')
    for (const words of ['Which one?', 'SEED-SN-0002 · return SEED-RMA-7', 'SEED-SN-0003 · came back in an opened parcel', 'no number · up to 3 pieces · opened parcel SEED-SH-9', 'of 3', 'All 5', '2 of 5 go.', 'Move | goes']) expect(html, words).toContain(words)
    expect(html).not.toContain('All of it')
    expect(html).not.toMatch(NO_KEYS)
    const italian = window({ draft }, 'it')
    for (const words of ['Quale?', 'SEED-SN-0002 · reso SEED-RMA-7', 'senza numero · fino a 3 capi · pacco aperto SEED-SH-9', 'Sposta | Di’ quale è.']) expect(italian, words).toContain(words)
    expect(italian).not.toMatch(NO_KEYS)
    expect(window({ waits: null }, 'en')).toContain('Move | Reading…')
    expect(window({ draft: { ...draft, which: 'ALL' } }, 'it')).toContain('Vanno 5 di 5.')
  })
})

describe('a no of the server', () => {
  const no = (paths: Record<string, string>, status = 409) => new ApiError(status === 403 ? 'forbidden' : 'conflict', status, 'conflict', 'The server’s own words.', 'r-1', Object.entries(paths).map(([path, message]) => ({ path, message })))
  const pieces = (value: string) => String(Number(value))
  it('is said in our words from its code, with its figures', () => {
    expect(problemOf('give', no({ 'refusal/NOT_ENOUGH': '', 'facts/free': '1.0000', 'facts/onHold': '0.0000' }), pieces)).toEqual({ key: 'give.problem.NOT_ENOUGH', params: { free: '1' } })
    expect(problemOf('give', no({ 'refusal/NOT_ENOUGH': '', 'facts/free': '1.0000', 'facts/onHold': '9.0000' }), pieces)).toEqual({ key: 'give.problem.NOT_ENOUGH_HOLD', params: { free: '1', hold: '9' } })
    expect(problemOf('give', no({ 'refusal/NOT_ENOUGH': '', 'facts/free': '1.0000', 'facts/onHold': '0.0000', 'facts/inRolls': '44.5000' }), pieces)).toEqual({ key: 'give.problem.NOT_ENOUGH_ROLLS', params: { free: '1', rolls: '44.5' } })
    expect(problemOf('move', no({ 'warehouse/HOLD_PLACE': '' }), pieces).key).toBe('move.problem.HOLD_PLACE')
    expect(problemOf('count', no({ 'refusal/CHANGED': '', 'body/lines/0/says': '1' }), pieces).key).toBe('count.problem.CHANGED')
    expect(problemOf('back', no({ 'refusal/MAY_NOT': '' }, 403), pieces).key).toBe('undo.problem.MAY_NOT')
    expect(problemOf('back', no({ 'body/moves': 'less there' }), pieces).key).toBe('undo.problem.used')
    expect(problemOf('give', new Error('x'), pieces).key).toBe('problem.lost')
  })
})

describe('the words', () => {
  const flat = (value: object, front = ''): string[] => Object.entries(value).flatMap(([key, entry]) => (typeof entry === 'string' ? [`${front}${key}`] : flat(entry as object, `${front}${key}.`)))
  it('stand in both languages, and every one a screen names is there', () => {
    expect(flat(it_).sort()).toEqual(flat(en).sort())
    const known = new Set(flat(en).map((key) => key.replace(/_(one|other)$/, '')))
    const folders = [join(__dirname), join(__dirname, 'view'), join(__dirname, '../history'), join(__dirname, '../history/view'), join(__dirname, '..')]
    const files = folders.flatMap((folder) => readdirSync(folder).filter((name) => /\.tsx?$/.test(name) && !name.includes('.vitest.') && name !== 'fixtures.ts').map((name) => join(folder, name)))
    const used = files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/(?:\bt\(|key: |\? |: |=== null \? )'([a-z][a-zA-Z]*(?:\.[a-zA-Z_]+)+|(?:busy|reading|readFailed|again|open|close|onHold|howMany|noMatch|andMore|things|hides))'/g)].map((match) => match[1]!))
    expect([...new Set(used)].filter((key) => !known.has(key) && !/^(inventory|purchasing|tasks|print|money|orders)\./.test(key))).toEqual([])
    for (const show of ['ORDER', 'ASK', 'TELL']) expect(known.has(`now.buy.${show}`)).toBe(true)
  })
  it('name every unit', () => {
    for (const uom of UOMS) expect(stockWordsFor('en')(`uom.${uom}`), uom).not.toContain('uom.')
  })
  it('no row or panel says an amount of money', () => {
    for (const locale of ['en', 'it'] as const) expect(JSON.stringify([nowRow(), leatherRow(), finishedRow(), stockItem(), leatherItem()]) + render(createElement(NowView, { model: model(WAREHOUSE, { open: OPEN, item: stockItem() }), say: say[locale], onAction: nothing }), locale)).not.toMatch(/€|EUR|unitPrice|unitCost/)
  })
})
