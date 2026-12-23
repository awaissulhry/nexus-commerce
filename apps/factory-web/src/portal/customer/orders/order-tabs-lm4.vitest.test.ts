import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderRecord, shipmentsRead } from './design-data'
import { addProblemOf, filesAnswerOf, withGroupWords } from './files-tab'
import { dueHintOf, headPartsOf, invoicePayOf, moneyStandOf, noticeBodyOf, planLineOf, stepDueOf, stepNameOf, stepPercentOf, type PlanStep } from './money'
import { ORDER_PAGE_NS } from './page-words'
import { designScreen as recordScreen } from './record/fixtures'
import { shipAnswerOf, shipmentPlaceOf, shipmentsShownOf, stayPlaceOf, whereOf } from './shipments-where'

/**
 * owb-po-lm4 (LOOK MATCH; prototype rec.js `moneyTab('portal')`, ship.js `shipmentsTab('portal')`, files.js `filesTab('portal')`) — the order
 * page's Money, Shipments and Files tabs read and look like the design: ONE answer line on top, the sections in the design's order with
 * their words, the doors only where they can act, an empty part as one quiet line; en + it; never an office series or a person.
 */

const draw = (id: string, locale: 'en' | 'it' = 'en') => {
  const found = recordScreen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return textOf(render(createElement(recordScreen.view, { model: found.model }), locale))
}
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
/** A raw key of the new words never shows (every key is in en and it). */
const NO_RAW_KEY = /\b(money|ship|filesTab|sec)\.[a-zA-Z]+\.[a-zA-Z.]+/

const step = (over: Partial<PlanStep>): PlanStep => ({ id: 's', kind: 'DEPOSIT', percent: null, amount: 32400, due: null, state: 'DUE', paid: 0, noticeOpen: false, ...over })

