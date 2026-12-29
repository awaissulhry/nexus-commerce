import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../../tasks/routes'
import { phoneFrame } from '../fixtures'
import type { DeliveryLine, DeliveryPage } from './api'
import { DeliveryView, type DeliveryViewModel } from './DeliveryView'
import { asOrdered, cameState, onlyOrdered, overOf, setArea, setBad, setCount, stepCount, takeInBody, readyCounts } from './model'

const line = (id: string, extra: Partial<DeliveryLine> = {}): DeliveryLine => ({ id, name: 'Zip 60 cm', colour: null, tracking: 'NONE', uom: 'PCS', ordered: '200.0000', open: '200.0000', hides: null, waits: false, ...extra })
const ZIPS = line('zip')
const LEATHER = line('leather', { name: 'Black leather', tracking: 'HIDE', uom: 'FT2', open: '200.0000', hides: 4 })
const page: DeliveryPage = { order: { id: 'po', number: 'PO-DEMO-7', version: 3, supplier: 'Demo Leather', due: '2026-12-22' }, closed: false, lines: [ZIPS, LEATHER] }
const start = asOrdered(page)
const nothing = () => undefined
const markup = (extra: Partial<DeliveryViewModel> = {}, locale: 'en' | 'it' | 'ur' = 'en') => {
  const model: DeliveryViewModel = { frame: phoneFrame({ locale }), state: 'ready', page, came: start, online: true, busy: null, problem: null, done: null, undoOpen: false, told: null, photos: 0, photosLeft: 0, pad: null, bad: null, ...extra }
  return renderToStaticMarkup(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, createElement(FloorWordsProvider, { locale } as never, createElement(DeliveryView, { model, onAction: nothing }))))
}
const text = (...of: Parameters<typeof markup>) => markup(...of).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('a delivery: the numbers of the order stand there', () => {
  it('nothing touched: one press, with what is open of the order', () => {
    expect(cameState(page, start)).toEqual({ kind: 'all' })
    expect(takeInBody(page, start)).toEqual({ version: 3, lines: [{ purchaseOrderLineId: 'zip', came: '200.0000' }, { purchaseOrderLineId: 'leather', sum: { area: '200.0000', hides: 4 } }] })
  })

  it('3 less: three taps on −, and the button says what it does', () => {
    let came = start
    for (let tap = 0; tap < 3; tap += 1) came = setCount(came, ZIPS, stepCount(came.zip!.count, -1))
    expect(came.zip!.count).toBe(197)
    expect(cameState(page, came)).toEqual({ kind: 'different' })
    expect(text({ came })).toContain('3 pcs less')
    expect(text({ came })).toContain('This came')
    expect(text()).toContain('All is here')
    // The number stands once, in every language.
    for (const locale of ['en', 'it', 'ur'] as const) expect(text({}, locale), locale).not.toMatch(/200 +\u2068?200/)
  })

  it('less leather: the share of the area; an order that says no number of hides asks for it first', () => {
    expect(takeInBody(page, setCount(start, LEATHER, 3)).lines[1]).toEqual({ purchaseOrderLineId: 'leather', sum: { area: '150.0000', hides: 3 } })
    const unknown = { ...page, lines: [{ ...LEATHER, hides: null }] }
    expect(cameState(unknown, asOrdered(unknown))).toEqual({ kind: 'held', why: 'hides' })
    // How many alone says nothing of the area: the supplier's paper does, and never is the whole open area taken for it.
    const five = setCount(asOrdered(unknown), unknown.lines[0]!, 5)
    expect(cameState(unknown, five)).toEqual({ kind: 'held', why: 'area' })
    const told = setArea(five, unknown.lines[0]!, 118.5)
    expect(cameState(unknown, told)).toEqual({ kind: 'different' })
    expect(takeInBody(unknown, told).lines[0]).toEqual({ purchaseOrderLineId: 'leather', sum: { area: '118.5000', hides: 5 } })
    // Another number of hides keeps the paper's area.
    expect(setCount(told, unknown.lines[0]!, 6).leather).toMatchObject({ count: 6, area: 118.5 })
    const words = text({ page: unknown, came: five })
    for (const said of ['Area on the supplier&#x27;s paper', 'Say the area on the supplier&#x27;s paper']) expect(words, said).toContain(said)
  })

  it('bad: never more than came, and gone when nothing came', () => {
    const two = setBad(setCount(start, ZIPS, 2), ZIPS, { fault: 'BROKEN', quantity: 9 })
    expect(two.zip!.bad).toEqual({ fault: 'BROKEN', quantity: 2 })
    expect(takeInBody(page, two).lines[0]).toEqual({ purchaseOrderLineId: 'zip', came: '2.0000', notGood: { fault: 'BROKEN', quantity: '2.0000' } })
    expect(setCount(two, ZIPS, 1).zip!.bad!.quantity).toBe(1)
    expect(setCount(two, ZIPS, 0).zip!.bad).toBeNull()
    expect(cameState(page, setCount(setCount(start, ZIPS, 0), LEATHER, 0))).toEqual({ kind: 'held', why: 'nothing' })
  })

  it('metres go to the next whole number', () => {
    expect([stepCount(12.5, -1), stepCount(12.5, 1), stepCount(0, -1), stepCount(null, 1)]).toEqual([12, 13, 0, 1])
  })
})

