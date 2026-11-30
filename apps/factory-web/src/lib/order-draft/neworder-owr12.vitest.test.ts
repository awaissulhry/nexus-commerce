import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { kindsRecord, TODAY } from '../../portal/customer/neworder/design-data'
import { designScreen as linesScreen, ROWS } from '../order-lines/fixtures'
import { orderMaterialsOf, priceHintOf, type LineRow } from '../order-lines/model'
import { OwnColumnsBody, type OwnColumnsWindowModel } from '../order-lines/own-columns/OwnColumnsWindow'
import { currencyMarkOf, OrderLinesTable, type OrderLinesModel } from '../order-lines/view/OrderLinesTable'
import { headerDraftOf, remakeNumberOf, stillOpenFieldsOf } from './model'
import type { StillOpen } from './schema'
import { DraftWindowBody, type DraftWindowModel } from './view/DraftWindow'
import { STILL_SHOWN, StillOpen as StillOpenView } from './view/StillOpen'
import { DRAFT_NS, DraftDoorProvider } from './words'
import { lineRowsOfDraft } from '../order-lines/model'

/**
 * owr-s2-12 — THE NEW ORDER WINDOW AS THE DESIGN (S1's walks 105, 106, 107, 112, 35; P4): what each step changed, pinned to the
 * design's words and parts. The Sent window and the bin's question are pinned in order-draft.vitest (moved there with the old face).
 * Written, not run (the Owner's rule). Made-up data only.
 */

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const td = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale][DRAFT_NS] ?? {})
const linesModel = (over: Partial<OrderLinesModel> = {}): OrderLinesModel => ({ ...linesScreen.cases[0]!.model, ...over })
const table = (over: Partial<OrderLinesModel> = {}, actions: object = {}) => render(createElement(OrderLinesTable, { model: linesModel(over), actions }))

const item = (kind: string, lineId: string | null, topic: string | null = null): StillOpen['items'][number] => ({ kind, lineId, seq: null, topic, state: 'NOT_DECIDED', confirmNeeds: false })
const ROWS_OF = [
  { id: 'l-1', seq: 1 },
  { id: 'l-2', seq: 2 },
]

describe('walk 107 — Still open: ONE row per field, a press puts the cursor in it', () => {
  it('"The model of line 1" alone for a line with no model; material, sizes, an option, then the date', () => {
    const open: StillOpen = { items: [item('PRODUCT', 'l-1'), item('SIZING', 'l-1'), item('SIZING', 'l-2'), item('COLOUR', 'l-2'), item('CHOICE', 'l-2', 'Protection class'), item('DATE', null)], openCount: 6, confirmHeld: false }
    const rows = stillOpenFieldsOf(open, ROWS_OF, td('en'))
    expect(rows.map((row) => row.label)).toEqual(['The model of line 1', 'The material of line 2', 'Protection class of line 2', 'The sizes of line 2', 'The date you want it'])
    expect(rows.map((row) => row.field ?? null)).toEqual(['model', 'material', null, 'sizes', null])
    expect(rows[0]!.rowId).toBe('l-1')
  })

  it('a Material option counts as the material (once); a new design with no mockup says so, with nowhere to go; Italian too', () => {
    const open: StillOpen = { items: [item('CHOICE', 'l-1', 'Material'), item('COLOUR', 'l-1')], openCount: 2, confirmHeld: false }
    const rows = stillOpenFieldsOf(open, ROWS_OF, td('en'), { mockup: true })
    expect(rows.map((row) => row.label)).toEqual(['The material of line 1', 'A mockup for the new design'])
    expect(rows[1]!.go).toBe(false)
    expect(stillOpenFieldsOf(open, ROWS_OF, td('it')).map((row) => row.label)).toEqual(['Il materiale della riga 1'])
    expect(stillOpenFieldsOf(undefined, ROWS_OF, td('en'))).toEqual([])
  })

  it('the window lists six, then "and n more"; a row with nowhere to go is words, not a button', () => {
    const entries = Array.from({ length: 8 }, (_, index) => ({ id: `e-${index}`, label: `The sizes of line ${index + 1}`, what: null, rowId: `l-${index}`, field: 'sizes' as const }))
    const html = render(createElement(DraftDoorProvider, { door: 'portal', children: createElement(StillOpenView, { entries: [{ id: 'mockup', label: 'A mockup for the new design', what: null, rowId: null, go: false }, ...entries], openCount: 9, noProducts: false, look: 'window' }) }))
    expect(STILL_SHOWN).toBe(6)
    expect(textOf(html)).toContain('and 3 more')
    expect(html).toContain('class="fw-od-stillitem is-still"')
    expect(html.match(/<button type="button" class="fw-od-stillitem"/g)?.length).toBe(5)
  })

  it('every cell names its field; the host focuses that field a frame after the press', () => {
    const html = table()
    for (const field of ['model', 'material', 'sizes', 'pieces']) expect(html).toContain(`data-field="${field}"`)
    const page = source('../../portal/customer/neworder/NewOrderPage.tsx')
    expect(page).toContain('element?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, button)`)')
    expect(page).toContain('window.requestAnimationFrame(() => target?.focus({ preventScroll: true }))')
    expect(page).toContain('stillOpen: windowEntries, openCount: windowEntries.length')
  })

  it('the Columns window: 560 px, its tile; round chips; the box says "Its name, for example: Team" (no label over it)', () => {
    const win: OwnColumnsWindowModel = { open: true, door: 'portal', columns: [{ id: 'c-1', name: 'Sizing', kind: 'CHOICE', choices: ['Standard size', 'Made to measure'], closed: false, version: 1 }], used: ['c-1'], values: {}, busy: false, refused: null, writeHeld: null }
    const html = render(createElement(OwnColumnsBody, { model: win, actions: { onClose: () => undefined } }))
    expect(html).toContain('placeholder="Its name, for example: Team"')
    expect(html).toContain('fw-ol-chipbtn is-on')
    expect(textOf(html)).toContain('Choice: Standard size · Made to measure')
    expect(html).toContain('aria-label="Take the column Sizing out of your list"') // the bin on every own column (on this order too)
    expect(source('../order-lines/own-columns/OwnColumnsWindow.tsx')).toContain("icon={Kanban} tone=\"violet\" title={t(portal ? 'own.title' : 'own.titleOffice')} subtitle={t(portal ? 'own.sub' : 'own.subOffice')} size=\"md\"")
  })
})

