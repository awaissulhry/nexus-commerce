import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../../tasks/routes'
import en from '../../../../messages/en/floor-warehouse.json'
import it_ from '../../../../messages/it/floor-warehouse.json'
import ur from '../../../../messages/ur/floor-warehouse.json'
import { NOTHING, phoneFrame } from '../fixtures'
import { todoOf } from '../model'
import type { Pallet, PalletLine } from './api'
import { cameOf, hidesOf, lessBody, nothingCame, palletRows, setLess } from './model'
import { PalletView, type PalletViewModel } from './PalletView'

/** A pallet between our plants: what a person reads of it, and what the phone sends. Made up. */

const line = (id: string, over: Partial<PalletLine> = {}): PalletLine => ({ id, name: 'Demo zip', colour: 'Black', uom: 'PCS', quantity: '40', hide: false, code: 'LOT-1', shelf: 'A-1', ...over })
const LINES = [line('zip'), line('h1', { name: 'Demo calf', hide: true, uom: 'M2', quantity: '5.2', code: 'HD-1' }), line('h2', { name: 'Demo calf', hide: true, uom: 'M2', quantity: '4.8', code: 'HD-2', shelf: 'A-2' })]

const PAGE: Pallet = { transfer: { id: 't', number: 'TRF-DEMO-1', version: 3, side: 'COMES', plant: 'Demo plant', paper: 'DDT-9', packages: 2, due: '2026-12-23' }, closed: false, lines: LINES }
const text = (extra: Partial<PalletViewModel> = {}, locale: 'en' | 'it' | 'ur' = 'en') => {
  const model: PalletViewModel = { frame: phoneFrame({ locale }), state: 'ready', page: PAGE, less: {}, open: null, online: true, busy: null, problem: null, done: null, undoOpen: false, told: null, ...extra }
  return renderToStaticMarkup(createElement(I18nProvider, { locale: locale === 'it' ? 'it' : 'en', messages: messagesFor(locale, [...FLOOR_NAMESPACES]) } as never, createElement(FloorWordsProvider, { locale } as never, createElement(PalletView, { model, onAction: () => undefined }))))
}

describe('a pallet between our plants', () => {
  it('where it comes: one press, no shelf of the other plant; less of it changes the press; where it goes: its paper, its shelves, and no "less"', () => {
    const comes = text()
    for (const said of ['From \u2068Demo plant\u2069', 'It came', '2 hides', 'Less came']) expect(comes, said).toContain(said)
    expect(comes).not.toContain('A-1')
    const short = text({ less: { zip: 38, h1: 0 } })
    for (const said of ['This came', '2 pcs less', '1 hide is missing']) expect(short, said).toContain(said)
    const goes = text({ page: { ...PAGE, transfer: { ...PAGE.transfer, side: 'GOES' } } })
    for (const said of ['To \u2068Demo plant\u2069', 'It left', 'DDT-9', 'A-2']) expect(goes, said).toContain(said)
    expect(goes).not.toContain('Less came')
  })

  it('from the press on, not only once nobody answered: no number changes and no photo is taken of what is on its way already', () => {
    const held = (html: string) => html.split(' inert').length - 1
    expect([held(text()), held(text({ busy: 'say' })), held(text({ waits: true })), held(text({ busy: 'undo' }))]).toEqual([0, 1, 1, 0])
  })

  it('after it: its new numbers beside the old ones, what is missing, Undo; no network holds the press and says why', () => {
    const came = { number: 'TRF-DEMO-1', things: 2, toMark: [{ name: 'Demo calf', code: 'HD-9', place: 'DOOR', old: 'HD-1' }], placed: [], missing: [{ name: 'Demo zip', quantity: '2', uom: 'PCS' }], labels: 1, undoUntil: '2026-12-23T10:00:00.000Z' }
    const done = text({ done: { came, undoUntil: came.undoUntil }, undoOpen: true, told: 'told' })
    for (const said of ['HD-9', 'HD-1', 'Missing: Demo zip', 'The office has it', 'Undo', 'Put them away']) expect(done, said).toContain(said)
    expect(text({ online: false })).toContain('This needs the network')
    // Nobody answered: the numbers are held, and it says what happens.
    const waits = text({ online: false, waits: true })
    expect(waits).toContain('It goes by itself when the network is back, also when you leave this page')
    expect(waits).toContain('inert')
    expect(waits).not.toContain('This needs the network')
    expect(text({}, 'it')).toContain('È arrivato')
    expect(text({}, 'ur')).toContain('آ گیا')
  })

  it('the hides of one leather are one row, with every shelf they lie on', () => {
    const rows = palletRows(LINES)
    expect(rows.map((row) => [row.name, row.quantity, row.lines.length, row.shelves])).toEqual([['Demo zip · Black', 40, 1, ['A-1']], ['Demo calf · Black', 10, 2, ['A-1', 'A-2']]])
  })

  it('only what is different is sent; all of it again is nothing different; never more than the paper says', () => {
    let less = setLess({}, LINES[0]!, 38)
    less = setLess(less, LINES[1]!, 0)
    expect(lessBody(less)).toEqual([{ id: 'zip', came: '38' }, { id: 'h1', came: '0' }])
    const hides = palletRows(LINES)[1]!
    expect([hidesOf(hides, less), cameOf(hides, less)]).toEqual([1, 4.8])
    expect(setLess(less, LINES[0]!, 41)).toEqual({ h1: 0 })
    expect(nothingCame(LINES, less)).toBe(false)
    expect(nothingCame(LINES, { zip: 0, h1: 0, h2: 0 })).toBe(true)
  })

  it('stands in the list: what comes after the deliveries, then what goes', () => {
    const row = (id: string) => ({ id, number: 'TRF-DEMO-1', plant: 'Demo plant', things: 1, first: 'Demo zip', packages: 1, due: null, late: false, startedBefore: false })
    const list = todoOf({ ...NOTHING, comesBack: 1, transfers: { comes: { rows: [row('c')], more: 0 }, goes: { rows: [row('g')], more: 0 } } })
    expect(list.map((entry) => (entry.kind === 'pallet' ? `${entry.row.id}:${entry.comes}` : entry.kind))).toEqual(['c:true', 'g:false', 'comesBack'])
    expect(todoOf(NOTHING)).toEqual([])
  })

  it('every refusal has its words in the three languages', () => {
    const codes = Object.keys(en.pallet.refused)
    for (const code of ['CHANGED', 'NOT_YOURS', 'TOO_LATE', 'USED', 'MORE', 'NOT_THERE', 'NOT_ENOUGH_STOCK', 'LOT_NOT_SENT', 'NO_LOT_SERIES', 'offline', 'unavailable', 'other']) expect(codes).toContain(code)
    for (const other of [it_, ur]) {
      expect(Object.keys(other.pallet).sort()).toEqual(Object.keys(en.pallet).sort())
      expect(Object.keys(other.pallet.refused).sort()).toEqual([...codes].sort())
    }
  })
})
