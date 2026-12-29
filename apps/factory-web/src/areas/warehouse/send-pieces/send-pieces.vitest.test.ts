import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PART_REFUSALS } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { PAPERS_NS } from '../papers-needed/model'
import type { Pieces } from './api'
import { bodyOf, chosen, crossesBorder, customsActOf, CUSTOMS_WHY, draftOf, everything, goodsLine, numbersToChoose, piecesHeld, piecesProblem, PIECES_NS, readAgain, withPackage, withWeight, type PiecesDraft } from './model'
import { SendPiecesView } from './view/SendPiecesView'
import { SentPiecesView } from './view/SentPiecesView'
import en from '../../../../messages/en/send-pieces.json'
import it_ from '../../../../messages/it/send-pieces.json'

/** One piece out of our warehouse: what the window holds, why it waits, what it sends, how what left is said. Made-up data. */

const shop = { name: 'Seed Racing', line1: 'Seed Street 1', line2: null, postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }
const facts = (more: Partial<Pieces> = {}): Pieces => ({
  shipment: { id: 'sh-1', number: 'SH-1', version: 7, garments: 3 },
  warehouse: { siteId: 'wh', name: 'Seedport warehouse', city: 'Milano', country: 'IT' },
  left: 3,
  held: null,
  may: true,
  goods: [
    { shipmentLineId: 'a', orderId: 'o', order: 'SO-1', styleId: 's', name: 'Rider suit', colour: 'black', size: '50', left: 2, serials: [] },
    { shipmentLineId: 'b', orderId: 'o', order: 'SO-1', styleId: 's', name: 'Rider suit', colour: 'red', size: '52', left: 1, serials: [] },
  ],
  note: true,
  paymentDue: false,
  addresses: [shop],
  boxGrams: 6000,
  labelFiles: [],
  customs: { from: 'IT', by: 'AGENT' },
  parts: [],
  ...more,
})
const ready = (more: Partial<PiecesDraft> = {}, of = facts()): PiecesDraft => ({ ...draftOf(of, 'en'), pieces: { a: 1 }, carrier: 'Seed Courier', weight: '1.5', weighed: true, ...more })
const draw = (view: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [PIECES_NS, PAPERS_NS, 'ds-words', 'window-shell', 'record-picture', 'record-sections']) }, view))