describe('owb-po-lm4 — Money: the plan in ONE sentence, four tiles, Payments, Invoices', () => {
  const TODAY = '2026-11-27'
  const bill = (open: number, amount = open) => ({ id: 'i', kind: 'INVOICE' as const, number: 'FT-1', date: '2026-11-01', amount, open, documentId: null })
  const plan = [step({ id: 'd' }), step({ id: 'REST', kind: 'REST', amount: 75600, state: 'LATER' })]

  it('the sentence: each step in words; settled · cancelled · no price yet', () => {
    expect(headPartsOf({ plan, invoices: [] }, TODAY).map((part) => part.key)).toEqual(['DUE', 'LATER_INVOICE'])
    expect(headPartsOf({ plan: [step({ state: 'LATE', due: '2026-11-01' })], invoices: [] }, TODAY)[0]).toMatchObject({ key: 'LATE', date: '2026-11-01' })
    expect(headPartsOf({ plan: [step({ state: 'PART_PAID', paid: 10000 })], invoices: [] }, TODAY)[0]).toMatchObject({ key: 'PART_PAID', open: 22400 })
    expect(moneyStandOf({ totals: { order: 108000, invoiced: 0, paid: 0, stillToPay: 108000 }, plan }, 'CONFIRMED')).toBe('open')
    expect(moneyStandOf({ totals: { order: 108000, invoiced: 0, paid: 108000, stillToPay: 0 }, plan }, 'CONFIRMED')).toBe('settled')
    expect(moneyStandOf({ totals: { order: 0, invoiced: 0, paid: 0, stillToPay: 0 }, plan: [] }, 'CONFIRMED')).toBe('noPrice')
    expect(moneyStandOf({ totals: { order: 108000, invoiced: 0, paid: 0, stillToPay: 108000 }, plan }, 'CANCELLED')).toBe('cancelled')
  })

  it('the plan line, a step\'s name, share and due words', () => {
    expect(planLineOf(plan, 108000)).toEqual({ key: 'split', percent: 30 })
    expect(planLineOf([plan[1]!], 108000)).toEqual({ key: 'invoice' })
    expect(planLineOf([plan[0]!], 108000)).toEqual({ key: 'all' })
    expect(planLineOf([], 0)).toEqual({ key: 'none' })
    expect(stepNameOf(plan, plan[1]!).key).toBe('REST')
    expect(stepNameOf([plan[1]!], plan[1]!).key).toBe('ONLY')
    expect(stepPercentOf(plan[1]!, 108000)).toBe(70)
    expect(stepDueOf(plan[0]!, TODAY).key).toBe('DEPOSIT_DUE')
    expect(stepDueOf(plan[1]!, TODAY).key).toBe('LATER_INVOICE')
    expect(stepDueOf(step({ state: 'LATER', due: '2026-12-24' }), TODAY)).toEqual({ key: 'LATER_DAY', date: '2026-12-24' })
    expect(invoicePayOf({ kind: 'INVOICE', amount: 100, open: 0 })).toBe('PAID')
    expect(invoicePayOf({ kind: 'INVOICE', amount: 100, open: 40 })).toBe('PART')
    expect(invoicePayOf({ kind: 'CREDIT_NOTE', amount: 100, open: 0 })).toBeNull()
  })

  it('"due now" is said only when the day came; before it the day is said, after it that it is late', () => {
    const rest = (over: Partial<PlanStep>) => step({ id: 'REST', kind: 'REST', amount: 97600, ...over })
    const says = (one: PlanStep, invoices = [bill(97600)]) => {
      const read = { plan: [one], invoices }
      return [headPartsOf(read, TODAY)[0]!.key, stepDueOf(one, TODAY).key, dueHintOf(read, TODAY)]
    }
    // Its invoice is there, its day is still ahead.
    expect(says(rest({ due: '2027-01-11' }))).toEqual(['LATER_DAY', 'LATER_DAY', { key: 'dueBy', amount: 97600, date: '2027-01-11' }])
    expect(says(rest({ due: '2027-01-11', state: 'PART_PAID', paid: 40000 }), [bill(57600, 97600)])).toEqual(['PART_PAID', 'LATER_DAY', { key: 'dueBy', amount: 57600, date: '2027-01-11' }])
    // The day itself, and after it.
    expect(says(rest({ due: TODAY }))).toEqual(['DUE', 'DUE', { key: 'dueNow', amount: 97600, date: null }])
    expect(says(rest({ due: '2026-11-05', state: 'LATE' }))).toEqual(['LATE', 'LATE', { key: 'dueNow', amount: 97600, date: null }])
    expect(says(rest({ due: '2026-11-05', state: 'PART_PAID', paid: 40000 }), [bill(57600, 97600)])).toEqual(['PART_PAID', 'LATE', { key: 'dueNow', amount: 57600, date: null }])
    // No invoice asks for it yet.
    expect(says(rest({ state: 'LATER' }), [])).toEqual(['LATER_INVOICE', 'LATER_INVOICE', { key: 'notDue', amount: 0, date: null }])
    // Two days ahead: the next one, with its own sum.
    expect(dueHintOf({ plan: [step({ id: 'a', kind: 'MILESTONE', amount: 300, due: '2027-02-01' }), step({ id: 'b', kind: 'MILESTONE', amount: 700, due: '2027-01-05' })], invoices: [] }, TODAY)).toEqual({ key: 'dueBy', amount: 700, date: '2027-01-05' })
  })

  it('an order invoiced in parts: only what its invoices ask is due, never the whole rest', () => {
    const read = { plan: [step({ id: 'REST', kind: 'REST', amount: 341600, due: '2027-01-11' })], invoices: [bill(97600)] }
    expect(headPartsOf(read, TODAY)[0]).toMatchObject({ key: 'LATER_DAY', open: 97600 })
    expect(dueHintOf(read, TODAY)).toEqual({ key: 'dueBy', amount: 97600, date: '2027-01-11' })
    // One invoice for two orders asks of this one no more than what is open on it.
    expect(dueHintOf({ plan: [step({ id: 'REST', kind: 'REST', amount: 97600, paid: 40000, state: 'PART_PAID', due: '2027-01-11' })], invoices: [bill(86400, 146400)] }, TODAY)).toMatchObject({ amount: 57600 })
  })

  it('"I paid" on the rest goes as no step (the server holds no step for the rest)', () => {
    expect(noticeBodyOf({ amount: '10', paidOn: '2026-11-27', method: '', note: '' }, 'REST')).toEqual({ stepId: null, amount: 1000, paidOn: '2026-11-27' })
  })

  it('the tab in the design\'s order: answer · Totals (four tiles, How it adds up) · Payments (I paid on the due step) · Invoices', () => {
    const en = draw('po6-money')
    expect(en).toMatch(/Deposit .*324.* open, due now · the rest .*756.* due on the invoice\./)
    for (const words of ['Totals', 'Not settled yet.', '2 payment steps left.', 'How it adds up', 'Order total', 'Invoiced', 'Paid', 'Still to pay', 'is due now', 'Payments', 'One plan: 30 % with the order, the rest on the invoice.', 'Deposit', 'Rest on the invoice', 'I paid it: tell the factory', 'Not due yet', 'Invoices & credit notes', 'No invoice yet. The invoice comes when the order ships.']) expect(en, words).toContain(words)
    expect(en.indexOf('Totals')).toBeLessThan(en.indexOf('Payments'))
    expect(en.indexOf('Payments')).toBeLessThan(en.indexOf('Invoices & credit notes'))
    expect(en).not.toMatch(NO_RAW_KEY)
    const it = draw('po6-money', 'it')
    for (const words of ['Totali', 'Pagamenti', 'Abbiamo pagato: ditelo alla fabbrica', 'Fatture e note di credito', 'Acconto']) expect(it, words).toContain(words)
    expect(it).not.toMatch(NO_RAW_KEY)
  })

  it('settled, no price yet, two-up with the price check, reading, failed', () => {
    expect(draw('lm4-money-settled')).toContain('Settled. Everything is paid.')
    expect(draw('lm4-money-settled')).toContain('2 payments')
    expect(draw('lm4-money-settled')).not.toContain('I paid it: tell the factory')
    const empty = draw('lm4-money-empty')
    expect(empty).toContain('The factory did not set its price yet.')
    expect(empty).toContain('The plan starts when the price is set.')
    expect(empty).not.toContain('How it adds up')
    expect(draw('lm4-money-check')).toContain('Price check')
    // owr-s2-7 step 2 (moved pin, the new truth): Orders › Prices is built (S4), so a price holder's Price check has "Open Prices"
    // (P/rec.js:681); without the door (no price holder) none, and never an "Agreed prices" door in this card.
    expect(draw('lm4-money-check')).toContain('Open Prices')
    expect(draw('lm4-money-check', 'it')).toContain('Aprite Prezzi')
    expect(draw('lm4-money-check')).not.toContain('Agreed prices')
    expect(draw('s27-money-check-no-door')).toContain('Price check')
    expect(draw('s27-money-check-no-door')).not.toMatch(/Open Prices|Agreed prices/)
    expect(draw('lm4-money-error')).toContain('The money of this order could not be read.')
  })
})

