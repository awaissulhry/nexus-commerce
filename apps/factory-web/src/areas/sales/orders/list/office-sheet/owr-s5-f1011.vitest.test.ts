import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { line as partLine, order as partOrder } from '../../../../../lib/orders-sheet/fixtures'
import { OTHER_WORDS, cellValueOf, commitOf, heldWhyOf, lineFileOf, lineTargetOf, mayType, parseTarget, takesWords } from '../../../../../lib/orders-sheet/rows'
import { IdentityCell, ValueCell, type SheetContext } from '../../../../../lib/orders-sheet/view/SheetCells'
import { DayCellEditor, pickerDayOf } from '../../../../../lib/orders-sheet/view/DayCellEditor'
import type { OrderDraftPort } from '../../../../../lib/order-draft/api-port'
import { DRAFT_ROW, readLine, readRow } from './fixtures'
import { sheetLineSchema } from './api'
import { commitRouteOf, leatherChoicesOf, lineKeyParts, patchLeather, sheetOrderOf } from './map'
import { attachSizeFile } from './size-file'

/**
 * owr-s5-f1011 PR W1 (plan-S2 F10 rows 38, 39, 41; plan-S5-s2f10f11.md; prototype sheet.js:69, :80, :98-101, :117, :120, :128) — the
 * office sheet's cells: "Wanted for" picks a day (both doors), the leather select on a line's material (Draft / Sent, written as the
 * line's Material choice), the size file's chip · × · paperclip, and the piece's picture as the door "Open the mockup". Made-up data.
 */

const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const tIt = createTranslator('it', messagesFor('it', ['orders-sheet'])['orders-sheet']!)
const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
const noop = () => undefined
const ctx = (over: Partial<SheetContext> = {}): SheetContext => ({ kind: 'office', withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop, ...over })
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'office' }, element)))
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const LEATHER = { options: ['Made-up Kangaroo', 'Made-up Cowhide'], picked: 'Made-up Cowhide' }
const SHEET = { id: 'file-1', name: 'made-up-team-sizes.xlsx', version: 2 }

afterEach(() => vi.unstubAllGlobals())

