import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/floor-warehouse.json'
import it_ from '../../../../messages/it/floor-warehouse.json'
import ur from '../../../../messages/ur/floor-warehouse.json'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { DockReturn } from '../../tasks/returns-in/api'
import { FLOOR_NAMESPACES } from '../../tasks/routes'
import { phoneFrame } from '../fixtures'
import { hereBody, piecesOf, setCount, waitedFor } from './model'
import { ReturnView, type ReturnViewModel } from './ReturnView'

/** What customers send back, on the warehouse's phone. Everything is made up. */

const line = (id: string, over: object = {}) => ({ id, seq: 10, description: 'Demo jacket', style: null, colourway: null, size: '50', expected: 2, quantity: 2, receivedQuantity: 0, grade: null, reason: null, reasonNote: null, ...over })
const DOCK = { id: 'r', number: 'RMA-DEMO-9', customerNumber: '#4', customerRef: 'DEMO-REF', goodsDueBy: '2026-12-24', version: 3, lines: [line('a'), line('b', { size: '52', expected: 1 }), line('c', { expected: 0 }), line('d', { grade: 'GOOD', expected: 0 })] } as unknown as DockReturn
const card = (id: string, over: object = {}) => ({ id, number: '#4', customerRef: null, first: 'Demo jacket · 50', things: 2, pieces: 3, due: null, late: false, cameBefore: false, ...over })
const markup = (extra: Partial<ReturnViewModel> = {}, locale: 'en' | 'it' | 'ur' = 'en') => {
  const model: ReturnViewModel = { frame: phoneFrame({ locale }), state: 'ready', list: null, code: null, dock: DOCK, counts: {}, boxes: 1, damaged: false, online: true, waits: false, busy: null, problem: null, done: null, undoOpen: false, told: null, ...extra }
  return renderToStaticMarkup(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, createElement(FloorWordsProvider, { locale } as never, createElement(ReturnView, { model, onAction: () => undefined }))))
}
const text = (...of: Parameters<typeof markup>) => markup(...of).replace(/<[^>]+>/g, ' ')

describe("a customer's return at the door", () => {
  it('only what still comes; the numbers stand there; less is said, never more than the customer said', () => {
    const rows = waitedFor(DOCK)
    expect(rows.map((row) => row.id)).toEqual(['a', 'b'])
    const less = setCount({}, rows[0]!, 1)
    expect([piecesOf(rows, {}), piecesOf(rows, less), piecesOf(rows, setCount(less, rows[0]!, 9))]).toEqual([3, 2, 3])
    expect(hereBody(DOCK, setCount(less, rows[1]!, 0), 2, true)).toEqual({ version: 3, parcels: 2, parcelCondition: 'DAMAGED', lines: [{ lineId: 'a', quantity: 1 }] })
  })
  it('from the press on, not only once nobody answered: no number changes and no photo is taken of what is on its way already', () => {
    const held = (html: string) => html.split(' inert').length - 1
    expect([held(markup()), held(markup({ busy: 'here' })), held(markup({ waits: true })), held(markup({ busy: 'undo' }))]).toEqual([0, 2, 2, 0])
  })

  it('the page: the number of the parcel, one press; after it who knows, and the way back', () => {
    const page = text()
    for (const said of ['Return #4', 'DEMO-REF', 'The goods are here', '1 box', 'The box is damaged']) expect(page, said).toContain(said)
    expect(page).not.toContain('RMA-DEMO-9')
    const done = text({ done: { number: '#4', receiptId: 'x', pieces: 2, missing: 1, place: { code: 'A1-QUA', name: 'Hold' }, undoUntil: '2026-12-23T10:00:00.000Z' }, undoOpen: true })
    for (const said of ['2 pieces are here', 'Quality has it on its list', '1 piece still comes', 'A1-QUA', 'Undo']) expect(done, said).toContain(said)
    expect(text({ waits: true })).toContain('It goes by itself when the network is back, also when you leave this page')
    expect(text({}, 'it')).toContain('La merce è qui')
    expect(text({}, 'ur')).toContain('سامان یہاں ہے')
  })
  it('two garments of one size: why each comes back, in the customer’s words; one alone needs no more than the reason', () => {
    const reason = { labelIt: 'Difetto', labelEn: 'Defect', labelI18n: { ur: 'خرابی' } }
    const twins = { ...DOCK, lines: [line('a', { reason, reasonNote: 'The zip is torn.' }), line('b', { reason, reasonNote: 'A seam is open.' }), line('c', { size: '52', reason, reasonNote: 'Too much.' })] } as unknown as DockReturn
    const page = text({ dock: twins })
    for (const said of ['Defect: “The zip is torn.”', 'Defect: “A seam is open.”']) expect(page, said).toContain(said)
    expect(page).not.toContain('Too much.')
    expect(text({ dock: twins }, 'it')).toContain('Difetto')
    expect(text({ dock: twins }, 'ur')).toContain('خرابی')
  })
  it('two customers with one number: what is inside; none: the parcel is put aside and the office hears it', () => {
    const two = text({ dock: null, code: 'Return #4', list: { returns: [card('1'), card('2', { first: 'Demo gloves · 9' })], more: 0 } })
    for (const said of ['Several returns have this number', 'Demo jacket', 'Demo gloves']) expect(two, said).toContain(said)
    const none = text({ dock: null, code: 'Return #9', list: { returns: [], more: 0 } })
    for (const said of ['No return with', 'Tell the office']) expect(none, said).toContain(said)
  })
  it('the same words in the three languages', () => {
    for (const other of [it_, ur]) {
      expect(Object.keys(other.returns).sort()).toEqual(Object.keys(en.returns).sort())
      expect(Object.keys(other.returns.refused).sort()).toEqual(Object.keys(en.returns.refused).sort())
    }
  })
})