describe('walk 106 — a New line\'s Material select, "choose the material", 1 piece, "about € …"', () => {
  it('a line with no Material has a select: Not decided yet, the materials the order names, Add the material…', () => {
    const material: LineRow['material'] = { how: 'CHOICE', words: null, value: '', options: [{ value: 'Kangaroo', words: 'Kangaroo' }, { value: 'Cowhide', words: 'Cowhide' }], topic: 'Material' }
    const rows = [{ ...ROWS[0]!, material }, ROWS[1]!]
    expect(orderMaterialsOf(rows)).toEqual({ topic: 'Material', options: ['Kangaroo', 'Cowhide'] })
    expect(orderMaterialsOf([ROWS[1]!])).toBeNull()
    const html = table({ rows })
    expect(html).toContain('aria-label="The material of line 2"')
    expect(html).toContain('<option value="Kangaroo">Kangaroo</option>')
    expect(html).toContain('<option value="fw:add-material">Add the material…</option>')
  })

  it('a product whose own Material option is open says "choose the material"; a new design with no price says "no agreed price yet"', () => {
    const open = { ...ROWS[0]!, material: { how: 'CHOICE' as const, words: null, value: '', options: [{ value: 'Kangaroo', words: 'Kangaroo' }], topic: 'Material' } }
    expect(priceHintOf(open, { list: null })).toEqual({ kind: 'MATERIAL' })
    expect(priceHintOf(open, { list: '520.00' })).toEqual({ kind: 'AGREED', amount: '520.00' })
    expect(priceHintOf(ROWS[1]!, { list: null })).toEqual({ kind: 'FACTORY' })
    expect(textOf(table())).toContain('no agreed price yet')
  })

  it('the foot: "5 pieces · about € 225 (1 line with no price yet)" with money; the pieces alone without', () => {
    const text = textOf(table({ sum: { words: '€ 225.00', noPrice: 1 } }))
    expect(text).toContain('9 pieces · about € 225.00 (1 line with no price yet)') // 3 + 6 + none
    expect(textOf(table({ sum: null }))).not.toContain('about')
    // owr-s2-17 (look M-49 / M-109, moved on purpose; P/rec.js linesTab): the order page's table has no foot total — its card head says the pieces
    const record = textOf(table({ layout: 'record' }))
    expect(record).not.toContain('pieces in all')
    expect(record).not.toContain('about')
  })

  it('a new line in the customer\'s words starts at 1 piece; the window draws the order\'s picture', () => {
    const page = source('../../portal/customer/neworder/NewOrderPage.tsx')
    expect(page).toContain("const startsAt = kind === 'DESCRIBED' && fields.quantity === undefined && fields.sizes === undefined && fields.byPerson !== true ? { quantity: 1 } : {}")
    expect(page).toContain('pictureRecord: request ? { recordId: request.id, read: pictures } : sent ? { recordId: sent.requestId, read: pictures } : null,')
    expect(source('./view/DraftWindow.tsx')).toContain('<RecordPicture source="customerRequest" recordId={picture.recordId} number={words} size="board" read={picture.read} />')
  })
})