describe('row 38 — the leather select: the read, the part, the route', () => {
  it('the read takes `leather` and `sizeFile` (additive: absent or another shape reads as none)', () => {
    const line = sheetLineSchema.parse({ ...readLine(1), leather: LEATHER, sizeFile: SHEET })
    expect(line.leather).toEqual(LEATHER)
    expect(line.sizeFile).toEqual(SHEET)
    expect(sheetLineSchema.parse(readLine(1)).leather).toBeUndefined()
    expect(sheetLineSchema.parse({ ...readLine(1), leather: 'Kangaroo', sizeFile: 7 })).toMatchObject({ leather: undefined, sizeFile: undefined })
  })

  // owr-s5-f1011 (pin moved; row 38 — the lead: a line without a list keeps its free words): `leather: null` reads only on a CATALOGUE line;
  // a custom line without a list types its colour words as before; a custom line with a list holds its words when nothing is picked.
  it('the part: a line with a leather list types its material and holds the picked leather; a catalogue line with `leather: null` reads only; absent: as before', () => {
    const order = partOrder('REQUEST:r-1', { life: 'DRAFT', record: { kind: 'REQUEST', id: 'r-1', version: 2 }, may: { open: true, deleteDraft: false, editLines: 'DRAFT' } })
    const withList = { key: 'k', kind: 'C' as const, order, line: partLine(order.key, 1, { material: 'Made-up Cowhide', leather: LEATHER }), index: 0 }
    expect(mayType(withList, 'material', 'office', false)).toBe(true)
    expect(cellValueOf(withList, 'material')).toBe('Made-up Cowhide')
    expect(cellValueOf({ ...withList, line: partLine(order.key, 1, { material: 'Red · Made-up Kangaroo', leather: { options: LEATHER.options, picked: null } }) }, 'material')).toBe('')
    const none = { ...withList, line: partLine(order.key, 1, { leather: null }) }
    expect(mayType(none, 'material', 'office', false)).toBe(false)
    expect(heldWhyOf(none, 'material', 'office')).toBe('readOnly')
    const words = { ...withList, line: partLine(order.key, 1, { kind: 'DESCRIBED', product: null, text: 'Made-up gloves', material: 'Red', leather: null }) }
    expect(mayType(words, 'material', 'office', false)).toBe(true)
    expect(cellValueOf(words, 'material')).toBe('Red')
    // a custom line WITH a list and nothing picked: its words are the select's value (it reads true); a catalogue line: undecided
    expect(cellValueOf({ ...withList, line: partLine(order.key, 1, { kind: 'CUSTOM', product: null, material: 'Red', leather: { options: LEATHER.options, picked: null } }) }, 'material')).toBe('Red')
    expect([takesWords({ kind: 'CUSTOM' }), takesWords({ kind: 'DESCRIBED' }), takesWords({ kind: 'CATALOGUE' })]).toEqual([true, true, false])
    // the portal (S1) gives no leather: its material cell types as before
    expect(mayType({ ...withList, line: partLine(order.key, 1) }, 'material', 'portal', false)).toBe(true)
    // picking the leather it holds, or "Not decided yet" on an undecided line, writes nothing
    expect(commitOf(withList, 'material', 'Made-up Cowhide', 'office', false)).toEqual({ kind: 'none' })
    expect(commitOf(withList, 'material', 'Made-up Kangaroo', 'office', false)).toMatchObject({ kind: 'commit', commit: { column: 'material', value: 'Made-up Kangaroo' } })
  })

  // owr-s5-f1011 (pin moved; row 38 — the lead): words not in the list ("Other…") are a custom line's colour words; a line without a list keeps
  // today's rule (a custom line's free colour words, a catalogue line refused in words).
  it('the route: a listed leather (or "Not decided yet") = the choice; "Other…" words on a custom line = its colour words; a catalogue line: listed only', () => {
    const catalogue = readLine(1, { leather: LEATHER })
    const custom = readLine(2, { kind: 'CUSTOM', product: null, text: 'A made-up suit', leather: { options: LEATHER.options, picked: null } })
    const row = readRow({ ...DRAFT_ROW, lines: [catalogue, custom] })
    expect(commitRouteOf(row, catalogue, 'material', 'Made-up Kangaroo')).toEqual({ kind: 'leather', requestId: 'req-draft', lineId: 'line-1', catalogue: true, options: LEATHER.options, picked: 'Made-up Kangaroo' })
    expect(commitRouteOf(row, custom, 'material', 'Made-up Cowhide')).toEqual({ kind: 'leather', requestId: 'req-draft', lineId: 'line-2', catalogue: false, options: LEATHER.options, picked: 'Made-up Cowhide' })
    expect(commitRouteOf(row, custom, 'material', '')).toEqual({ kind: 'leather', requestId: 'req-draft', lineId: 'line-2', catalogue: false, options: LEATHER.options, picked: null })
    expect(commitRouteOf(row, custom, 'material', ' Red suede ')).toEqual({ kind: 'customLine', requestId: 'req-draft', lineId: 'line-2', body: { colourText: 'Red suede' } })
    expect(commitRouteOf(row, catalogue, 'material', 'Ostrich')).toEqual({ kind: 'refused', why: 'readOnly' })
    // no list: today's rule
    expect(commitRouteOf(row, readLine(3, { leather: null }), 'material', 'Made-up Kangaroo')).toEqual({ kind: 'refused', why: 'catalogueMaterial' })
    expect(commitRouteOf(row, readLine(4, { kind: 'DESCRIBED', product: null, text: 'Made-up gloves', leather: null }), 'material', 'Nylon')).toEqual({ kind: 'customLine', requestId: 'req-draft', lineId: 'line-4', body: { colourText: 'Nylon' } })
  })

  it('the select: "Other…" last on a line that takes words, never on a catalogue line; picking it opens the cell for typing and writes nothing', () => {
    const sheet = read('../../../../../lib/orders-sheet/view/OrdersSheet.tsx')
    expect(sheet).toContain("const other = takesWords(line) ? [{ value: OTHER_WORDS, label: t('part.otherWords') }] : []")
    expect(sheet).toContain("selectEditor([...leather.options.map((name) => ({ value: name, label: name })), ...other], t('part.notDecided'))")
    expect(sheet).toContain("if (column === 'material' && raw === OTHER_WORDS && row.kind === 'C') {\n        typeWords(row.key)\n        return\n      }")
    expect(sheet).toContain("api.startEditingCell({ rowIndex: node.rowIndex, colKey: 'material' })")
    expect(LEATHER.options).not.toContain(OTHER_WORDS)
    expect([t('part.otherWords'), tIt('part.otherWords')]).toEqual(['Other…', 'Altro…'])
  })

  it('the write: the line’s own Material choice replaced (its topic kept), else one added; at most six options, the picked one kept', () => {
    const others = [{ topic: 'Lining', options: ['Mesh', 'Silk'], picked: 'Mesh' }]
    expect(leatherChoicesOf([...others, { topic: 'Leather', options: ['A', 'B'], picked: 'A' }], ['A', 'B'], 'B')).toEqual([...others, { topic: 'Leather', options: ['A', 'B'], picked: 'B' }])
    expect(leatherChoicesOf(others, ['A', 'B'], null)).toEqual([...others, { topic: 'Material', options: ['A', 'B'], picked: null }])
    expect(leatherChoicesOf(null, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 'H')).toEqual([{ topic: 'Material', options: ['A', 'B', 'C', 'D', 'E', 'H'], picked: 'H' }])
    expect(leatherChoicesOf(undefined, ['A', 'B', 'C', 'D', 'E', 'F', 'G'], null)[0]!.options).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
  })

  it('the saved leather stands in place on the row (its version, the select’s pick, the material’s words)', () => {
    const row = readRow({ ...DRAFT_ROW, lines: [readLine(1, { leather: LEATHER })] })
    const saved = patchLeather(row, 'line-1', 'Made-up Kangaroo', 'Made-up Kangaroo', 9)
    expect(saved.version).toBe(9)
    expect(saved.lines[0]).toMatchObject({ material: 'Made-up Kangaroo', leather: { options: LEATHER.options, picked: 'Made-up Kangaroo' } })
  })

  it('the office hook reads the line’s choices first (the WHOLE list is replaced), then writes them on the line’s own route', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain('const read = await port.read(route.requestId)')
    expect(hook).toContain('leatherChoicesOf(found.choices, route.options, route.picked)')
    expect(hook).toContain('port.changeLine(route.requestId, route.lineId, { version: row.version, choices }')
    expect(hook).toContain('port.changeCustomLine(route.requestId, route.lineId, { version: row.version, choices }')
  })
})

