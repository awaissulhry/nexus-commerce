import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { workOrder } from '../../../_shared/fixtures'
import { filesReady, onlyPricedFor, orderFilesOf, orderGroup, pricedLeftOutFor, twoGroupsOf, twoOrdersOf } from './fixtures'
import { lookOf, orderFilesCount, orderNameOf, orderThreadDoor, pricedLeftOutOf, sectionsOf, threadChoices, type OrderFilesModel, type OrderThreadChoice } from './model'
// F-CP-161: the priced documents left out (the API's pricedLeftOut) and the record's design cases.
import { orderFilesSchema } from './api'
import { designScreen as recordScreen } from '../fixtures'
import { OrderFilesBody, orderThreadLines } from './view/OrderFiles'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages' // owr-b-5a: the band's ⋯ line words

/**
 * F-PR-25 — Order files and Order thread on the work order band (L16: the order's PDFs and its thread are the source; nobody re-types
 * a measurement). One window: each order a group (their PO first), Order · Lines · Measurements newest first, the measurement lock
 * line counted and never dropped, a PDF or picture beside the list with Download; "Order thread" one button or a menu (PO first).
 * PW-16 (web side): every file opens through the work order's own walled route, a worksheet through the made-to-measure route only.
 */

const WO = workOrder('IN_PROGRESS')
const body = (model: OrderFilesModel, choices: readonly OrderThreadChoice[], locale: 'it' | 'en' = 'en') => textOf(render(createElement(OrderFilesBody, { model, choices }), locale))

describe('F-PR-25 — the window: groups, parts, newest first', () => {
  it('splits one order into Order · Lines · Measurements, each newest first; an empty part is not drawn', () => {
    const group = orderGroup(WO)
    const sections = sectionsOf(group)
    expect(sections.map((section) => section.key)).toEqual(['order', 'lines', 'measurements'])
    expect(sections[0]!.entries.map((entry) => (entry.kind === 'file' ? entry.file.id : entry.sheet.documentId))).toEqual(['file-demo-1'])
    // Line 1's artwork (4 Oct) before line 2's quote artwork (1 Oct): newest first.
    expect(sections[1]!.entries.map((entry) => (entry.kind === 'file' ? entry.file.id : ''))).toEqual(['file-demo-2', 'file-demo-3'])
    expect(sections[2]!.entries.map((entry) => entry.kind)).toEqual(['worksheet'])
    expect(sectionsOf({ files: [], worksheets: [], measurementsLeftOut: 0 })).toEqual([])
  })

  it('a body-data file goes under Measurements with the worksheets, newest first, never under Order or Lines', () => {
    const sheetFile = { id: 'file-body', from: 'LINE' as const, line: { id: 'line-demo-3', seq: 3 }, name: 'Misure cliente.pdf', contentType: 'application/pdf', kind: 'DOCUMENT', category: 'MEASUREMENTS', sizeBytes: 1000, versionNo: 1, at: '2026-10-20T08:00:00.000Z', bodyData: true }
    const sections = sectionsOf(orderGroup(WO, { files: [...orderGroup(WO).files, sheetFile] }))
    const measurements = sections.find((section) => section.key === 'measurements')!
    expect(measurements.entries.map((entry) => (entry.kind === 'file' ? entry.file.id : entry.sheet.documentId))).toEqual(['file-body', 'sheet-demo-1'])
    for (const section of sections.filter((one) => one.key !== 'measurements')) expect(section.entries.some((entry) => entry.kind === 'file' && entry.file.bodyData)).toBe(false)
  })

  it('the measurement lock: "Measurement sheet: opens with the measurements right (n)", counted, never dropped (it + en)', () => {
    const locked = orderGroup(WO, { worksheets: [], measurementsLeftOut: 2 })
    expect(sectionsOf(locked).find((section) => section.key === 'measurements')).toEqual({ key: 'measurements', entries: [], locked: 2 })
    const model = filesReady(orderFilesOf(WO, [locked]))
    expect(body(model, [])).toContain('Measurement sheets: open with the measurements right (2)')
    expect(body(filesReady(orderFilesOf(WO, [orderGroup(WO, { worksheets: [], measurementsLeftOut: 1 })])), [])).toContain('Measurement sheet: opens with the measurements right (1)')
    expect(body(model, [], 'it')).toContain('Schede misure: si aprono con il permesso misure (2)')
    // Without the right nothing of the sheet is drawn: no worksheet row, no name of the sheet.
    expect(body(model, [])).not.toContain('Measurement worksheet')
  })

  it('several orders of the one customer: one group each, their PO first', () => {
    const two = twoOrdersOf(WO)
    const text = body(filesReady(twoGroupsOf(two)), threadChoices(two.orders, { state: 'ready', read: twoGroupsOf(two) }))
    expect(text).toContain(`Their number PO-ESEMPIO-7 · ${two.orders[0]!.number}`)
    expect(text).toContain(`Their number PO-ESEMPIO-9 · ${two.orders[1]!.number}`)
    expect(text.indexOf(two.orders[0]!.number)).toBeLessThan(text.indexOf(two.orders[1]!.number))
    expect(orderNameOf({ number: 'SO-1', customerRef: '  ' })).toEqual({ po: null, number: 'SO-1' })
  })

  it('empty, loading and could not load are said in words', () => {
    expect(body(filesReady(orderFilesOf(WO, [orderGroup(WO, { files: [], worksheets: [] })])), [])).toContain('This order has no files yet.')
    expect(body({ files: { state: 'loading' }, open: true, opening: null, problem: null }, [])).toContain('Reading the order files')
    const failed = body({ files: { state: 'error', problem: 'error.offline' }, open: true, opening: null, problem: null }, [])
    expect(failed).toContain("Couldn't read the order files")
    expect(failed).toContain('Try again')
  })
})