describe('more came than was ordered', () => {
  const more = setCount(start, ZIPS, 214)
  it('keeps the numbers, says what is over and what to do; one press takes in only what was ordered', () => {
    expect(overOf(page, start)).toEqual([])
    expect(overOf(page, more)).toEqual([{ line: ZIPS, over: 14 }])
    expect(onlyOrdered(page, more).zip!.count).toBe(200)
    const words = text({ came: more, over: overOf(page, more) })
    for (const said of ['More came than was ordered', 'Zip 60 cm: 14 pcs more', 'Take in what was ordered', '214']) expect(words, said).toContain(said)
  })
})

describe('the page says only what is true', () => {
  const done = { receiptId: 'r', number: 'GR-1', things: 2, atDoor: 1, waiting: { things: 1, place: 'HOLD-2' }, onHold: [{ name: 'Zip 60 cm', quantity: '2.0000', uom: 'PCS', place: 'HOLD' }], missing: [{ name: 'Black leather', quantity: '50.0000', uom: 'FT2' }], faultsWritten: true, labels: null, undoUntil: '2026-12-22T10:00:00.000Z' }

  it("a customer's own material: by its order, whose it is not said, nothing to claim of a supplier; leather kept hide by hide is the office's", () => {
    const own = { ...page, customer: true, order: { ...page.order, supplier: '', due: null, number: 'SO-77' }, lines: [page.lines[0]!] }
    const words = text({ page: { ...own, forOffice: ['Demo sheep leather'] } })
    for (const said of ["A customer's material", 'SO-77', 'only for this order', 'Did this come?', 'Demo sheep leather', 'Yes, tell the office', 'As agreed']) expect(words.replaceAll('&#x27;', "'"), said).toContain(said)
    expect(words).not.toContain('Something is bad')
    // Only such things: nothing to take in, so no button that takes in.
    const none = text({ page: { ...own, lines: [], forOffice: ['Demo sheep leather'] } })
    expect(none).not.toContain('All is here')
    expect(none).not.toContain('Take a photo')
    expect(text({ page: { ...own, forOffice: ['Demo sheep leather'] }, told: 'told' })).toContain('The office has it')
  })

  it('from the press on, not only once nobody answered: no number changes and no photo is taken of what is on its way already', () => {
    const held = (html: string) => html.split(' inert').length - 1
    expect([held(markup()), held(markup({ busy: 'take' })), held(markup({ waits: true })), held(markup({ busy: 'undo' }))]).toEqual([0, 2, 2, 0])
  })

  it('no network: it waits, and what was typed stays', () => {
    const words = text({ online: false })
    expect(words).toContain('This needs the network. Your numbers stay here')
  })

  it('where each thing goes, and the number to write on what gets no label', () => {
    const words = text({ done: { ...done, placed: [{ name: 'Zip 60 cm', quantity: '198.0000', uom: 'PCS', place: 'A2-2' }], toMark: [{ name: 'Demo lining Grey', code: 'LA-000042', place: 'DOCK-1' }] } })
    for (const said of ['Put it here', '198 pcs', 'A2-2', 'Write the number on it', 'LA-000042', 'DOCK-1']) expect(words, said).toContain(said)
    expect(text({ done })).not.toContain('Put it here')
  })

  it('what is missing and bad, where the bad part goes, and whether the office heard it', () => {
    const words = text({ done, undoOpen: true, told: 'told' })
    for (const said of ['2 things are in', 'Missing: Black leather, 50 ft²', 'Bad: Zip 60 cm, 2 pcs. Put it at HOLD', 'The office has it', 'Undo', '1 thing waits for its test. Put it at HOLD-2.', 'Put them away']) expect(words, said).toContain(said)
    // Only something bad, and it stands on the receipt: the office has it.
    expect(text({ done: { ...done, missing: [] } })).toContain('The office has it')
    expect(text({ done: { ...done, missing: [], faultsWritten: false } })).toContain('The office was not told. Tell it yourself')
    expect(text({ done, told: 'failed' })).toContain('The office was not told. Tell it yourself')
    expect(text({ done, told: 'saved' })).toContain('not sent yet')
    // No labels printed: it does not speak of labels.
    expect(words).not.toMatch(/label/i)
    expect(text({ done: { ...done, labels: 4 } })).toContain('4 labels print')
    expect(text({ done, undoOpen: false })).not.toContain('Undo')
  })

  it('Italian and Urdu, with no key on the screen', () => {
    expect(text({}, 'it')).toContain('C’è tutto')
    expect(text({}, 'ur')).toContain('سب آ گیا')
    for (const locale of ['en', 'it', 'ur'] as const) for (const extra of [{}, { done, undoOpen: true }, { bad: { lineId: null } }, { pad: 'zip' }]) expect(text(extra, locale)).not.toMatch(/\b(delivery|tell|pad|one)\.[a-z]/)
  })
})

describe('the ready answers beside the keypad', () => {
  it('only what is shorter than "−": three, five, ten less, and half when it is a whole one', () => {
    expect(readyCounts(line('l', { open: '200.0000' })).map((entry) => entry.count)).toEqual([197, 195, 190, 100])
    expect(readyCounts(line('l', { open: '5.0000' }))).toEqual([{ less: 3, count: 2 }])
    expect(readyCounts(line('l', { open: '2.0000' }))).toEqual([{ less: 'half', count: 1 }])
    expect(readyCounts(line('l', { tracking: 'HIDE', hides: null }))).toEqual([])
  })
})