describe('row 38 — "Wanted for" picks a day (both doors)', () => {
  it('the picker opens on the cell’s ISO day (else empty) and draws the DS date input', () => {
    expect(pickerDayOf('2027-01-31')).toBe('2027-01-31')
    expect(pickerDayOf('31/01/2027')).toBe('')
    expect(pickerDayOf(null)).toBe('')
    const html = draw(createElement(DayCellEditor, { value: '2027-01-31', label: 'Wanted for' }))
    expect(html).toContain('type="date"')
    expect(html).toContain('value="2027-01-31"')
    expect(html).toContain('aria-label="Wanted for"')
  })

  it('the sheet gives "Wanted for" the picker in a popup under the cell, and the material cell the leather select', () => {
    const sheet = read('../../../../../lib/orders-sheet/view/OrdersSheet.tsx')
    expect(sheet).toContain("...(id === 'wanted' ? { cellEditorSelector: dayEditorOf } : {}),")
    expect(sheet).toContain("...(id === 'material' ? { cellEditorSelector: leatherEditorOf } : {}),")
  })
})

describe('row 39 — the size file: chip · × · paperclip', () => {
  const order = partOrder('REQUEST:r-1', { life: 'SENT', record: { kind: 'REQUEST', id: 'r-1', version: 2 }, may: { open: true, deleteDraft: false, editLines: 'DRAFT' } })
  const sizes = (line: ReturnType<typeof partLine>, over: Partial<SheetContext> = {}) => draw(createElement(ValueCell, { data: { key: line.key, kind: 'C', order, line, index: 0 }, context: ctx(over), sheetColumn: 'sizes' } as never))

  it('a file: its name as a chip that opens it; × only for a reader who may; no "Size file" tag', () => {
    const html = sizes(partLine(order.key, 1, { sizeFileId: SHEET.id, sizeFile: SHEET, attachSize: true }), { onSizeFile: noop })
    expect(html).toContain('made-up-team-sizes.xlsx')
    expect(html).toContain('aria-label="Open made-up-team-sizes.xlsx"')
    expect(html).toContain('aria-label="Take the file out"')
    expect(html).not.toContain('>Size file<')
    expect(sizes(partLine(order.key, 1, { sizeFileId: SHEET.id, sizeFile: SHEET }))).not.toContain('Take the file out')
    // Two people with a sheet each: a chip each with whose it is, and each opens its own file.
    const two = sizes(partLine(order.key, 1, { sizeFileId: SHEET.id, sizeFile: SHEET, attachSize: true, sizeFiles: [{ ...SHEET, of: 'Made-up Ada' }, { id: 'f-2', name: 'bo.pdf', version: 1, of: 'Made-up Bo' }] }), { onSizeFile: noop })
    for (const words of ['Made-up Ada</', 'Made-up Bo</', `Open ${SHEET.name} (Made-up Ada)`, 'Open bo.pdf (Made-up Bo)']) expect(two).toContain(words)
    expect(two).not.toContain('Take the file out')
    expect(lineFileOf(parseTarget(lineTargetOf('sizeFile', 'REQUEST:r-1/line-2', 'f-2')).key)).toEqual({ lineKey: 'REQUEST:r-1/line-2', fileId: 'f-2' })
    expect(lineFileOf('REQUEST:r-1/line-2')).toEqual({ lineKey: 'REQUEST:r-1/line-2', fileId: null })
  })

  it('no file: the sizes and, for a reader who may (and a door that takes it), the paperclip with the draft page’s file types', () => {
    const html = sizes(partLine(order.key, 1, { attachSize: true }), { onSizeFile: noop })
    expect(html).toContain('48:2 50:3')
    expect(html).toContain('aria-label="Attach a size file (Excel or PDF) instead of typing"')
    expect(html).toContain('type="file"')
    expect(html).toContain('accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.xlsx,.xls,.csv"')
    expect(sizes(partLine(order.key, 1, { attachSize: true }))).not.toContain('type="file"') // no door for it: no paperclip
    expect(sizes(partLine(order.key, 1), { onSizeFile: noop })).not.toContain('type="file"') // no right: no paperclip
    // a file named only by id (the portal, an older read): the tag as before, no paperclip
    expect(sizes(partLine(order.key, 1, { sizeFileId: 'f-9', attachSize: true }), { onSizeFile: noop })).toContain('>Size file<')
  })

  it('the office: the paperclip and × for a Draft or Sent order typed as a draft’s with files.upload; never on a confirmed order', () => {
    const sent = readRow({ ...DRAFT_ROW, life: 'SENT', lines: [readLine(1, { sizeFile: SHEET, sizeFileId: SHEET.id })] })
    expect(sheetOrderOf(sent, '/c/x', t, undefined, true).lines[0]).toMatchObject({ sizeFile: SHEET, attachSize: true, mockup: true })
    expect(sheetOrderOf(sent, '/c/x', t, undefined, false).lines[0]!.attachSize).toBeUndefined()
    expect(sheetOrderOf({ ...sent, may: { ...sent.may, editLines: null } }, '/c/x', t, undefined, true).lines[0]!.attachSize).toBeUndefined()
    expect(sheetOrderOf(readRow(), '/c/x', t, undefined, true).lines[0]!.attachSize).toBeUndefined()
  })

  it('a picked file goes up by the draft page’s three steps: announced as the line’s SHEET, PUT to the store, completed', async () => {
    const calls: string[] = []
    const port = {
      announceFile: async (id: string, body: { part: string; lineId?: string | null; originalName: string }) => (calls.push(`announce ${id} ${body.part} ${body.lineId} ${body.originalName}`), { file: { id: 'file-9' }, upload: { url: '/local-files?token=made-up', headers: {}, expiresAt: '2026-12-05T10:00:00Z' } }),
      completeFile: async (id: string, fileId: string) => (calls.push(`complete ${id} ${fileId}`), {}),
    } as unknown as Pick<OrderDraftPort, 'announceFile' | 'completeFile'>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method: string }) => (calls.push(`${init.method} ${url}`), new Response(null, { status: 200 }))))
    await attachSizeFile(port, 'req-1', 'line-1', new File(['48;2'], 'made-up-sizes.csv', { type: 'text/csv' }))
    expect(calls).toEqual(['announce req-1 SHEET line-1 made-up-sizes.csv', 'PUT /api/local-files?token=made-up', 'complete req-1 file-9'])
  })
})

