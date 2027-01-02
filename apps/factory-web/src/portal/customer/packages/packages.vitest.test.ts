import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { drawn } from '../../../lib/testing/drawn'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { PORTAL_AREAS, portalNavFor, recordPageOf } from '../../shell/nav/portal-nav'
import type { BookCustomer } from '../book/api'
import { packagesSchema, packageSchema, piecesSchema } from './api'
import { agreed, LIST, pack, piece, PIECES, row, SHOP } from './fixtures'
import {
  addressOf,
  askOf,
  barOf,
  boxHeld,
  pickShare,
  singlesOf,
  customersByOrder,
  draftFrom,
  EMPTY,
  hrefOf,
  invoiceNote,
  knownPlaces,
  mainActOf,
  noWhy,
  openGroups,
  NS,
  ordersName,
  pieceName,
  pickedOf,
  pickRow,
  picksOf,
  pictureSet,
  pieceUnder,
  placeReady,
  packagesOpen,
  readsPackages,
  refusalSaid,
  rowKey,
  samePlace,
  sendHeld, sendsPackages,
  sentBar,
  sharesOf,
  shownList,
  tickBox,
  undoable,
} from './model'
import { PackageListView } from './view/PackageListView'
import { PackageForm } from './view/PackageForm'
import { PackageView } from './view/PackageView'
import { PlaceList } from './view/PlaceWindow'
import { ReadyView } from './view/ReadyView'
import { packageWordsOf } from './words'

/** The customer's Packages without a browser: the rules, and each view drawn in both languages. Every name is made up. */

const LOCALES = ['en', 'it'] as const
const wordsFor = (locale: 'en' | 'it') => packageWordsOf(createTranslator(locale, messagesFor(locale, [NS])[NS]!), locale, () => new Date('2026-12-22T10:00:00.000Z'))
const draw = (element: ReactElement, locale: 'en' | 'it'): string => drawn(createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS, 'portal', 'ds-words']) }, element))
const t = wordsFor('en').t
const none = () => undefined
const [suit, jacket, hoodieReady, hoodieSoon] = PIECES.rows as [typeof PIECES.rows[number], typeof PIECES.rows[number], typeof PIECES.rows[number], typeof PIECES.rows[number]]

describe('the door', () => {
  const me = { packages: true, permissions: ['portal.salesOrders.view'] }
  it('is there only where the company switched packages on, for a customer who reads its orders', () => {
    expect(readsPackages({ kinds: ['CUSTOMER'], me })).toBe(true)
    expect(readsPackages({ kinds: ['CUSTOMER'], me: { ...me, packages: false } })).toBe(false)
    expect(readsPackages({ kinds: ['CUSTOMER'], me: { permissions: me.permissions } })).toBe(false)
    expect(readsPackages({ kinds: ['SUPPLIER'], me })).toBe(false)
  })
  it('not opened by the factory is another thing than no right: nobody is sent to an Admin who can not help', () => {
    expect([packagesOpen({ me }), packagesOpen({ me: { packages: false } }), packagesOpen({ me: {} })]).toEqual([true, false, false])
  })
  it('the menu has no row while it is off, also in the design review; a package opens its own page', () => {
    const ids = (packages?: boolean) => portalNavFor({ can: () => true, kinds: ['CUSTOMER'], everyPage: true, ...(packages === undefined ? {} : { packages }) }).areas.map((area) => area.id)
    expect(ids()).not.toContain('packages')
    expect(ids(false)).not.toContain('packages')
    expect(ids(true)).toContain('packages')
    expect(PORTAL_AREAS.find((area) => area.id === 'packages')).toMatchObject({ needs: 'packages', phone: 'tab' })
    expect(recordPageOf(['CUSTOMER'], 'Package', 'p1')).toBe('/packages/p1')
  })
})