describe('walk 112 — the phone line card and Your price', () => {
  it('a card: the line\'s picture (its name for a screen reader), the model and the buttons on one row, fields two by two', () => {
    const phone = table({ room: 'narrow' })
    expect(phone).toContain('class="fw-ol-cardhead" aria-label="Line 1"')
    expect(phone).not.toMatch(/<strong>Line 1<\/strong>/)
    const css = source('../order-lines/order-lines.css')
    expect(css).toContain('.fw-ol-card { grid-template-columns: 2.75rem minmax(0, 1fr) minmax(0, 1fr) auto;')
    expect(css).toContain('.fw-ol-card .fw-ol-cell:nth-child(even of .fw-ol-cell) { grid-column: 1 / 3; }')
  })

  it('Your price: the currency\'s mark, a green "✓ agreed € 45" pill, a dashed "no agreed price yet"; none on the order page', () => {
    const html = table()
    expect(html).toContain('class="fw-ol-cur"')
    expect(html).toContain('fw-ol-hint is-pill is-ok')
    expect(html).toContain('fw-ol-hint is-pill is-ask')
    expect(html).toContain('title="No agreed price yet. The factory answers with a price."')
    expect(currencyMarkOf({ money: () => '€ 0.00' }, 'EUR')).toBe('€')
    expect(currencyMarkOf({ money: () => null }, 'CHF')).toBe('CHF')
    expect(table({ layout: 'record', prices: { ...linesModel().prices!, factory: true } })).not.toContain('is-pill')
  })

  it('the phone foot: Send full width on top, then Only a subject · the bin · Save and close in ONE row', () => {
    const css = source('./order-draft.css')
    expect(css).toContain('.nds-modal.fw-wsh:has(.fw-odw) > .nds-modal-f > :last-child { order: -1; flex: 1 0 100%; }')
  })
})

describe('P4 — "Remake of order N" in the Subject; no "Add from" row', () => {
  it('reads the number in both languages, as the server does; anything else is not a remake', () => {
    expect(remakeNumberOf('Remake of order 13')).toBe(13)
    expect(remakeNumberOf('remake of your order #13 — sleeves shorter')).toBe(13)
    expect(remakeNumberOf("Rifacimento dell'ordine 7")).toBe(7)
    expect(remakeNumberOf('rifacimento ordine n. 21')).toBe(21)
    expect(remakeNumberOf('Race suits 2028')).toBeNull()
    expect(remakeNumberOf('Remake of order 0')).toBeNull()
    expect(remakeNumberOf(null)).toBeNull()
  })

  it('the window says "Remake of Your order 13" and where its lines come from; the table has no "Add from" foot', () => {
    const record = kindsRecord({ request: { subject: 'Remake of order 13' } })
    const model: DraftWindowModel = {
      open: true,
      phase: 'draft',
      title: 'Remake of order 13',
      saved: 'Draft saved 10:42',
      drafts: null,
      picture: { chosen: false, held: null },
      remake: { order: 'Your order 13', linked: false },
      header: headerDraftOf(record.request),
      headerErrors: {},
      shipTo: [],
      today: TODAY,
      lines: { rows: lineRowsOfDraft(record.request), mode: 'draft', columns: [], styles: [], kinds: [], prices: null, pending: false, removed: [], writeHeld: null, saving: [], columnsDoor: true, room: 'wide' },
      files: { files: [], logos: [], sheets: [], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Remake of order 13', dropKey: 'mail.drop', accept: '.pdf' },
      side: { lines: 0, pieces: '0', sum: null, stillOpen: [], openCount: 0 },
      sendHeld: null,
      busy: false,
      deleteHeld: null,
      deleteAsk: false,
      writeHeld: null,
      banner: null,
      sent: null,
      end: null,
    }
    const text = textOf(render(createElement(DraftWindowBody, { model, actions: { onClose: () => undefined } })))
    expect(text).toContain('Remake of Your order 13')
    expect(text).toContain('The products, the sizes and the mockup come from that order.')
    expect(textOf(render(createElement(DraftWindowBody, { model: { ...model, remake: { order: 'Your order 13', linked: true } }, actions: { onClose: () => undefined } })))).toContain('It is linked. Your lines below are used.')
    expect(text).not.toMatch(/Add from|SO-|RQ-/)
    expect(source('./view/DraftWindow.tsx')).toContain('<OrderLinesTable model={model.lines} actions={actions.lines} columnsDoor="host" />')
    expect(source('../../portal/customer/neworder/api.ts')).toContain("api.post(`${path(id)}/remake`, { body, schema: reorderSchema, idempotencyKey })")
  })
})

describe('every word added in en AND it, never the "⋯" glyph', () => {
  it('the new keys exist in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      const tr = td(locale)
      for (const key of ['window.sentText', 'window.sent1Lead', 'window.close', 'still.field.model', 'still.more', 'remake.card', 'remake.none']) expect(tr(key), `${key} ${locale}`).not.toBe(key)
    }
    for (const file of ['order-draft', 'order-lines', 'portal-order-page']) for (const locale of ['en', 'it']) expect(readFileSync(new URL(`../../../messages/${locale}/${file}.json`, import.meta.url), 'utf8'), `${locale}/${file}`).not.toContain('⋯')
  })
})
