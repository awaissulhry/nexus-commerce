import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { fullSchema, officePackageSchema, type OfficePackage } from './api'
import { benched, FULL, lacking, missingLine, pack, piece, PIECES, sent, stopped, toPack } from './fixtures'
import { addPiece, allPacked, askedByOrder, benchLines, countOf, goingOf, inOrder, isLate, kindOf, linesOf, mainOf, missingLines, NEW_DRAFT, newPackageOf, NS, offer, payerOf, pickFirst, pickSome, piecesToSend, picturesOf, refusalOf, rowKeyOf, rowsFound, tickBox, undoable, waysOf } from './model'
import { PackageCard, type CardActions } from './view/PackageCard'
import { PackagesOff } from './view/PackagesOff'
import { PackagesSettingsView } from './view/PackagesSettingsView'
import { officeWordsOf } from './words'

/** The office's cards of packages without a browser: the rules, and each card drawn in both languages. Every name is made up. */

const LOCALES = ['en', 'it'] as const
const wordsFor = (locale: 'en' | 'it') => officeWordsOf(createTranslator(locale, messagesFor(locale, [NS])[NS]!), locale, () => new Date('2026-12-22T10:00:00.000Z'))
const draw = (element: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS, 'ds-words', 'warehouse-dispatch']) }, element))
const none = () => undefined
const ACTIONS: CardActions = { onYes: none, onSend: none, onChange: none, onNo: none, onPayer: none, onOther: none, onFirst: none, onOffer: none, onDoSo: none, onKeep: none, onStop: none, onTakeBack: none, onAgain: none }
const card = (value: OfficePackage, more: { mayAnswer?: boolean; mayPack?: boolean; late?: boolean; onHold?: boolean } = {}, locale: 'en' | 'it' = 'en') =>
  draw(createElement(PackageCard, { words: wordsFor(locale), prefix: '/w/SEED', pack: value, choices: {}, busy: false, mayAnswer: more.mayAnswer ?? true, mayPack: more.mayPack ?? true, late: more.late ?? false, onHold: more.onHold ?? false, actions: ACTIONS }), locale)

describe('the ways for a piece that is not ready', () => {
  const line = missingLine()
  it('the app\'s best first; every other goes to the customer too, unless the office takes one off', () => {
    expect(waysOf(line).map((entry) => [entry.first, entry.offered])).toEqual([[true, false], [false, true], [false, true]])
    const off = offer({}, line.id, 1, false)
    expect(waysOf(line, off[line.id]).map((entry) => entry.offered)).toEqual([false, false, true])
    expect(linesOf(lacking(), off)).toEqual([{ lineId: 'white', answer: 'REPLACED', keeps: 0, instead: { salesOrderLineId: 'Jacket-0114', size: 'L', quantity: 1 }, waitUntil: null, offers: [{ answer: 'LEFT_OUT', instead: null, waitUntil: null }] }])
    expect(offer(off, line.id, 1, true)[line.id]!.off).toEqual([])
  })
  it('an untouched card sends no answer of its own: the server takes what it shows', () => {
    expect(linesOf(lacking(), {})).toEqual([])
    expect(mainOf(lacking(), {})).toBe('SEND_CHANGE')
    expect(mainOf(pack(), {})).toBe('YES')
    expect(mainOf(toPack(), {})).toBeNull()
  })
  it('"wait" as the first way, when they said "wait": yes with it, and nothing is asked', () => {
    const waits = lacking({ lines: [missingLine({ proposals: [{ ...line.proposals[1]!, needsCustomer: false }, line.proposals[0]!] })] })
    expect(mainOf(waits, {})).toBe('YES_WITH')
    expect(waysOf(waits.lines[0]!).every((entry) => !entry.offered)).toBe(true)
    // Another piece instead always needs their yes.
    expect(mainOf(waits, pickFirst({}, 'white', 1))).toBe('SEND_CHANGE')
  })
  it('no way at all: pick a piece first; the same piece of another order is no question', () => {
    const bare = lacking({ lines: [missingLine({ proposals: [] })] })
    expect(mainOf(bare, {})).toBe('PICK')
    const [black, same] = FULL.others[0]!.pieces
    const withSame = addPiece({}, bare.lines[0]!, same!)
    expect(mainOf(bare, withSame)).toBe('YES_WITH')
    expect(linesOf(bare, withSame)[0]).toMatchObject({ answer: 'SAME_PIECE', offers: [] })
    // A piece the app proposed already is only picked, not added twice.
    expect(addPiece({}, line, black!)[line.id]).toEqual({ first: 0, off: [], added: [] })
  })
  it('only an ask that waits has missing pieces', () => {
    expect(missingLines(sent())).toEqual([])
    expect(missingLines(lacking()).map((entry) => entry.id)).toEqual(['white'])
  })
})