describe('the address', () => {
  const of = (query: string) => addressOf(new URLSearchParams(query))
  it('names a tab, or an ask on the first tab', () => {
    expect(of('')).toEqual({ tab: 'ready', order: null, change: null, again: null })
    expect(of('tab=arrived').tab).toBe('arrived')
    expect(of('tab=nonsense').tab).toBe('ready')
    expect(of('tab=mine&change=p1&again=p2')).toEqual({ tab: 'ready', order: null, change: 'p1', again: null })
    expect(hrefOf('/p/SEED', { tab: 'mine' })).toBe('/p/SEED/packages?tab=mine')
    expect(hrefOf('/p/SEED', { order: 'o 1' })).toBe('/p/SEED/packages?order=o+1')
  })
})

describe('ready to send', () => {
  const shown = (ask: Partial<Parameters<typeof shownList>[1]> = {}) => shownList(PIECES, { query: '', filter: 'ALL', order: null, ...ask }, (id) => (id === 'order-14' ? 'Rider Otto Seed' : null))
  it('groups what is there, counts each filter, and finds a product, an order and a customer', () => {
    expect(shown().counts).toEqual({ ALL: 6, READY: 3, WAREHOUSE: 2, SOON: 1 })
    expect([shown().factory.map((entry) => entry.state), shown().taken.map((entry) => entry.state)]).toEqual([['READY', 'READY', 'READY'], ['IN_PACKAGE']])
    expect(shown({ filter: 'SOON' }).factory).toEqual([])
    const otto = shown({ query: 'otto' })
    expect([...otto.factory, ...otto.taken].map((entry) => entry.salesOrderLineId)).toEqual(['suit', 'gloves'])
    expect(shown({ query: 'seed-po-16' }).factory.map((entry) => entry.salesOrderLineId)).toEqual(['jacket'])
    expect(shown({ query: 'nothing like it' }).shown).toBe(0)
  })
  it('a box goes on whole: asked for one order, a box with pieces of another can not be ticked', () => {
    const [own, mixed] = PIECES.boxes
    expect([boxHeld(own!, 'order-14'), boxHeld(mixed!, 'order-14'), boxHeld(mixed!, null)]).toEqual([null, 'OTHER_ORDERS', null])
    expect(boxHeld({ ...own!, inPackage: { id: 'p', seq: 1 } }, null)).toBe('IN_PACKAGE')
  })
  it('single pieces of a box: one tick each, never with the whole box; all of them are the box again', () => {
    const box = PIECES.boxes[1]!
    const [suit4, club] = box.shares
    // One kind of piece alone in a box: one of them is not the whole box, both are.
    const alone = { ...box, pieces: 2, shares: [{ ...club!, quantity: 2, free: 2 }] }
    expect(pickShare(EMPTY, alone, alone.shares[0]!, 1)).toMatchObject({ boxes: [], some: { 'box-2|clubM|M': 1 } })
    expect(pickShare(EMPTY, alone, alone.shares[0]!, 2)).toMatchObject({ boxes: ['box-2'], some: {} })
    let draft = pickShare(EMPTY, box, club!, 5)
    expect(draft.some).toEqual({ 'box-2|clubM|M': 2 })
    const picked = pickedOf(draft, PIECES)
    expect([picked.pieces, picked.boxes.length, picked.orders.map((order) => order.id)]).toEqual([2, 0, ['order-16']])
    expect(askOf(draft, picked, SHOP, null)).toMatchObject({ lines: [], boxes: [], boxPieces: [{ shipmentId: 'box-2', salesOrderLineId: 'clubM', size: 'M', quantity: 2 }] })
    // The last one of it: the whole box goes, with one line of the ask.
    draft = pickShare(draft, box, suit4!, 1)
    expect([draft.boxes, draft.some]).toEqual([['box-2'], {}])
    expect(pickShare(draft, box, club!, 1)).toMatchObject({ boxes: [], some: { 'box-2|clubM|M': 1 } })
    // Some of it is gone or asked for: no whole box any more, and never more than are free.
    const part = { ...box, whole: false, shares: [suit4!, { ...club!, free: 1, asked: [{ id: 'pack-9', seq: 9, quantity: 1 }] }] }
    expect([boxHeld(part, null), pickShare(EMPTY, part, part.shares[1]!, 2).some]).toEqual(['PART', { 'box-2|clubM|M': 1 }])
    expect(pickedOf({ ...EMPTY, boxes: ['box-2'], some: { 'box-2|clubM|M': 2 } }, { rows: [], boxes: [part] }).pieces).toBe(1)
    // A box with one piece is that piece; for one order only its own pieces are offered.
    expect([singlesOf({ ...box, pieces: 1 }, null), singlesOf(box, 'order-16').map((share) => share.sizeKey), singlesOf({ ...box, inPackage: { id: 'p', seq: 1 } }, null)]).toEqual([[], ['M'], []])
  })
  it('the form of a package that is changed has its single pieces ticked again', () => {
    const line = { ...pack().lines[0]!, place: 'OUR_WAREHOUSE' as const, boxId: 'box-2', boxPieces: true, salesOrderLineId: 'clubM', sizeKey: 'M', quantity: 1 }
    expect(draftFrom(pack({ lines: [line] }), PIECES)).toMatchObject({ boxes: [], some: { 'box-2|clubM|M': 1 } })
    expect(draftFrom(pack({ lines: [{ ...line, boxPieces: false }] }), PIECES)).toMatchObject({ boxes: ['box-2'], some: {} })
  })
  it('a piece without a day stands apart: it is not "ready soon"', () => {
    const late = row('vest', piece('Team vest', 'M', 14), 'SOON', 2, { readyOn: null })
    const list = shownList({ rows: [...PIECES.rows, late], boxes: [] }, { query: '', filter: 'ALL', order: null }, () => null)
    expect([list.soon.map((entry) => entry.salesOrderLineId), list.late.map((entry) => entry.salesOrderLineId), list.counts.SOON]).toEqual([['hoodie'], ['vest'], 2])
    expect(shownList({ rows: [late], boxes: [] }, { query: '', filter: 'READY', order: null }, () => null).shown).toBe(0)
    const html = draw(createElement(ReadyView, { words: wordsFor('en'), prefix: '/p/SEED', list, ask: { query: '', filter: 'ALL', order: null }, draft: EMPTY, orderWords: null, onAsk: none, onPick: none, onBox: none, onShare: none, nameOf: () => null, mayPick: true }), 'en')
    // Ready pieces first; the others folded, those with a day before the one without; what cannot be ticked last.
    const at = (words: string) => html.indexOf(words)
    expect([at('ready now') < at('Not ready yet'), at('Not ready yet') < at('Ready on'), at('Ready on') < at('No day yet'), at('No day yet') < at('In a package already')]).toEqual([true, true, true, true])
    expect(html.match(/<details[^>]*open/g)).toBeNull()
  })
  it('a fold opens for what is asked for: a search, its filter, a ticked piece in it, or when it is all there is', () => {
    const ask = { query: '', filter: 'ALL' as const }
    expect(openGroups(shown(), ask, EMPTY)).toEqual({ notReady: false, taken: false })
    expect(openGroups(shown(), { ...ask, query: 'hoodie' }, EMPTY)).toEqual({ notReady: true, taken: true })
    expect(openGroups(shown({ filter: 'SOON' }), { ...ask, filter: 'SOON' }, EMPTY).notReady).toBe(true)
    expect(openGroups(shown(), ask, pickRow(EMPTY, hoodieSoon, 1)).notReady).toBe(true)
    const only = shownList({ rows: PIECES.rows.filter((entry) => entry.state === 'SOON'), boxes: [] }, { ...ask, order: null }, () => null)
    expect(openGroups(only, ask, EMPTY).notReady).toBe(true)
  })
  it('two pieces that differ in the colour alone never read the same; a made-to-measure piece says so, it has no size', () => {
    expect([pieceName(t, piece('Club jacket', '54', 14)), pieceName(t, piece('Club jacket', '54', 14, 'Red'))]).toEqual(['Club jacket · Black · 54', 'Club jacket · Red · 54'])
    expect(pieceName(t, piece('Race suit', null, 14))).toBe('Race suit · Black · made to measure')
  })

  it('a tick takes the pieces, never more than are there; ready and not ready pieces of one size are sent as one line', () => {
    let draft = pickRow(pickRow(EMPTY, hoodieReady, 5), hoodieSoon, 3)
    draft = tickBox(draft, 'box-1', true)
    const picked = pickedOf(draft, PIECES)
    expect([picked.pieces, picked.notReady]).toEqual([34, 3])
    const body = askOf(draft, picked, SHOP, null)
    expect(body.lines).toEqual([{ salesOrderLineId: 'hoodie', size: 'L', quantity: 4 }])
    expect([body.boxes, body.shownPrice, body.word]).toEqual([['box-1'], null, null])
    expect('shownPrice' in askOf(draft, picked, SHOP, undefined)).toBe(false)
    expect(pickRow(draft, hoodieSoon, 0).picks[rowKey(hoodieSoon)]).toBeUndefined()
    // A piece that went away meanwhile is not sent.
    expect(pickedOf(draft, { rows: [], boxes: [] }).pieces).toBe(0)
  })
  it('"Send a package" is only for who may send one', () => {
    const of = (...permissions: string[]) => sendsPackages({ permissions, preview: false })
    expect([of('portal.salesOrders.ask', 'money.price'), of('portal.salesOrders.ask'), of('money.price'), of()]).toEqual([true, false, false, false])
    expect(sendsPackages({ permissions: ['portal.salesOrders.ask', 'money.price'], preview: true })).toBe(false)
  })
  it('says why it can not be sent, one reason at a time', () => {
    const picked = pickedOf(pickRow(EMPTY, suit, 1), PIECES)
    const ask = { preview: false, maySend: true, offline: false, busy: false, picked, to: SHOP, draft: EMPTY }
    expect(sendHeld(ask)).toBeNull()
    expect(sendHeld({ ...ask, to: null })).toBe('place')
    expect(sendHeld({ ...ask, to: null, draft: { ...EMPTY, courier: { kind: 'COLLECTS', name: null } } })).toBeNull()
    expect(sendHeld({ ...ask, picked: pickedOf(EMPTY, PIECES) })).toBe('pick')
    expect(sendHeld({ ...ask, maySend: false })).toBe('right')
    expect(sendHeld({ ...ask, preview: true })).toBe('preview')
  })
})