describe('row 41 — the piece’s picture opens its mockup', () => {
  it('a line the door gives `mockup` draws its picture as the door "Open the mockup" (mockup:<lineKey>); else the picture alone', () => {
    const order = partOrder('ORDER:o-1')
    const cRow = (line: ReturnType<typeof partLine>, onOpen: (target: string) => void = noop) => draw(createElement(IdentityCell, { data: { key: line.key, kind: 'C', order: { ...order, lines: [line] }, line, index: 0 }, context: ctx({ onOpen }) } as never))
    const html = cRow(partLine(order.key, 1, { mockup: true }))
    expect(html).toContain('class="fw-osh-mockbtn"')
    expect(html).toContain('aria-label="Open the mockup"')
    expect(cRow(partLine(order.key, 1))).not.toContain('fw-osh-mockbtn')
    expect(lineTargetOf('mockup', 'ORDER:o-1/L1')).toBe('mockup:ORDER:o-1/L1')
    expect(parseTarget(lineTargetOf('removeSize', 'REQUEST:r-1/line-2'))).toEqual({ act: 'removeSize', key: 'REQUEST:r-1/line-2' })
    expect(lineKeyParts('REQUEST:r-1/line-2')).toEqual({ orderKey: 'REQUEST:r-1', lineId: 'line-2' })
    expect(lineKeyParts('REQUEST:r-1')).toBeNull()
  })

  it('the window: the order read, the order page’s own print read (no read widened), S2’s ZoomPage at the line’s page; else the order’s page', () => {
    const window = read('./windows/LineMockupWindow.tsx')
    expect(window).toContain('getOrder(api, orderId, control.signal)')
    expect(window).toContain('useMockupPages(api, order, order !== null, mayReadPlaces(permissions))')
    expect(window).toContain('pagesRead.pages.find((entry) => entry.salesOrderLineId === lineId)')
    expect(window).toContain('<ZoomPage pagesRead={pagesRead} fileId={page.fileId} onClose={onClose} />')
    expect(window).toContain('if (settled && !page) fallback.current()')
    const hook = read('./use-office-sheet.ts')
    // a Draft or Sent order has no mockup per line: its page
    expect(hook).toContain("if (row.kind === 'ORDER') setShown({ kind: 'mockup', orderKey: orderKeyOf(row), orderId: row.id, lineId: line.id })")
    expect(hook).toContain('else router.push(pageOf(prefix, row))')
  })
})

describe('the words (en + it)', () => {
  it('say the new doors in both languages, the office’s "tu" in Italian', () => {
    expect([t('part.sizeFileAttach'), t('part.sizeFileRemove'), t('part.sizeFileOpen', { name: 'x.pdf' }), t('part.line.openMockup')]).toEqual(['Attach a size file (Excel or PDF) instead of typing', 'Take the file out', 'Open x.pdf', 'Open the mockup'])
    expect([tIt('part.sizeFileAttach'), tIt('part.sizeFileRemove'), tIt('part.sizeFileOpen', { name: 'x.pdf' }), tIt('part.line.openMockup')]).toEqual(['Allega un file delle taglie (Excel o PDF) invece di scrivere', 'Togli il file', 'Apri x.pdf', 'Apri il mockup'])
  })
})