describe('owb-po-lm4 — Shipments: where every garment is, the shipments, complaints & returns', () => {
  it('every piece in ONE place; the parts add up to what was ordered', () => {
    const where = whereOf(orderRecord(), shipmentsRead())
    expect(where.ordered).toBe(46)
    expect(where.parts).toEqual([
      { place: 'shipped', pieces: 18 },
      { place: 'making', pieces: 28 },
    ])
    expect(where.rows.map((row) => `${row.line.seq}:${row.place}:${row.pieces}`)).toEqual(['1:shipped:18', '1:making:12', '2:making:16'])
    expect(shipAnswerOf(where, orderRecord()).key).toBe('partly')
    const confirmed = orderRecord({ status: 'CONFIRMED' }, { milestones: orderRecord().milestones.map((milestone) => ({ ...milestone, state: ['REQUESTED', 'CONFIRMED'].includes(milestone.key) ? ('DONE' as const) : ('TODO' as const) })) })
    expect(stayPlaceOf(confirmed)).toBe('prepares')
    expect(shipAnswerOf(whereOf(confirmed, { shipments: [] }), confirmed)).toEqual({ key: 'promised', tone: 'slate' })
    expect(shipmentPlaceOf({ status: 'PACKED', shippedAt: null, deliveredAt: null, atWarehouse: null })).toBeNull()
    expect(shipmentPlaceOf({ status: 'IN_TRANSIT', shippedAt: 'x', deliveredAt: null, atWarehouse: { place: 'P', city: null, since: null, sentOn: false, labelSent: false } })).toBe('warehouse')
    expect(shipmentsShownOf({ shipments: [{ ...shipmentsRead().shipments[0]!, status: 'PACKED', shippedAt: null }] })).toEqual([])
  })

  it('the tab in the design\'s order, with its words; never an office series', () => {
    const en = draw('shipments')
    expect(en).toContain('Partly shipped. 18 of 46 pieces left the factory (18 shipped: the carrier has them).')
    for (const words of ['Where every garment is', 'Ordered', 'Shipped', 'In production', 'Piece', 'Where it is', 'Shipments', 'To your address', '18 pieces of this order', 'tracking DEMO00012345', 'Copy tracking link', 'Complaints & returns', 'Report a complaint or a return…', 'Invoices and payments are on Money']) expect(en, words).toContain(words)
    expect(en.indexOf('Where every garment is')).toBeLessThan(en.indexOf('Complaints & returns'))
    expect(en).not.toMatch(/SH-\d|SEED-SH/)
    expect(en).not.toMatch(NO_RAW_KEY)
    expect(draw('shipments', 'it')).toContain('Dove si trova ogni capo')
    expect(draw('shipments', 'it')).not.toMatch(NO_RAW_KEY)
  })

  it('empty: "Not shipped yet. Promised: …" — the empty Shipments and Complaints lines, no report door before anything left', () => {
    const none = draw('shipments-none')
    expect(none).toMatch(/Not shipped yet\. Promised: /)
    expect(none).toContain('The factory prepares it')
    expect(none).toContain('Nothing shipped yet. We tell you here when a parcel leaves.')
    expect(none).toContain('Nothing reported for this order.')
    expect(none).not.toContain('Report a complaint or a return…')
    const claims = draw('lm4-shipments-claims')
    expect(claims).toContain('Delivered.')
    for (const words of ['Complaint', 'Return', 'Open', 'Solved']) expect(claims, words).toContain(words)
  })
})