describe('where it goes', () => {
  const customer = { id: 'c1', name: 'Seed Moto Shop', archivedAt: null, contacts: [], addresses: [{ id: 'a', label: null, lines: '12 Harbour Road', postcode: '10001', city: 'Seedtown', country: 'IT', isDelivery: true, seq: 1, version: 1 }], orders: [{ id: 'l', version: 1, order: { recordType: 'SalesOrder', recordId: 'order-16', yourNumber: 16, number: null, subject: null, life: 'CONFIRMED', lifeNote: null, promisedOn: null, shipped: false } }] } as unknown as BookCustomer
  it('the customer of the ticked order first, then last time, then its own address; each place once', () => {
    const known = (orders: Parameters<typeof knownPlaces>[0]['orders']) => knownPlaces({ orders, byOrder: customersByOrder([customer]), customers: [customer], last: PIECES.last!.to, own: [], partyName: 'Seed Racing' })
    expect(known([jacket.piece.order]).map((place) => place.from)).toEqual(['ORDER', 'LAST'])
    expect(known([suit.piece.order]).map((place) => place.from)).toEqual(['LAST', 'CUSTOMER'])
    expect(placeReady({ ...SHOP, lines: ' ' })).toBe(false)
  })
})

describe('a package', () => {
  it('is what the API answers', () => {
    expect(packageSchema.safeParse(pack()).success).toBe(true)
    expect(packagesSchema.safeParse(LIST).success).toBe(true)
    expect(piecesSchema.safeParse(PIECES).success).toBe(true)
  })
  it('sends only a pick that is not the factory\'s first one', () => {
    expect(picksOf(pack(), {})).toEqual([])
    expect(picksOf(pack(), { hoodie: 'hoodie' })).toEqual([])
    expect(picksOf(pack(), { hoodie: 'way-wait' })).toEqual([{ lineId: 'hoodie', offerId: 'way-wait' }])
    expect(picksOf(pack(), { hoodie: 'never offered' })).toEqual([])
  })
  it('the invoice has what leaves: said when another piece goes instead, not when the customer waits', () => {
    expect(invoiceNote(t, pack(), {})).toEqual({ sent: 'Club jacket · Black · L', later: 'Team hoodie · Black · L' })
    expect(invoiceNote(t, pack(), { hoodie: 'way-wait' })).toBeNull()
    expect(invoiceNote(t, agreed(), {})).toEqual({ sent: 'Club jacket · Black · L', later: 'Team hoodie · Black · L' })
  })
  it('one act for each state', () => {
    const base = agreed()
    expect(mainActOf(pack())).toBe('LOOK')
    expect(mainActOf(base)).toBe('TAKE_BACK')
    expect(mainActOf({ ...base, stage: 'PACKING', may: { ...base.may, takeBack: false, stop: true } })).toBe('STOP')
    expect(mainActOf({ ...base, stage: 'PACKING', stopAsked: true, may: { ...base.may, takeBack: false, stop: true } })).toBeNull()
    expect(mainActOf(LIST.packages[1]!)).toBe('TRACK')
    expect(mainActOf({ ...base, stage: 'REFUSED', may: { ...base.may, takeBack: false, sendAgain: true } })).toBe('AGAIN')
  })
  it('the bar: a yes is done, a change is now, a no stays at the start', () => {
    expect(barOf({ stage: 'CONFIRMED', place: 1 })).toEqual(['done', 'done', 'open', 'open', 'open'])
    expect(barOf({ stage: 'CHANGED', place: 1 })).toEqual(['done', 'now', 'open', 'open', 'open'])
    expect(barOf({ stage: 'ARRIVED', place: 4 })).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(barOf({ stage: 'REFUSED', place: -1 })).toEqual(['done', 'open', 'open', 'open', 'open'])
  })
  it('a delivery the factory sent by itself: being packed is not on the way', () => {
    expect(sentBar({ stage: 'PACKING' })).toEqual(['done', 'done', 'now', 'open', 'open'])
    expect(sentBar({ stage: 'ON_THE_WAY' })).toEqual(['done', 'done', 'done', 'now', 'open'])
    expect(sentBar({ stage: 'ARRIVED' })).toEqual(['done', 'done', 'done', 'done', 'done'])
  })
  it('takes back only its own last step; the pieces it shows are those that go', () => {
    expect(undoable(pack())).toBeNull()
    expect(undoable(agreed())).toBe('step-3')
    expect(sharesOf(agreed()).map((share) => [share.piece.name, share.quantity])).toEqual([['Race suit 1', 1], ['Club jacket', 2], ['Club jacket', 4]])
  })
  it('fills the form in again: the ready pieces first, then those that come', () => {
    const draft = draftFrom(agreed(), PIECES)
    expect(draft.picks).toEqual({ [rowKey(suit)]: 1, [rowKey(jacket)]: 2, [rowKey(hoodieReady)]: 1, [rowKey(hoodieSoon)]: 3 })
    expect([draft.to, draft.courier]).toEqual([SHOP, { kind: 'COURIER', name: 'Seed Express' }])
  })
  it('says a refusal it knows in the reader\'s language, and nothing for another', () => {
    const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: `refusal/${code}`, message: 'x' }])
    expect(refusalSaid(refused('BEING_PACKED'), 'en')).toBe('A first piece lies in a box already. Ask us to stop it.')
    expect(refusalSaid(refused('SOMETHING_ELSE'), 'it')).toBeNull()
  })
  it('a piece made to measure says for whom, and two designs of one product stay two pictures', () => {
    const suit = piece('Seed suit', null, 14)
    expect([pieceUnder(t, suit), pieceUnder(t, { ...suit, person: 'Ada Seed' }), pieceName(t, { ...suit, person: 'Ada Seed' }), pieceName(t, suit)]).toEqual(['Black · made to measure', 'Black · made to measure for Ada Seed', 'Seed suit · Black · made to measure for Ada Seed', 'Seed suit · Black · made to measure'])
    const at = (url: string) => ({ piece: { ...suit, picture: { url, expiresAt: '2026-12-22T10:00:00.000Z' } }, quantity: 1 })
    expect(pictureSet([at('/one'), at('/two'), at('/one')]).shown.map((share) => share.quantity)).toEqual([2, 1])
  })

  it('names orders as a sentence', () => {
    expect(ordersName(t, pack().orders)).toBe('your orders 14, 15 and 16')
    expect(ordersName(t, [{ id: 'x', seq: null, ref: 'SEED-PO' }])).toBe('SEED-PO')
  })
})