describe('the window', () => {
  it('starts with nothing chosen, the order’s address, and a weight that follows the pieces until one is typed', () => {
    const start = draftOf(facts(), 'en')
    expect([chosen(start), start.to, start.weight]).toEqual([0, 0, ''])
    expect(withWeight(facts(), { ...start, pieces: { a: 1 } }, 'en').weight).toBe('2.0')
    expect(withWeight(facts(), { ...start, pieces: { a: 1 } }, 'it').weight).toBe('2,0')
    expect(withWeight(facts(), { ...start, pieces: { a: 1 }, weight: '1.4', weighed: true }, 'en').weight).toBe('1.4')
    // One piece there: it is the one.
    expect(draftOf(facts({ left: 1, goods: [facts().goods[1]!] }), 'en').pieces).toEqual({ b: 1 })
    expect(everything(facts())).toEqual({ a: 2, b: 1 })
  })

  it('waits for each thing in its own words, then sends exactly what was chosen', () => {
    expect(piecesHeld(facts(), ready({ pieces: {} }))).toBe('held.pieces')
    expect(piecesHeld(facts(), ready({ to: 'typed' }))).toBe('held.address')
    expect(piecesHeld(facts(), ready({ carrier: ' ' }))).toBe('held.carrier')
    expect(piecesHeld(facts(), ready({ by: 'SENDER', carrier: '' }))).toBeNull()
    expect(piecesHeld(facts(), ready({ weight: 'x' }))).toBe('held.weight')
    // They fetch it: the name of who takes it goes with the press.
    expect(piecesHeld(facts(), ready({ by: 'RECIPIENT' }))).toBe('why.WHO_TAKES')
    expect(piecesHeld(facts(), ready({ by: 'RECIPIENT', taker: { name: 'Seed Driver', plate: '??' } }))).toBe('held.plate')
    expect(bodyOf(facts(), ready({ by: 'RECIPIENT', taker: { name: ' Seed Driver ', plate: '' } }), null)).toMatchObject({ transportBy: 'RECIPIENT', collectedBy: { name: 'Seed Driver' } })
    expect('collectedBy' in bodyOf(facts(), ready(), null)).toBe(false)
    expect(piecesHeld(facts({ paymentDue: true }), ready())).toBe('held.unpaid')
    expect(piecesHeld(facts({ held: { code: 'IN_PACKAGE' } }), ready())).toBe('why.IN_PACKAGE')
    expect(piecesHeld(facts(), ready())).toBeNull()
    // "Send on": all that is there, and none that a package asks for.
    expect(draftOf(facts(), 'en', null, true).pieces).toEqual(everything(facts()))
    // The note says the boxes it lies in; fewer pieces go in one, unless somebody counted.
    const three = facts({ boxes: 3 })
    const all = draftOf(three, 'en', null, true)
    const one = { [three.goods[0]!.shipmentLineId]: 1 }
    expect([all.packages, draftOf(three, 'en').packages, draftOf({ ...three, left: 2 }, 'en', null, true).packages]).toEqual([3, 1, 1])
    expect([withWeight(three, { ...all, pieces: one }, 'en').packages, withWeight(three, { ...all, packages: 2, counted: true, pieces: one }, 'en').packages]).toEqual([1, 2])
    expect(bodyOf(facts(), ready({ number: ' SEED-1 ' }), 'file-1')).toMatchObject({ version: 7, pieces: [{ shipmentLineId: 'a', quantity: 1 }], to: { name: 'Seed Racing' }, carrierName: 'Seed Courier', trackingNumber: 'SEED-1', grossWeightKg: '1.5', labelFileId: 'file-1' })
    expect(bodyOf(facts({ paymentDue: true }), ready({ unpaid: true }), null).overrides).toEqual(['PAYMENT_DUE_AT_SHIP'])
  })

  it('for a package: exactly its pieces, its address and its courier; without one, only what no package asks for', () => {
    const wants = { id: 'pack-7', seq: 7, pieces: [{ shipmentLineId: 'a', quantity: 1 }], to: { ...shop, name: 'Made-up Rider', city: 'Demotown', country: '' }, transportBy: 'CARRIER' as const, carrierName: 'Seed Express', ownLabel: null }
    const of = facts({ packages: [wants], goods: [{ ...facts().goods[0]!, free: 1 }, { ...facts().goods[1]!, free: 1 }] })
    const draft = { ...draftOf(of, 'en', 'pack-7'), weight: '1', weighed: true }
    expect(draft).toMatchObject({ forPackage: 'pack-7', pieces: { a: 1 }, to: 'typed', typed: { name: 'Made-up Rider', country: 'IT' }, by: 'CARRIER', carrier: 'Seed Express' })
    expect(piecesHeld(of, draft)).toBeNull()
    expect(bodyOf(of, draft, null)).toMatchObject({ packageId: 'pack-7', pieces: [{ shipmentLineId: 'a', quantity: 1 }], to: { name: 'Made-up Rider', city: 'Demotown' }, carrierName: 'Seed Express' })
    // They fetch it and said no address: the window asks for one as ever.
    const fetched = { ...wants, to: { ...shop, name: '', line1: '', city: '', country: '' }, transportBy: 'RECIPIENT' as const, carrierName: null }
    expect(draftOf(facts({ packages: [fetched] }), 'en', 'pack-7')).toMatchObject({ forPackage: 'pack-7', to: 0, by: 'RECIPIENT' })
    // It went away meanwhile.
    expect(piecesHeld(facts(), draft)).toBe('why.PACKAGE_MOVED')
    const none = withPackage(of, draft, null, 'en')
    expect([none.forPackage, none.pieces, none.to, 'packageId' in bodyOf(of, ready({}, of), null)]).toEqual([null, {}, 0, false])
    expect(everything(of)).toEqual({ a: 1, b: 1 })
    expect(piecesProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/PIECES_ASKED', message: 'x' }]))).toEqual({ key: 'why.PIECES_ASKED', detail: null, reload: true })
  })

  it('garments with a number: which one, only when there is a choice', () => {
    const numbered = facts({ goods: [{ ...facts().goods[0]!, serials: ['S-1', 'S-2'] }] })
    expect(numbersToChoose(numbered, { pieces: { a: 2 } })).toEqual([])
    expect(piecesHeld(numbered, ready({}, numbered))).toBe('held.numbers')
    expect(bodyOf(numbered, ready({ serials: ['S-2'] }, numbered), null).pieces).toEqual([{ shipmentLineId: 'a', quantity: 1, serials: ['S-2'] }])
  })

  it('a customs border is one from the country of the warehouse', () => {
    const typed = { name: 'Made-up Rider', line1: 'Demo Lane 2', postalCode: '8001', city: 'Zurich', country: 'CH' }
    expect(crossesBorder(facts(), ready())).toBe(false)
    expect(crossesBorder(facts(), ready({ to: 'typed', typed }))).toBe(true)
    expect(crossesBorder(facts({ customs: { from: 'CH', by: 'AGENT' } }), ready({ to: 'typed', typed }))).toBe(false)
  })
})

describe('somebody was faster, and the window reads again under what one chose', () => {
  const rome = { ...shop, name: 'Seed Roma', line1: 'Seed Road 9', postalCode: '00100', city: 'Roma', province: 'RM' }
  const two = facts({ addresses: [shop, rome] })

  it('the address is the one that was chosen, wherever it stands in the list now', () => {
    const then = ready({ to: 1 }, two)
    const now = facts({ addresses: [{ ...shop, name: 'Seed new' }, shop, rome] })
    expect(readAgain(two, then, now, 'en').to).toBe(2)
    expect(bodyOf(now, readAgain(two, then, now, 'en'), null).to).toEqual(rome)
  })

  it('an address that is gone or written another way: none is chosen, the button waits; the goods never go to the first of the list', () => {
    const then = ready({ to: 1 }, two)
    for (const now of [facts({ addresses: [shop] }), facts({ addresses: [shop, { ...rome, line1: 'Seed Road, 9' }] })]) {
      const draft = readAgain(two, then, now, 'en')
      expect([draft.pieces, draft.to, piecesHeld(now, draft)]).toEqual([{ a: 1 }, -1, 'held.address'])
    }
    const typed = { name: 'Rossi', line1: 'Seed Lane 3', postalCode: '10100', city: 'Torino', country: 'IT' }
    expect(readAgain(two, ready({ to: 'typed', typed }, two), facts({ addresses: [rome] }), 'en')).toMatchObject({ to: 'typed', typed })
  })

  it('never more than is there; then the weight is of these pieces, also when one typed it for the others', () => {
    const now = facts({ left: 1, goods: [{ ...facts().goods[0]!, left: 1 }] })
    const all = { ...draftOf(facts(), 'en'), pieces: { a: 2, b: 1 } }
    expect(readAgain(facts(), withWeight(facts(), all, 'en'), now, 'en')).toMatchObject({ pieces: { a: 1 }, weight: '2.0', packages: 1 })
    expect(readAgain(facts(), { ...all, weight: '6.4', weighed: true, packages: 3, counted: true }, now, 'en')).toMatchObject({ weight: '2.0', weighed: false, packages: 1, counted: false })
    expect(readAgain(facts(), ready({ weight: '1.4', weighed: true, packages: 2, counted: true }), facts({ left: 2 }), 'en')).toMatchObject({ pieces: { a: 1 }, weight: '1.4', packages: 2 })
  })

  it('a garment chosen by its number that is gone: another one never goes in its place', () => {
    const numbered = (serials: string[]) => facts({ goods: [{ ...facts().goods[0]!, left: serials.length, serials }, facts().goods[1]!] })
    const then = ready({ pieces: { a: 1, b: 1 }, serials: ['S1'] })
    expect(readAgain(numbered(['S1', 'S2']), then, numbered(['S2']), 'en')).toMatchObject({ pieces: { b: 1 }, serials: [] })
    // Both went, so nobody was asked which: one left, and another came back in its place.
    expect(readAgain(numbered(['S1', 'S2']), ready({ pieces: { a: 2, b: 1 } }), numbered(['S2', 'S3']), 'en')).toMatchObject({ pieces: { b: 1 } })
    expect(readAgain(numbered(['S1', 'S2']), ready({ pieces: { a: 2 } }), numbered(['S1', 'S2', 'S3']), 'en')).toMatchObject({ pieces: { a: 2 }, serials: ['S1', 'S2'] })
    expect(readAgain(numbered(['S1', 'S2', 'S3']), then, numbered(['S1', 'S3']), 'en')).toMatchObject({ pieces: { a: 1, b: 1 }, serials: ['S1'] })
  })

  it('the tick for what is open was given for what stood there then', () => {
    const due = facts({ paymentDue: true, leavingAsks: ['PAYMENT_DUE_AT_SHIP'] })
    const more = facts({ paymentDue: true, leavingAsks: ['PAYMENT_DUE_AT_SHIP', 'PRICE_TO_FOLLOW'] })
    expect(readAgain(due, ready({ unpaid: true }), more, 'en').unpaid).toBe(false)
    expect(piecesHeld(more, readAgain(due, ready({ unpaid: true }), more, 'en'))).toBe('held.unpaid')
    expect(readAgain(due, ready({ unpaid: true }), due, 'en').unpaid).toBe(true)
  })

  it('a package that names no address (they fetch it): the one chosen by hand is looked for in the new list too', () => {
    const pack = { id: 'p', to: { ...shop, name: '', line1: '', city: '' }, pieces: [{ shipmentLineId: 'a', quantity: 1 }], carrierName: null } as unknown as NonNullable<Pieces['packages']>[number]
    const waits = facts({ addresses: [shop, rome], packages: [pack] })
    const then = { ...withPackage(waits, draftOf(waits, 'en'), pack, 'en'), to: 1 }
    const grew = facts({ addresses: [{ ...shop, name: 'Seed new' }, shop, rome], packages: [pack] })
    expect(bodyOf(grew, readAgain(waits, then, grew, 'en'), null).to).toEqual(rome)
    const gone = facts({ addresses: [shop], packages: [pack] })
    expect(piecesHeld(gone, readAgain(waits, then, gone, 'en'))).toBe('held.address')
  })

  it('a package that still waits is taken as it is now; one that is gone says so', () => {
    const pack = (more: object = {}) => ({ id: 'p', to: { ...shop, name: 'Seed Asks' }, pieces: [{ shipmentLineId: 'a', quantity: 2 }], carrierName: 'Seed Fast', ...more }) as unknown as NonNullable<Pieces['packages']>[number]
    const waits = facts({ packages: [pack()] })
    const then = withPackage(waits, draftOf(waits, 'en'), pack(), 'en')
    const now = facts({ packages: [pack({ to: { ...rome, name: 'Seed Asks' }, pieces: [{ shipmentLineId: 'a', quantity: 1 }] })] })
    expect(readAgain(waits, then, now, 'en')).toMatchObject({ forPackage: 'p', pieces: { a: 1 }, to: 'typed', typed: { name: 'Seed Asks', city: 'Roma' }, weight: '2.0' })
    expect(piecesHeld(facts({ packages: [] }), readAgain(waits, then, facts({ packages: [] }), 'en'))).toBe('why.PACKAGE_MOVED')
  })
})

describe('pieces that crossed a customs border', () => {
  const gone = (customs: Pieces['parts'][number]['customs']): Pieces['parts'][number] => ({ id: 'p1', seq: 1, pieces: 1, goods: [{ name: 'Rider suit', colour: 'black', size: '50', quantity: 1, serials: [] }], to: { ...shop, city: 'Zurich', country: 'CH' }, transportBy: 'CARRIER', carrierName: 'Seed Courier', trackingNumber: null, note: { id: 'd', number: '7', live: true }, sentAt: '2026-12-22T10:00:00.000Z', takenBackAt: null, back: null, customs })
  const none = { invoice: null, postalForm: null, postal: false, asked: null }
  const mine = { from: 'IT', by: 'AGENT' as const, mine: true, sees: true }

  it('who may makes its customs invoice, who may not asks; then nobody is asked twice', () => {
    expect(customsActOf(facts(), gone(null))).toBeNull()
    expect(customsActOf(facts({ customs: mine }), gone(none))).toBe('MAKE')
    expect(customsActOf(facts(), gone(none))).toBe('ASK')
    expect(customsActOf(facts(), gone({ ...none, asked: { name: 'Seed Person', at: '2026-12-22T10:00:00.000Z' } }))).toBe('ASKED')
    expect(customsActOf(facts({ customs: mine }), gone({ ...none, invoice: { documentId: 'doc' } }))).toBeNull()
    for (const locale of ['en', 'it'] as const) {
      const words = (locale === 'en' ? en : it_).customs
      expect(draw(createElement(SentPiecesView, { facts: facts({ customs: mine, parts: [gone(none)] }) }), locale)).toContain(words.make)
      expect(draw(createElement(SentPiecesView, { facts: facts({ parts: [gone(none)] }) }), locale)).toContain(words.ask)
      for (const code of CUSTOMS_WHY) expect(words.why[code], code).toBeTruthy()
    }
    expect(piecesProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/NO_EORI', message: 'x' }]))).toMatchObject({ key: 'customs.why.NO_EORI', detail: null })
  })
})

describe('its words', () => {
  it('every refusal of the server has our words in both languages', () => {
    for (const code of PART_REFUSALS) for (const words of [en, it_]) expect((words.why as Record<string, string>)[code], code).toBeTruthy()
    expect(piecesProblem(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/TOO_MANY', message: 'x' }]))).toEqual({ key: 'why.TOO_MANY', detail: null, reload: true })
    expect(piecesProblem(new ApiError('internal', 500, 'internal', 'x')).key).toBe('problem.lost')
  })

  it('the window and the list are drawn without a key, in both languages', () => {
    const model = { facts: facts({ paymentDue: true }), draft: ready({ to: 'typed' }), readFailed: false, held: 'held.address', busy: false, problem: null, file: null }
    const html = draw(createElement(SendPiecesView, { model, actions: { onClose: () => undefined } }))
    for (const locale of ['en', 'it'] as const) expect(draw(createElement(SendPiecesView, { model, actions: { onClose: () => undefined } }), locale)).not.toMatch(/>(?:what|to|who|weight|unpaid|held|act|why)\.[a-zA-Z]/)
    if (html) expect(html).not.toContain('undefined')
    const part = { id: 'p', seq: 1, pieces: 1, goods: [{ name: 'Rider suit', colour: 'black', size: '50', quantity: 1, serials: [] }], to: { ...shop, name: 'Made-up Rider' }, transportBy: 'CARRIER' as const, carrierName: 'Seed Courier', trackingNumber: 'SEED-1', note: { id: 'n', number: '15/2026', live: true }, sentAt: '2026-12-22T10:00:00.000Z', takenBackAt: null, back: null }
    const list = draw(createElement(SentPiecesView, { facts: facts({ left: 2, parts: [part, { ...part, id: 'q', takenBackAt: '2026-12-22T11:00:00.000Z', note: { ...part.note, live: false } }] }) }))
    for (const words of ['2 of 3 are still there', 'Rider suit black, 50', 'Made-up Rider, Milano', 'Seed Courier SEED-1', 'note 15/2026', 'taken back', 'Send pieces…']) expect(list).toContain(words)
    // Its label is not on paper yet: red, with its own button.
    const bare = draw(createElement(SentPiecesView, { facts: facts({ left: 2, parts: [{ ...part, labelMissing: true }] }) }))
    expect([bare.includes('No label on the box yet'), bare.includes('Print its label'), list.includes('No label on the box yet')]).toEqual([true, true, false])
    const came = draw(createElement(SentPiecesView, { facts: facts({ left: 2, parts: [{ ...part, arrivedAt: '2026-12-22T12:00:00.000Z', package: { id: 'pack-7', seq: 7 } }] }) }))
    expect([list.split('It arrived').length - 1, came.includes('It arrived'), came.includes('Package 7'), came.includes('arrived 22')]).toEqual([1, false, true, true])
    // Not ours to show: a shipment that goes through no warehouse, or one on its way with nothing sent.
    expect(draw(createElement(SentPiecesView, { facts: facts({ warehouse: null }) }))).toBe('')
    expect(draw(createElement(SentPiecesView, { facts: facts({ held: { code: 'NOT_THERE' } }) }))).toBe('')
  })

  it('what left, in one line', () => {
    const pieces = (count: number) => `${count} pieces`
    const suit = { name: 'Rider suit', colour: 'black', size: '50', quantity: 1 }
    expect(goodsLine([suit], pieces)).toBe('Rider suit black, 50')
    expect(goodsLine([{ ...suit, quantity: 2 }], pieces)).toBe('2 pieces · Rider suit black, 50')
    expect(goodsLine([suit, { ...suit, size: '52' }], pieces)).toBe('2 pieces')
  })
})