describe('owb-po-lm4 — Files: the answer, Waiting for files, Files with its doors', () => {
  it('the answer counts files, late asks, files to check and what still waits', () => {
    const words = { it: 'x', en: 'x' }
    expect(filesAnswerOf(7, [{ id: 'a', from: 'FACTORY', words, dueOn: null, lateDays: 0, state: 'OPEN' }])).toMatchObject({ tone: 'yellow', open: 1, late: 0, check: 0 })
    expect(filesAnswerOf(3, [{ id: 'a', from: 'FACTORY', words, dueOn: '2026-11-01', lateDays: 2, state: 'OPEN' }]).tone).toBe('red')
    expect(filesAnswerOf(3, [{ id: 'a', from: 'YOU', words, dueOn: null, lateDays: 0, state: 'ARRIVED' }])).toMatchObject({ tone: 'blue', check: 1 })
    expect(filesAnswerOf(0, []).tone).toBe('emerald')
    // Add a file: a file first; on a line, which line (the server refuses LINES without its line).
    expect(addProblemOf({ fileName: null, group: 'ORDER', lineId: null })).toBe('needFile')
    expect(addProblemOf({ fileName: 'a.pdf', group: 'LINES', lineId: null })).toBe('needLine')
    expect(addProblemOf({ fileName: 'a.pdf', group: 'LINES', lineId: 'l1' })).toBeNull()
    expect(addProblemOf({ fileName: 'a.pdf', group: 'ORDER', lineId: null })).toBeNull()
    const renamed = withGroupWords({ order: { id: 'o', number: 'Your order 1' }, groups: [{ key: 'ORDER', words: { it: 'a', en: 'b' }, files: [], leftOut: 0, measurementsLeftOut: 0 }, { key: 'SHIPMENTS', words: { it: 'c', en: 'd' }, files: [], leftOut: 0, measurementsLeftOut: 0 }], total: 0, truncated: false }, (key) => `own ${key}`)
    expect(renamed.groups.map((group) => group.words.en)).toEqual(['own ORDER', 'd'])
  })

  it('the tab in the design\'s order with its doors; one list (no group words, s3-files)', () => {
    const en = draw('files')
    expect(en).toContain('1 late · 3 files. 2 files still wait.')
    for (const words of ['Waiting for files', 'Upload a document for your order 11: sizes of line 2', 'Uploads it: you', '2 days late', 'asked by the factory', 'Not here yet', 'Files', 'The picture of the order…', 'Download all', 'Add a file…', 'Your order']) expect(en, words).toContain(words)
    // s3-files (owner round 12-17, N31; pin moved on purpose): ONE list of tiles — no group heads ("Lines & mockups") any more.
    expect(en).not.toContain('Lines & mockups')
    // owr-s2-12 P10 (moved on purpose — was "not built on the server: not drawn"): the door waits for the read's `may.ask` (this case
    // has none); owr-s2-12's own test draws it with `may.ask` (neworder-owr12.vitest).
    expect(en).not.toContain('Ask the factory for a file')
    expect(en.indexOf('Waiting for files')).toBeLessThan(en.indexOf('Download all'))
    expect(en).not.toContain('Order & thread')
    expect(en).not.toMatch(NO_RAW_KEY)
    const it = draw('files', 'it')
    for (const words of ['File attesi', 'Caricate un documento per il vostro ordine 11: taglie della riga 2', 'Scarica tutto', 'Aggiungete un file…', 'Il vostro ordine']) expect(it, words).toContain(words)
    expect(it).not.toMatch(NO_RAW_KEY)
  })

  it('empty, the windows, a colleague without prices, not found', () => {
    const empty = draw('files-empty')
    expect(empty).toContain('No files yet, and nothing is asked.')
    expect(empty).toContain('Nothing is asked.')
    expect(empty).toContain('No files yet: ask someone for one, or add it.')
    expect(empty).not.toContain('Download all')
    // The windows open in the DS window's own layer (not in a static page): the cases draw, their words are in both languages.
    for (const id of ['lm4-files-add', 'lm4-files-add-line']) expect(() => draw(id), id).not.toThrow()
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale][ORDER_PAGE_NS]!
      for (const key of ['filesTab.add.title', 'filesTab.add.note', 'filesTab.add.where', 'filesTab.add.line', 'filesTab.add.needLine', 'filesTab.add.needFile', /* owr-s2-13: Its name */ 'filesTab.add.name', 'filesTab.add.namePh']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(CATALOGUE.en[ORDER_PAGE_NS]!['filesTab.add.note']).toBe('The factory sees this file.')
    const viewer = draw('lm4-files-no-prices')
    expect(viewer).not.toContain('Add a file…')
    expect(viewer).toContain('Prices are not part of your access.')
    expect(draw('files-not-found')).toContain('Not found.')
  })

  it('the page mounts ONE hook for the doors; the tab never fetches (its doors come with the page\'s actions)', () => {
    const tab = read('./view/DocumentsTab.tsx')
    expect(tab).not.toMatch(/useApi|fetch\(|api\./)
    expect(read('./files-tab.ts')).toContain('export function useFilesTabActs(')
    // OrderPage mounts it and opens the band's picture window from Files; the Files tab reads no documents' versions any more.
    const page = read('./OrderPage.tsx')
    expect(page).toContain('const filesActs = useFilesTabActs({ api, orderId: id, side: orderFiles.model.portal ?? null')
    expect(page).toContain('...(mayPicture ? { onOpenPicture: () => setPictureOpen(true) } : {}),')
    expect(page).toContain('filesActs: filesActs.model')
    expect(page).not.toMatch(/pictureFromFile|onUsePicture|tab === 'files'\) void loadDocuments/)
  })
})