describe('drawn', () => {
  const RAW = /\b(ready|form|page|way|list|stage|band|bar|step|price|place|header|held|home)\.[a-zA-Z_]+/
  const views = (locale: 'en' | 'it'): Record<string, string> => {
    const words = wordsFor(locale)
    const page = (value: ReturnType<typeof pack>) => draw(createElement(PackageView, { words, prefix: '/p/SEED', pack: value, chosen: {}, busy: null, onChoose: none, onCopy: none, onReceived: none, onLabel: none }), locale)
    return {
      ready: draw(createElement(ReadyView, { words, prefix: '/p/SEED', list: shownList(PIECES, { query: '', filter: 'ALL', order: 'order-14' }, () => null), ask: { query: '', filter: 'ALL', order: 'order-14' }, draft: pickRow(EMPTY, jacket, 2), orderWords: null, onAsk: none, onPick: none, onBox: none, onShare: none, nameOf: () => null, mayPick: true }), locale),
      list: draw(createElement(PackageListView, { words, prefix: '/p/SEED', tab: 'mine', read: LIST, busy: null, onTakeBack: none, onStop: none, onAgain: none, onCopy: none }), locale),
      changed: page(pack()),
      agreed: page(agreed()),
      no: page(agreed({ state: 'REFUSED', stage: 'REFUSED', place: -1, refusal: { code: 'OTHER', words: 'The street has no number.' } })),
    }
  }
  it.each(LOCALES)('every view in %s, with no raw key', (locale) => {
    for (const [name, html] of Object.entries(views(locale))) expect(html, name).not.toMatch(RAW)
  })
  it('a change shows old and new side by side and every way, the factory\'s own chosen', () => {
    const html = views('en').changed!
    expect(html).toContain('The factory changed 1 thing')
    expect(html.match(/type="radio"/g)).toHaveLength(3)
    expect(html).toContain('Each piece keeps its price. The next invoice has the Club jacket · Black · L, the Team hoodie · Black · L come later.')
    expect(html).not.toContain('nothing on your invoice')
  })
  const page = (value: ReturnType<typeof pack>) => draw(createElement(PackageView, { words: wordsFor('en'), prefix: '/p/SEED', pack: value, chosen: {}, busy: null, onChoose: none, onCopy: none, onReceived: none, onLabel: none }), 'en')
  it('a piece that does not go says so, never "the factory can send" it', () => {
    const line = pack().lines.find((entry) => entry.answer !== null && entry.answer !== 'KEEP')!
    const html = page(pack({ lines: [{ ...line, quantity: 4, answer: 'LEFT_OUT', goes: 0, waits: 0, instead: null, waitUntil: null }] }))
    expect(html).toContain('Does not go now')
    expect(html).toMatch(/4 pieces stay open on your order \d+/)
    expect(html).not.toContain('The factory can send')
    // Some of them go: then it can.
    expect(page(pack({ lines: [{ ...line, quantity: 4, answer: 'LEFT_OUT', goes: 1, waits: 0, instead: null, waitUntil: null }] }))).toContain('The factory can send')
  })
  it('a package that was refused, or arrived, says nothing of what is ready', () => {
    const steady = agreed().lines.filter((line) => line.answer === null || line.answer === 'KEEP').map((line) => ({ ...line, ready: line.quantity, readyOn: null }))
    expect(steady.length).toBeGreaterThan(0)
    expect(page(agreed({ lines: steady }))).toContain('· ready')
    for (const stage of ['REFUSED', 'TAKEN_BACK', 'ARRIVED'] as const) expect(page(agreed({ stage, lines: steady })), stage).not.toContain('· ready')
  })
  it('a picture of a stored file is drawn through this app, never by its bare address', () => {
    const [line] = agreed().lines
    expect(page(agreed({ lines: [{ ...line!, piece: { ...line!.piece, picture: { url: '/local-files?token=seed', expiresAt: '2027-01-01T00:00:00.000Z' } } }] }))).toContain('src="/api/local-files?token=seed"')
  })
  it('where it goes: a search from two places on, the one of now is marked, and why the own customers are missing', () => {
    const places: Parameters<typeof PlaceList>[0]['places'] = [{ id: 'a', to: SHOP, from: 'LAST', order: null }, { id: 'b', to: { ...SHOP, name: 'Seed Racing workshop' }, from: 'OWN', order: null }]
    const list = (more: Partial<Parameters<typeof PlaceList>[0]> = {}) => draw(createElement(PlaceList, { words: wordsFor('en'), places, now: SHOP, bookHref: null, onPick: none, onNew: none, ...more }), 'en')
    expect(list()).toContain('Find an address')
    expect(list().match(/aria-current="true"/g)).toHaveLength(1)
    expect(list({ now: null })).not.toContain('aria-current')
    expect(list({ places: places.slice(0, 1) })).not.toContain('Find an address')
    expect(list()).not.toContain('agreement on personal data')
    expect(list({ bookHref: '/p/SEED/customers' })).toMatch(/agreement on personal data.*href="\/p\/SEED\/customers"/s)
    expect(samePlace(SHOP, { ...SHOP, phone: '1' })).toBe(true)
  })
  it('the day of a piece keeps its capital letters in the form', () => {
    const picked = pickedOf(pickRow(EMPTY, hoodieSoon, 1), PIECES)
    const html = draw(createElement(PackageForm, { words: wordsFor('en'), picked, draft: EMPTY, to: SHOP, seesAddress: true, couriers: [], transport: null, label: null, held: null, busy: false, sendWords: 'Send', problem: null, onDraft: none, onTakeOut: none, onPlace: none, onLabel: none, onSend: none }), 'en')
    expect(html).toMatch(/ready on [A-Z][a-z]{2} \d+ [A-Z][a-z]{2}/)
  })
  it('a package that is changed shows its word and its day, also when they come a moment after the form is drawn', () => {
    const picked = pickedOf(pickRow(EMPTY, hoodieSoon, 1), PIECES)
    const form = (draft: typeof EMPTY) => draw(createElement(PackageForm, { words: wordsFor('en'), picked, draft, to: SHOP, seesAddress: true, couriers: [], transport: null, label: null, held: null, busy: false, sendWords: 'Send', problem: null, onDraft: none, onTakeOut: none, onPlace: none, onLabel: none, onSend: none }), 'en')
    expect(form({ ...EMPTY, word: 'Ring twice' })).toContain('Ring twice</textarea>')
    expect(form(EMPTY)).not.toContain('<textarea')
    // The page fills the form in an effect: the form follows what it is given, not what it was drawn with first.
    expect(readFileSync(new URL('./view/PackageForm.tsx', import.meta.url), 'utf8')).toContain('if (says && !more) setMore(true)')
  })
  it('on Home the page reads the packages: rows that read by themselves began anew when the card stood elsewhere', () => {
    const source = readFileSync(new URL('./HomePackages.tsx', import.meta.url), 'utf8')
    expect(source).toContain('export function useHomePackages()')
    expect(source.slice(source.indexOf('function Rows('))).not.toMatch(/useRead|useEffect|useState/)
  })
  it('a box that is wanted only in part has no tick and says why; a piece in a package links to it', () => {
    const html = views('en').ready!
    expect(html).toContain('It holds pieces of other orders too')
    expect(html).toContain('href="/p/SEED/packages/pack-3"')
  })
  it('a no says its reason; a person who sees no price reads "as agreed"; a hidden address is said', () => {
    expect(views('en').no).toContain('The street has no number.')
    expect(noWhy({ refusal: { code: 'ADDRESS_NOT_CLEAR', words: null } }, 'en')).toBe('The address is not clear. Please write it again.')
    expect(noWhy({ refusal: null }, 'en')).toBeNull()
    const words = wordsFor('en')
    const html = draw(createElement(PackageView, { words, prefix: '/p/SEED', pack: agreed({ to: { hidden: true }, transport: { payer: 'CUSTOMER', decided: true, currency: 'EUR' } }), chosen: {}, busy: null, onChoose: none, onCopy: none, onReceived: none, onLabel: none }), 'en')
    expect(html).toContain('Transport: as agreed')
    expect(html).not.toContain('Harbour Road')
    expect(html).toContain('The address is hidden from you')
  })
  it('what happened tells the box too: packed, left, arrived, the newest first; the day and the time are short', () => {
    const box = { shipmentId: 'sh-1', stage: 'ARRIVED' as const, place: 'FACTORY' as const, carrierName: null, tracking: [], expectedOn: null, packedAt: '2026-12-23T08:00:00.000Z', leftAt: '2026-12-23T10:00:00.000Z', arrivedAt: '2026-12-24T13:12:00.000Z', pieces: 7, boxes: null }
    const html = page(agreed({ stage: 'ARRIVED', shipments: [box] }))
    const list = html.slice(html.indexOf('What happened'))
    const places = ['It arrived', 'It left', 'It is packed', 'You said yes', 'You sent it'].map((words) => list.indexOf(words))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(html).toContain('24\u00a0Dec, 14:12')
    expect(html).not.toContain('24/12/2026')
    // Two shipments: each says how many pieces it is about.
    expect(page(agreed({ stage: 'ON_THE_WAY', shipments: [box, { ...box, shipmentId: 'sh-2', stage: 'PACKING', leftAt: null, arrivedAt: null, pieces: 3 }] }))).toContain('3 pieces')
    expect(wordsFor('en').at('2025-12-31T09:00:00.000Z')).toBe('31\u00a0Dec\u00a02025, 10:00')
    expect(wordsFor('it').at('2026-12-24T13:12:00.000Z')).toBe('24\u00a0dic, 14:12')
  })
  it('nobody chose who pays the transport: the page says that the factory tells it, never that it pays', () => {
    const html = page(agreed({ state: 'ASKED', stage: 'ASKED', transport: { payer: 'FACTORY', decided: false, price: 0, currency: 'EUR' } }))
    expect(html).toContain('The factory tells you who pays the transport.')
    expect(html).not.toContain('The factory pays the transport')
    expect(page(agreed({ transport: { payer: 'FACTORY', decided: true, price: 0, currency: 'EUR' } }))).toContain('The factory pays the transport')
  })

  it('a row unused by a view keeps its key whole', () => {
    expect(rowKey(row('x', piece('A', 'M', 14), 'IN_PACKAGE', 1, { inPackage: { id: 'p9', seq: 9 } }))).toBe('x|M|IN_PACKAGE|p9')
  })
})