describe('the cards', () => {
  it('stand in the order of what waits for us', () => {
    const all = [toPack(), sent(), pack(), benched(), stopped()]
    expect(all.map(kindOf)).toEqual(['PACK', 'WAITS', 'ASKED', 'BENCH', 'STOP'])
    expect(inOrder(all).map(kindOf)).toEqual(['STOP', 'BENCH', 'ASKED', 'WAITS', 'PACK'])
  })
  it('are late after a working day; a weekend does not count', () => {
    expect(isLate('2026-12-21T08:00:00.000Z', new Date('2026-12-22T10:00:00.000Z'))).toBe(true)
    expect(isLate('2026-12-22T08:00:00.000Z', new Date('2026-12-22T10:00:00.000Z'))).toBe(false)
    expect(isLate('2026-12-18T16:00:00.000Z', new Date('2026-12-21T09:00:00.000Z'))).toBe(false)
  })
  it('take back only our own last act', () => {
    expect(undoable(pack())).toBeNull()
    expect(undoable(pack({ steps: [...pack().steps, { id: 'step-2', kind: 'YES', side: 'OFFICE', at: '2026-12-22T09:00:00.000Z', by: 'Walter' }] }))).toBe('step-2')
  })
  it('say which orders have pieces in an ask, and show each product once', () => {
    expect(askedByOrder([lacking(), toPack()])).toEqual({ 'order-0112': 1, 'order-0114': 2 })
    expect(picturesOf(lacking()).shown.map((entry) => [entry.count, entry.ready])).toEqual([[1, true], [2, true], [1, false]])
  })
  it('to pack: what goes, never what stays on its order; the piece that goes instead, and one it waits for, count', () => {
    const [suit, hoodie] = toPack().lines
    const other = piece('Vest', 'M', '0115')
    const left = toPack({ orders: [...toPack().orders, { id: other.order.id, number: other.order.number }], lines: [{ ...suit!, answered: { answer: 'REPLACED', keeps: 0, instead: { piece: other, quantity: 1 }, waitUntil: null, offers: [] } }, { ...hoodie!, answered: { answer: 'LEFT_OUT', keeps: 0, instead: null, waitUntil: null, offers: [] } }] })
    expect(card(left)).toContain('1 piece from 1 order')
    expect(card(left)).not.toContain('SEED-SO-0114')
    expect(goingOf(left).shares.map((share) => [share.piece.name, share.quantity])).toEqual([['Vest', 1]])
    expect(goingOf(left).orders.map((order) => order.id)).toEqual(['order-0115'])
    expect(goingOf(toPack({ lines: [{ ...hoodie!, answered: { answer: 'WAIT_UNTIL', keeps: 1, instead: null, waitUntil: '2026-12-29', offers: [] } }] })).count).toBe(2)
    // Until it is agreed it is what they ask for.
    expect(goingOf(sent()).count).toBe(4)
  })
  it('"Do it so" sends what the packing table proposes', () => {
    expect(benchLines(benched())).toEqual([{ lineId: 'hoodie', answer: 'LEFT_OUT', keeps: 1, instead: null, waitUntil: null }])
  })
  it('know a refusal by its code', () => {
    expect(refusalOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NOT_ENOUGH', message: 'x' }]))).toBe('NOT_ENOUGH')
    expect(refusalOf(new Error('x'))).toBeNull()
  })
  it('are what the API answers', () => {
    for (const value of [pack(), lacking(), sent(), toPack(), benched(), stopped()]) expect(officePackageSchema.safeParse(value).success, value.id).toBe(true)
    expect(fullSchema.safeParse(FULL).success).toBe(true)
  })
})

describe('"New package…"', () => {
  it('needs pieces and an address; a customer that collects needs none', () => {
    const place = { companyId: 'company-1', partyId: 'party-1' }
    const draft = { ...NEW_DRAFT, picks: { [rowKeyOf(PIECES.rows[0]!.piece)]: 5 }, boxes: ['box-1'] }
    expect(countOf(draft, PIECES)).toBe(35)
    expect(newPackageOf(place, draft, PIECES)).toBeNull()
    expect(newPackageOf(place, NEW_DRAFT, PIECES)).toBeNull()
    // The page gives the customer it picked, with their name: only what the server takes is sent (it refuses a word it does not know).
    const picked = { ...place, name: 'Seed Customer' }
    expect(Object.keys(newPackageOf(picked, { ...draft, courier: { kind: 'COLLECTS', name: null } }, PIECES)!).sort()).toEqual(['boxPieces', 'boxes', 'companyId', 'courier', 'lines', 'partyId', 'to', 'wantedOn', 'whenNotReady', 'word'])
    const collects = newPackageOf(place, { ...draft, courier: { kind: 'COLLECTS', name: null } }, PIECES)
    // Never more than there are.
    expect(collects).toMatchObject({ lines: [{ quantity: 2, size: 'L' }], boxes: ['box-1'], whenNotReady: 'ASK' })
    expect(rowsFound(PIECES, 'white')).toHaveLength(1)
  })
})

describe('drawn', () => {
  const RAW = /\b(card|facts|warn|missing|way|foot|bench|act|held|settings|kinds)\.[a-zA-Z_]+/
  it('a price on no shipment is said with its sum, only to who sees prices', () => {
    const lost = toPack({ transport: { payer: 'CUSTOMER', decided: true, price: 2400, currency: 'EUR' }, unbilled: 2400 })
    expect(card(lost)).toMatch(/The transport price of €\s?24 is on no shipment now: bill it by hand/)
    expect(card(toPack({ ...lost, unbilled: 0 }))).not.toContain('on no shipment')
    expect(card(toPack())).not.toContain('on no shipment')
  })
  it('says it is packed only while somebody has it open or a piece lies in the box; a label alone packs nothing', () => {
    const [box] = toPack().shipments
    const at = (more: object) => card(toPack({ stage: 'PACKING', shipments: [{ ...box!, status: 'DRAFT', stage: 'PACKING', packer: null, boxed: 0, ...more }] }))
    expect(at({})).toContain('Nothing is packed yet.')
    expect(at({})).not.toContain('it is packed now')
    expect(at({ boxed: 1 })).toContain('it is packed now')
    expect(at({ packer: { name: null, hidden: true, mine: false } })).toContain('it is packed now')
    expect(at({ packer: { name: 'Pia Seed', hidden: false, mine: false } })).toContain('Pia Seed packs it')
    const two = card(toPack({ stage: 'PACKING', shipments: [{ ...box!, status: 'PACKED', stage: 'PACKING', packer: null, boxed: 2 }, { ...box!, shipmentId: 'other', status: 'DRAFT', stage: 'WAITS', packer: null, boxed: 0 }] }))
    expect(two).toContain('1 of 2 boxes is packed.')
  })
  it('a picture of a stored file is drawn through this app, never by its bare address', () => {
    const [suit] = pack().lines
    const html = card(pack({ lines: [{ ...suit!, piece: { ...suit!.piece, picture: { url: '/local-files?token=seed', expiresAt: '2027-01-01T00:00:00.000Z' } } }] }))
    expect(html).toContain('src="/api/local-files?token=seed"')
  })
  it.each(LOCALES)('every card in %s, with no raw key', (locale) => {
    for (const value of [pack(), lacking(), sent(), toPack(), benched(), stopped(), pack({ state: 'REFUSED', stage: 'REFUSED', main: null })]) expect(card(value, {}, locale), `${value.id} ${value.state}`).not.toMatch(RAW)
  })
  it('all is ready: one press; something is missing: three ways, one picked, and the button says what it does', () => {
    expect(card(pack())).toContain('Yes holds these 3 pieces for them.')
    const html = card(lacking())
    expect(html).toContain('Send this change')
    expect(html.match(/type="radio"/g)).toHaveLength(3)
    expect(html).toContain('It is at Stitching.')
    expect(html).toContain('A payment for order SEED-SO-0112 is still open')
    expect(html).toContain('Seed Racing must say yes to this.')
    expect(html).not.toContain('nothing on the invoice')
  })
  it('nobody said who pays the transport: Yes waits for one tap; the next time the last choice stands there and Yes is one press', () => {
    const unsaid = pack({ transport: { payer: 'FACTORY', decided: false, price: 0, currency: 'EUR' }, payerAsk: { last: null } })
    const first = card(unsaid)
    expect(first).toContain('nobody said yet who pays')
    expect(first).not.toContain('we pay')
    expect(first).toContain('Say first who pays the transport.')
    expect(first).toContain('We pay it')
    expect(first).toContain('Seed Racing pays it')
    expect(first.match(/checked=""/g)).toBeNull()
    const next = card(pack({ transport: { payer: 'FACTORY', decided: false, price: 0, currency: 'EUR' }, payerAsk: { last: 'CUSTOMER' } }))
    expect(next.match(/checked=""/g)).toHaveLength(1)
    expect(next).not.toContain('Say first who pays the transport.')
    expect([payerOf(unsaid, undefined), payerOf(unsaid, 'FACTORY'), payerOf(pack({ payerAsk: { last: 'CUSTOMER' } }), 'FACTORY'), payerOf(pack(), 'FACTORY')]).toEqual([null, 'FACTORY', 'FACTORY', null])
    // A rule or the customer's terms say it already: nothing is asked.
    expect(card(pack())).not.toContain('We pay it')
    expect(card(unsaid, { mayAnswer: false })).not.toContain('We pay it')
  })
  it('who may not answer reads whom to ask, and has no button', () => {
    const html = card(lacking(), { mayAnswer: false, mayPack: false })
    expect(html).toContain('Ask Sales, the production manager or the warehouse')
    expect(html).not.toContain('Send this change')
    expect(card(toPack(), { mayPack: false })).toContain('Ask the warehouse to pack it.')
    // On hold: said on the card, never "to pack".
    for (const [locale, held, free] of [['en', 'on hold', 'to pack'], ['it', 'fermo', 'da preparare']] as const) {
      expect([card(toPack(), { onHold: true }, locale).includes(held), card(toPack(), { onHold: true }, locale).includes(`${free}</`)]).toEqual([true, false])
      expect([card(toPack(), {}, locale).includes(held), card(toPack(), {}, locale).includes(`${free}</`)]).toEqual([false, true])
    }
  })
  it('the bench, the stop and the packing each have their buttons', () => {
    expect(card(benched())).toContain('Do it so')
    expect(card(benched())).toContain('No, wait')
    expect(card(stopped())).toContain('Too late')
    expect(card(toPack())).toContain('href="/w/SEED/warehouse/shipments/sh-1"')
    expect(card(sent())).toContain('Take it back')
  })
  it('a person who sees no price reads "as agreed"', () => {
    expect(card(pack({ transport: { payer: 'CUSTOMER', decided: true, currency: 'EUR' } }))).toContain('they pay, as agreed')
  })
  it('while no customer can ask, the page says so; the switch is there for who may press it', () => {
    const line = (locale: 'en' | 'it', may: boolean) => draw(createElement(PackagesOff, { words: wordsFor(locale), busy: false, onSwitch: may ? none : null }), locale)
    expect(line('en', true)).toContain('Your customers can not ask for a package yet.')
    expect(line('en', true)).toMatch(/<button[^>]*>.*Switch on/)
    expect(line('en', false)).toContain('Who keeps “Carriers &amp; shipping” can switch it on.')
    expect(line('en', false)).not.toContain('<button')
    expect(line('it', true)).toContain('Attiva')
  })

  it('single pieces of a box in our warehouse: asked for a customer who called, and sent from the card', () => {
    const place = { companyId: 'c', partyId: 'p' }
    const BLACK = PIECES.boxes[0]!.shares[0]!.piece
    const start = { ...NEW_DRAFT, courier: { kind: 'COLLECTS' as const, name: null } }
    const some = pickSome(start, 'box-1', BLACK, 2)
    expect(newPackageOf(place, some, PIECES)).toMatchObject({ lines: [], boxes: [], boxPieces: [{ shipmentId: 'box-1', salesOrderLineId: BLACK.salesOrderLineId, size: BLACK.sizeKey, quantity: 2 }] })
    // The whole box, or single pieces of it: never both.
    const whole = tickBox(some, 'box-1')
    expect([whole.boxes, whole.some, countOf(whole, PIECES)]).toEqual([['box-1'], {}, 30])
    expect(pickSome(whole, 'box-1', BLACK, 1)).toMatchObject({ boxes: [] })
    const box = { shipmentId: 'box-1', number: 'SEED-SH-0009', status: 'SHIPPED', stage: 'WAITS' as const, pieces: 2, packer: null, some: true, partId: null }
    const waits = toPack({ shipments: [box] })
    expect([piecesToSend(waits)?.shipmentId, kindOf(waits), allPacked(waits)]).toEqual(['box-1', 'PACK', false])
    // Its other box left first: the pieces of the warehouse still wait on the card.
    expect(kindOf(toPack({ stage: 'ON_THE_WAY', shipments: [box] }))).toBe('PACK')
    const left = toPack({ stage: 'ON_THE_WAY', shipments: [{ ...box, stage: 'ON_THE_WAY', partId: 'part-1' }] })
    expect([piecesToSend(left), kindOf(left), allPacked(left)]).toEqual([null, 'OVER', true])
    const card = (onPieces: boolean) => draw(createElement(PackageCard, { words: wordsFor('en'), prefix: '/w/SEED', pack: waits, choices: {}, busy: false, mayAnswer: true, mayPack: true, late: false, actions: ACTIONS, ...(onPieces ? { onPieces: none } : {}) }))
    expect(card(true)).toContain('Send pieces…')
    expect(card(true)).toContain('2 pieces lie in our warehouse, in the box SEED-SH-0009.')
    expect(card(true)).not.toContain('>Pack…')
  })

  it('the switch is off until somebody turns it on, and products without a kind are said beside it', () => {
    const view = (portalOn: boolean, withoutKind: number | null) =>
      draw(createElement(PackagesSettingsView, { words: wordsFor('en'), rules: { company: { version: null, portalOn, couriers: null }, withoutKind }, failed: false, couriers: '', mayManage: true, busy: false, actions: { onSwitch: none, onCouriers: none, onSaveCouriers: none, onKinds: none, onRetry: none } }))
    expect(view(false, 2)).toContain('Off: no customer sees it.')
    expect(view(false, 2)).toContain('2 products have no kind')
    expect(view(true, 0)).not.toContain('no kind')
    expect(view(true, null)).toContain('aria-checked="true"')
  })
})