describe('F-PR-25 — beside the list', () => {
  it('a PDF opens in the viewer, a picture as it is, anything else Download only', () => {
    expect(lookOf('application/pdf')).toBe('pdf')
    expect(lookOf('image/png')).toBe('picture')
    expect(lookOf('image/jpeg; charset=binary')).toBe('picture')
    expect(lookOf('image/svg+xml')).toBe('other')
    expect(lookOf('application/zip')).toBe('other')
  })

  it('nothing picked: the place says what opens there; being read and refused are said in words', () => {
    const read = orderFilesOf(WO)
    expect(body(filesReady(read), [])).toContain('Pick a file: a PDF or a picture opens here')
    expect(body(filesReady(read, { shown: { id: 'file-demo-3', name: 'Grafica schiena v3.pdf', look: 'pdf', state: 'loading' } }), [])).toContain('Grafica schiena v3.pdf')
    const refused = body(filesReady(read, { shown: { id: 'file-demo-1', name: 'Conferma.pdf', look: 'pdf', state: 'error', problem: 'orderFiles.gone' } }), [])
    expect(refused).toContain("Couldn't show Conferma.pdf")
    expect(refused).toContain('This file is no longer there')
    expect(body(filesReady(read, { shown: { id: 'file-demo-1', name: 'Tabella.xlsx', look: 'other', state: 'ready', src: null } }), [])).toContain('No preview for this kind of file')
  })

  it('PW-16 (web side): a file opens and downloads ONLY through the work order’s own route; a worksheet through the made-to-measure route', () => {
    const hook = readFileSync(new URL('./use-order-files.ts', import.meta.url), 'utf8')
    expect(hook).toContain("openOrderFile(api, workOrderId, file.id, 'preview')")
    expect(hook).toContain("openOrderFile(api, workOrderId, file.id, 'download')")
    expect(hook).toContain('openWorksheet(api, sheet.profileId, sheet.documentId)')
    for (const source of [hook, readFileSync(new URL('./view/OrderFiles.tsx', import.meta.url), 'utf8')]) {
      expect(source).not.toMatch(/['`]\/files\//)
      expect(source).not.toContain('downloadLink(')
      // No window.open: nothing opens in another tab (the file is shown beside the list, Download saves it).
      expect(source).not.toContain('window.open(')
    }
  })
})

describe('F-PR-25 — "Order thread" in the band', () => {
  const two = twoOrdersOf(WO)
  const choices = threadChoices(two.orders, { state: 'ready', read: twoGroupsOf(two) })

  it('none without an order thread the reader may read; one button for one order; a menu for several', () => {
    expect(orderThreadDoor([])).toEqual({ kind: 'none' })
    expect(orderThreadDoor(choices.slice(0, 1)).kind).toBe('one')
    expect(orderThreadDoor(choices)).toEqual({ kind: 'menu', choices })
    // owr-b-5a (plan § 3 D12, sample band 3; pin moved): "Order thread" is a line of the band's ⋯ — none, one line for one order, one line
    // per order for several (each named as people name it: the PO first); a line picks its order and shows the thread.
    const en = createTranslator('en', messagesFor('en', ['production']).production!)
    const it_ = createTranslator('it', messagesFor('it', ['production']).production!)
    expect(orderThreadLines(en, [], () => undefined)).toEqual([])
    expect(orderThreadLines(en, choices.slice(0, 1), () => undefined).map((line) => line.label)).toEqual(['Order thread'])
    expect(orderThreadLines(en, choices, () => undefined).map((line) => line.label)).toEqual([`Order thread · Their number PO-ESEMPIO-7 · ${two.orders[0]!.number}`, `Order thread · Their number PO-ESEMPIO-9 · ${two.orders[1]!.number}`])
    expect(orderThreadLines(it_, choices, () => undefined)[0]!.label).toBe(`Conversazione dell'ordine · Loro numero PO-ESEMPIO-7 · ${two.orders[0]!.number}`)
    const picked: string[] = []
    orderThreadLines(en, choices, (orderId) => picked.push(orderId))[1]!.onSelect?.()
    expect(picked).toEqual([two.orders[1]!.id])
  })

  it('each choice carries the order’s own company (the docked thread’s scope) and its PO; an order the route gives no thread is not offered', () => {
    expect(choices.map((choice) => [choice.number, choice.customerRef, choice.companyId])).toEqual([
      [two.orders[0]!.number, 'PO-ESEMPIO-7', two.companyId],
      [two.orders[1]!.number, 'PO-ESEMPIO-9', two.companyId],
    ])
    const read = twoGroupsOf(two)
    const noSecond = { ...read, groups: [read.groups[0]!, { ...read.groups[1]!, thread: null }] }
    expect(threadChoices(two.orders, { state: 'ready', read: noSecond }).map((choice) => choice.orderId)).toEqual([two.orders[0]!.id])
  })

  it('the container docks the picked order’s thread on the order’s own company, never the work order’s', () => {
    const container = readFileSync(new URL('../WorkOrderRecord.tsx', import.meta.url), 'utf8')
    expect(container).toMatch(/type: 'SalesOrder', id: pickedOrder\.orderId, companyId: pickedOrder\.companyId/)
    const view = readFileSync(new URL('../view/WorkOrderRecordView.tsx', import.meta.url), 'utf8')
    // owr-b-5a (pin moved): the band's ⋯ lines pick the order and show the thread through the frame (FrameDoors).
    expect(view).toContain('orderThreadLines(t, model.threadChoices ?? [], (orderId) => {')
    expect(view).toMatch(/actions\?\.orderFiles\?\.onThread\?\.\(orderId\)\s*frameDoors\.current\?\.showThread\?\.\(\)/)
  })
})

// ── F-CP-161 (customer page lane, the money wall; the API's B-CP-023) ──
describe('F-CP-161 — a priced document left out of the work order’s Order files: ONE counted line, never named', () => {
  const raw = (over: Record<string, unknown> = {}) => ({
    workOrder: { id: 'wo-demo', number: 'WO-DEMO-1' },
    groups: [{ order: { id: 'o-demo', number: 'SO-DEMO-1', customerRef: null, status: 'CONFIRMED', orderDate: '2026-10-02', companyId: 'c-demo' }, thread: null, files: [], worksheets: [], measurementsLeftOut: 0, filesLeftOut: 0, ...over }],
    ordersLeftOut: 0,
  })

  it('parses pricedLeftOut (0 from an API that does not send it yet)', () => {
    expect(orderFilesSchema.parse(raw({ pricedLeftOut: 2 })).groups[0]!.pricedLeftOut).toBe(2)
    expect(orderFilesSchema.parse(raw()).groups[0]!.pricedLeftOut).toBe(0)
    expect(pricedLeftOutOf({ pricedLeftOut: 2 })).toBe(2)
    expect(pricedLeftOutOf({ pricedLeftOut: 0 })).toBe(0)
  })

  it('as Production manager: "2 priced documents — you cannot open them · Only people who see prices open it.", in Italian too; the file never named', () => {
    const model = filesReady(pricedLeftOutFor(WO))
    const en = body(model, [])
    expect(en).toContain('2 priced documents — you cannot open them · Only people who see prices open it.')
    expect(body(model, [], 'it')).toContain('2 documenti con prezzi — non puoi aprirli · Lo aprono solo le persone che vedono i prezzi.')
    expect(en).not.toContain('Conferma ordine')
    // the artwork and the worksheet open as before; the band counts only what opens
    expect(en).toContain('Ricamo petto logo.png')
    expect(orderFilesCount(model.files)).toBe(3)
  })

  it('as Sales worker with only a priced document: the line, never "no files"; none of it without one', () => {
    const only = body(filesReady(onlyPricedFor(WO)), [])
    expect(only).toContain('Priced document — you cannot open it · Only people who see prices open it.')
    expect(only).not.toContain('This order has no files yet.')
    expect(body(filesReady(orderFilesOf(WO)), [])).not.toContain('priced document')
  })

  it('the design cases name the reader (as Production manager / as Sales worker) and carry no price', () => {
    const ids = recordScreen.cases.map((entry) => entry.id)
    expect(ids).toEqual(expect.arrayContaining(['order-files-priced', 'order-files-only-priced']))
    const text = JSON.stringify(recordScreen.cases.filter((entry) => entry.id === 'order-files-priced' || entry.id === 'order-files-only-priced').map((entry) => [entry.model.role, entry.model.record.orderFiles]))
    expect(text).not.toMatch(/€\s?\d|unitPrice|netAmount/)
  })
})
// ── end F-CP-161 ──
