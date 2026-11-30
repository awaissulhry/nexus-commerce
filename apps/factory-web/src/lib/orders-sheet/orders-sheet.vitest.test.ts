import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider, ReaderProvider } from '../i18n/provider'
import { fixedDepartments } from '../department/model'
import { departmentWordsFor } from '../department/words'
import { CONFIRMED_ASKED, DRAFT, IN_PRODUCTION, SENT_TEXT, SHEET_ORDERS, line, order } from './fixtures'
import type { OrdersSheetOrder } from './model'
import { IdentityCell, ValueCell, type SheetContext } from './view/SheetCells'
import { SheetCards } from './view/SheetCards'
import {
  NEW_ROW_KEY,
  SHEET_KEYS,
  addLineOf,
  askOf,
  commitOf,
  dayOf,
  departmentNoOf,
  detailsOf,
  groupsOf,
  heldWhyOf,
  isPhoneRoom,
  mainActOf,
  mayType,
  parseTarget,
  pickable,
  piecesOf,
  sheetRowsOf,
  sideActOf,
  sumOf,
  targetOf,
  totalsOf,
  type SheetRow,
} from './rows'

const rowOf = (rows: readonly SheetRow[], key: string): SheetRow => {
  const row = rows.find((entry) => entry.key === key)
  if (!row) throw new Error(`no row ${key}`)
  return row
}

describe('owb-of3 step 1 — the rows of the ONE orders sheet', () => {
  it('draws each order (P) and right under it its lines (C), in the door’s order', () => {
    const rows = sheetRowsOf(SHEET_ORDERS, new Set(), false)
    expect(rows.map((row) => `${row.kind}:${row.key}`)).toEqual([
      'P:REQUEST:r1',
      'C:REQUEST:r1/L1',
      'C:REQUEST:r1/L2',
      'P:REQUEST:r2',
      'C:REQUEST:r2/L1',
      'P:ORDER:o1',
      'C:ORDER:o1/L1',
      'P:ORDER:o2',
      'C:ORDER:o2/L1',
      'C:ORDER:o2/L2',
    ])
  })

  it('a shut order shows no C rows (its P row stays)', () => {
    const rows = sheetRowsOf(SHEET_ORDERS, new Set([DRAFT.key, IN_PRODUCTION.key]), false)
    expect(rows.filter((row) => row.order?.key === DRAFT.key).map((row) => row.kind)).toEqual(['P'])
    expect(rows.filter((row) => row.order?.key === IN_PRODUCTION.key).map((row) => row.kind)).toEqual(['P'])
    expect(rows.filter((row) => row.order?.key === SENT_TEXT.key).map((row) => row.kind)).toEqual(['P', 'C'])
  })

  it('"New order" is the first row only when the door offers a new order', () => {
    expect(sheetRowsOf(SHEET_ORDERS, new Set(), true)[0]).toMatchObject({ key: NEW_ROW_KEY, kind: 'N' })
    expect(sheetRowsOf(SHEET_ORDERS, new Set(), false).some((row) => row.kind === 'N')).toBe(false)
  })
})

describe('owb-of3 step 1 — a cell a person may not type in takes nothing (L2)', () => {
  const rows = sheetRowsOf(SHEET_ORDERS, new Set(), true)

  it('a draft takes its subject, wanted day and its lines’ cells; never the customer, the promise or the news', () => {
    const p = rowOf(rows, DRAFT.key)
    const c = rowOf(rows, 'REQUEST:r1/L2')
    expect(mayType(p, 'what', 'office', true)).toBe(true)
    expect(mayType(p, 'wanted', 'office', true)).toBe(true)
    expect(mayType(p, 'customer', 'office', true)).toBe(false)
    expect(mayType(p, 'promised', 'office', true)).toBe(false)
    expect(mayType(p, 'news', 'office', true)).toBe(false)
    for (const column of ['what', 'material', 'sizes', 'pieces'] as const) expect(mayType(c, column, 'office', true)).toBe(true)
  })

  it('a Sent order reads only in the office and says "Confirm it first"', () => {
    const p = rowOf(rows, SENT_TEXT.key)
    const c = rowOf(rows, 'REQUEST:r2/L1')
    expect(mayType(p, 'what', 'office', true)).toBe(false)
    expect(mayType(c, 'pieces', 'office', true)).toBe(false)
    expect(heldWhyOf(c, 'pieces', 'office')).toBe('confirmFirst')
    expect(heldWhyOf(c, 'news', 'office')).toBeNull()
    expect(commitOf(c, 'pieces', '9', 'office', true)).toEqual({ kind: 'none' })
  })

  it('a confirmed order stages only a line’s sizes (Review and save); in production every cell reads only', () => {
    const c = rowOf(rows, 'ORDER:o1/L1')
    expect(mayType(c, 'sizes', 'office', true)).toBe(true)
    expect(mayType(c, 'pieces', 'office', true)).toBe(false)
    expect(mayType(c, 'material', 'office', true)).toBe(false)
    const later = rowOf(rows, 'ORDER:o2/L1')
    for (const column of ['what', 'material', 'sizes', 'pieces'] as const) expect(mayType(later, column, 'office', true)).toBe(false)
    expect(heldWhyOf(later, 'sizes', 'office')).toBe('readOnly')
    expect(commitOf(later, 'sizes', '48:1', 'office', true)).toEqual({ kind: 'none' })
  })

  it('a withdrawn order takes nothing; the totals row takes nothing', () => {
    const gone = sheetRowsOf([{ ...DRAFT, life: 'WITHDRAWN' }], new Set(), false)
    expect(gone.every((row) => !mayType(row, 'what', 'office', false))).toBe(true)
    expect(mayType({ key: 'totals', kind: 'T', order: null, line: null, index: -1 }, 'pieces', 'office', false)).toBe(false)
  })

  // owb-of-wf2 (W4; prototype sheetCell): the office's N row is "Pick a customer…" only — no subject is typed there any more.
  it('the "New order" row: the office types nothing (its customer cell opens the pick); the customer starts a draft from its cells', () => {
    const n = rowOf(rows, NEW_ROW_KEY)
    for (const column of ['what', 'customer', 'wanted', 'pieces'] as const) expect(mayType(n, column, 'office', true)).toBe(false)
    expect(commitOf(n, 'what', '  Winter jackets ', 'office', true)).toEqual({ kind: 'none' })
    expect(mayType(n, 'pieces', 'portal', true)).toBe(true)
    expect(mayType(n, 'what', 'portal', true)).toBe(true)
    expect(mayType(n, 'what', 'portal', false)).toBe(false)
    expect(commitOf(n, 'what', '  Winter jackets ', 'portal', true)).toEqual({ kind: 'new', seed: { column: 'what', value: 'Winter jackets' } })
    expect(commitOf(n, 'what', '   ', 'portal', true)).toEqual({ kind: 'none' })
  })

  it('a typed value: pieces a whole number ≥ 1 (a sum may make it), a day in any of three forms; the same value again sends nothing', () => {
    const c = rowOf(rows, 'REQUEST:r1/L1')
    expect(commitOf(c, 'pieces', '=4+2', 'office', true)).toEqual({ kind: 'commit', commit: { orderKey: DRAFT.key, lineKey: 'REQUEST:r1/L1', column: 'pieces', value: '6' } })
    expect(commitOf(c, 'pieces', '0', 'office', true)).toEqual({ kind: 'refused', why: 'pieces' })
    expect(commitOf(c, 'pieces', '5', 'office', true)).toEqual({ kind: 'none' })
    const p = rowOf(rows, DRAFT.key)
    expect(commitOf(p, 'wanted', '3/1/2027', 'office', true)).toEqual({ kind: 'commit', commit: { orderKey: DRAFT.key, lineKey: null, column: 'wanted', value: '2027-01-03' } })
    expect(commitOf(p, 'wanted', '31/02/2027', 'office', true)).toEqual({ kind: 'refused', why: 'day' })
  })
})

describe('owb-of3 step 1 — sums, days, asks, totals, groups, doors', () => {
  it('a number cell takes a sum; anything else is not a number', () => {
    expect(sumOf('=500+20')).toBe(520)
    expect(sumOf('3*150')).toBe(450)
    expect(sumOf('(2+3)*4')).toBe(20)
    expect(sumOf('2+')).toBeNull()
    expect(sumOf('=B2*3')).toBeNull()
    expect(sumOf('1/0')).toBeNull()
    expect(piecesOf('2.5')).toBeNull()
    expect(piecesOf('=3*2')).toBe(6)
    expect(dayOf('2027-01-03')).toBe('2027-01-03')
    expect(dayOf('')).toBe('')
    expect(dayOf('tomorrow')).toBeNull()
  })

  it('the customer’s ask stands beside the official value of its column only', () => {
    const rows = sheetRowsOf([CONFIRMED_ASKED], new Set(), false)
    const c = rowOf(rows, 'ORDER:o1/L1')
    expect(askOf(c, 'pieces')).toMatchObject({ requestId: 'cr1', to: '7' })
    expect(askOf(c, 'sizes')).toBeNull()
    expect(askOf(rowOf(rows, CONFIRMED_ASKED.key), 'pieces')).toBeNull()
  })

  it('the totals: every order on screen, or the selected ones', () => {
    expect(totalsOf(SHEET_ORDERS, new Set())).toEqual({ orders: 4, lines: 6, pieces: 8 + 5 + 5 + 9, selected: false })
    expect(totalsOf(SHEET_ORDERS, new Set([IN_PRODUCTION.key]))).toEqual({ orders: 1, lines: 2, pieces: 9, selected: true })
  })

  it('the strip: neighbouring columns of one group are one band', () => {
    expect(groupsOf(['what', 'customer', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act']).map((band) => `${band.group}:${band.columns.length}`)).toEqual(['order:4', 'production:1', 'news:1', 'product:4', 'act:1'])
  })

  it('Details: two chips, then the rest counted', () => {
    const own = ['A', 'B', 'C', 'D'].map((name, index) => ({ columnId: `c${index}`, name, kind: 'TEXT' as const, value: `v${index}` }))
    const out = detailsOf([...own, { columnId: 'c9', name: 'Empty', kind: 'TEXT', value: null }])
    expect(out.shown.map((value) => value.name)).toEqual(['A', 'B'])
    expect(out.more.map((value) => value.name)).toEqual(['C', 'D'])
  })

  it('the act: Confirm on a draft or Sent row the office may confirm, else Open; the customer withdraws or asks to cancel', () => {
    expect(mainActOf(SENT_TEXT, 'office')).toEqual({ act: 'confirm', primary: true })
    expect(mainActOf({ ...SENT_TEXT, may: { ...SENT_TEXT.may, confirm: false } }, 'office')).toEqual({ act: 'open', primary: false })
    expect(mainActOf(IN_PRODUCTION, 'office')).toEqual({ act: 'open', primary: false })
    expect(sideActOf(DRAFT, 'office')).toBeNull()
    expect(sideActOf({ ...DRAFT, may: { ...DRAFT.may, withdraw: true } }, 'portal')).toBe('withdraw')
    expect(sideActOf({ ...CONFIRMED_ASKED, may: { ...CONFIRMED_ASKED.may, askCancel: true } }, 'portal')).toBe('askCancel')
  })

  it('a door’s target is the act and the order’s key (a key may hold a colon)', () => {
    expect(targetOf('picture', 'ORDER:o1')).toBe('picture:ORDER:o1')
    expect(parseTarget('picture:ORDER:o1')).toEqual({ act: 'picture', key: 'ORDER:o1' })
  })

  it('the office’s department of an order in production comes from its stage; none before or after', () => {
    expect(departmentNoOf(IN_PRODUCTION)).toBe(4)
    expect(departmentNoOf(CONFIRMED_ASKED)).toBeNull()
  })

  it('a phone room (under 640 px) draws cards, never the grid', () => {
    expect(isPhoneRoom(375)).toBe(true)
    expect(isPhoneRoom(639)).toBe(true)
    expect(isPhoneRoom(640)).toBe(false)
    expect(isPhoneRoom(0)).toBe(false)
  })
})

describe('owb-of3 step 1 — the keys live in ONE information icon', () => {
  it('the sheet names its keys once, in the footer’s ⓘ; no key hint anywhere else in the part', () => {
    const sheet = readFileSync(new URL('./view/OrdersSheet.tsx', import.meta.url), 'utf8')
    const cells = readFileSync(new URL('./view/SheetCells.tsx', import.meta.url), 'utf8')
    const cards = readFileSync(new URL('./view/SheetCards.tsx', import.meta.url), 'utf8')
    expect(sheet.match(/<ListKeysInfo\b/g)).toHaveLength(1)
    for (const source of [sheet, cells, cards]) expect(source).not.toMatch(/<Kbd\b/)
    expect(cells).not.toMatch(/ListKeysInfo/)
    expect(cards).not.toMatch(/ListKeysInfo/)
    expect(SHEET_KEYS.map((entry) => entry.id)).toEqual(['arrows', 'enter', 'tab', 'esc', 'select', 'range'])
  })

  it('every key of the ⓘ has its words in both languages', () => {
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/orders-sheet.json`, import.meta.url), 'utf8')) as { part: { keys: Record<string, string> } }
      for (const entry of SHEET_KEYS) expect(typeof words.part.keys[entry.id]).toBe('string')
    }
  })
})

// ── owb-of-lm24 (S1's asks; prototype ui.js deptBar, sheet.js sheetIdentity, oplus.js ocardHTML) ─────────────────────────────────────
describe('owb-of-lm24 — the sheet\u2019s optional departments, line pictures and the phone card', () => {
  const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
  const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
  const noop = () => undefined
  const ctx = (kind: 'office' | 'portal'): SheetContext => ({ kind, withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop })
  const draw = (element: ReactElement, reader: 'office' | 'outside' = 'office') => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader }, element)))
  const pRow = (of: OrdersSheetOrder, kind: 'office' | 'portal' = 'office') => draw(createElement(IdentityCell, { data: { key: of.key, kind: 'P', order: of, line: null, index: -1 }, context: ctx(kind) } as never))
  const cRow = (of: OrdersSheetOrder) => draw(createElement(IdentityCell, { data: { key: of.lines[0]!.key, kind: 'C', order: of, line: of.lines[0]!, index: 0 }, context: ctx('portal') } as never))

  it('departments → the small dot strip after the number: one bar per department in its tone, done · here now · to come in words', () => {
    const html = pRow({ ...IN_PRODUCTION, departments: [{ no: 1, state: 'done' }, { no: 2, state: 'done' }, { no: 4, state: 'now' }, { no: 5, state: 'later' }, { no: 12, state: 'later' }] })
    expect(html).toContain('class="fw-osh-dots" role="img"')
    expect(html.match(/<i class="fw-dept-tone-/g)).toHaveLength(5)
    expect(html).toContain('<i class="fw-dept-tone-cyan" data-state="now">')
    expect(html).toContain('<i class="fw-dept-tone-slate" data-state="later">') // a department the table does not know: slate, "Department 12"
    expect(html).toContain('aria-label="The route: 5 steps: Pattern done · Cutting done · Stitching here now · Quality to come · Department 12 to come"')
    expect(html).toContain('--fw-osh-dn:5')
    expect(html).not.toContain('fw-dept-chip') // the strip replaces the office's chip
    expect(html.indexOf('fw-osh-number')).toBeLessThan(html.indexOf('fw-osh-dots'))
  })

  // owb-of-wf2 (W5): both doors pass the departments now; the office's old department chip went with the fallback.
  it('no departments passed, or an empty list: no strip and no chip, in either door', () => {
    for (const kind of ['office', 'portal'] as const) {
      expect(pRow(IN_PRODUCTION, kind)).not.toMatch(/fw-dept-chip|fw-osh-dots/)
      expect(pRow({ ...IN_PRODUCTION, departments: [] }, kind)).not.toMatch(/fw-dept-chip|fw-osh-dots/)
    }
  })

  it('a line\u2019s picture → its small picture after the C; null or missing: the row exactly as before', () => {
    const withPicture = order('ORDER:p1', { lines: [line('ORDER:p1', 1, { picture: { url: '/api/local-files?token=t1' } })] })
    const html = cRow(withPicture)
    expect(html).toContain('<span class="fw-osh-linepic"><img src="/api/local-files?token=t1" alt="The picture of piece 1" loading="lazy"/></span>')
    expect(html.indexOf('>C<')).toBeLessThan(html.indexOf('fw-osh-linepic'))
    expect(html.indexOf('fw-osh-linepic')).toBeLessThan(html.indexOf('Piece 1 of 1'))
    const today = cRow(order('ORDER:p1'))
    expect(today).not.toContain('fw-osh-linepic')
    expect(cRow(order('ORDER:p1', { lines: [line('ORDER:p1', 1, { picture: null })] }))).toBe(today)
    const italian = JSON.parse(readFileSync(new URL('../../../messages/it/orders-sheet.json', import.meta.url), 'utf8')) as { part: { line: Record<string, string> } }
    expect(italian.part.line['picture']).toBe('L\u2019immagine del pezzo {seq}')
    const css = readFileSync(new URL('./orders-sheet.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-osh-linepic \{[^}]*width: 30px;[^}]*height: 30px;/)
  })

  it('the phone card: picture 64 px with the camera; the customer reads the number, then "subject · n pieces"; the office as before; the dots', () => {
    const cards = (kind: 'office' | 'portal', orders: readonly OrdersSheetOrder[]) => draw(createElement(SheetCards, { orders, kind, t, locale: 'en', onOpen: noop, department: (no: number) => depts.get(no) ?? null }), kind === 'portal' ? 'outside' : 'office')
    const portal = cards('portal', [{ ...CONFIRMED_ASKED, number: 'Your order 12', departments: [{ no: 1, state: 'now' }, { no: 2, state: 'later' }] }])
    expect(portal).toContain('<span class="fw-osh-strong">Your order 12</span><span class="fw-osh-muted">Team suits · 5 pieces</span>')
    expect(portal).toContain('class="fw-osh-dots" role="img"')
    expect(portal).toContain('class="lucide lucide-camera fw-osh-cam"')
    expect(portal).toContain('width="14"')
    const office = cards('office', [CONFIRMED_ASKED])
    expect(office).toContain('<span class="fw-osh-strong">SO-2026-0101 · Team suits</span><span class="fw-osh-muted">Alpha Racing · 5 pieces</span>')
    expect(office).not.toContain('fw-osh-dots')
    const css = readFileSync(new URL('./orders-sheet.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-osh-card .fw-rpic-phone {\n  --fw-rpic-size: 64px;\n}')
    expect(css).toMatch(/\.fw-osh-card \.fw-osh-cam \{[^}]*top: -7px;[^}]*background: var\(--nds-primary\);/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})
// ── end owb-of-lm24

// ── owb-of-lm26 (lead 88 after S1's #2249; prototype sheet.js sheetIdentity: a row draws only the parts it can use) ─────────────────
describe('owb-of-lm26 — a request row written like an e-mail: no tick box, no chevron, no picture to choose', () => {
  const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
  const noop = () => undefined
  const ctx: SheetContext = { kind: 'portal', withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: () => null, onToggle: noop, onOpen: noop, onNewOrder: noop }
  const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader: 'outside' }, element)))
  const pRow = (of: OrdersSheetOrder) => draw(createElement(IdentityCell, { data: { key: of.key, kind: 'P', order: of, line: null, index: -1 }, context: ctx } as never))
  const REQUEST_ROW: OrdersSheetOrder = order('inquiry:inq-7', {
    record: { kind: 'REQUEST', id: 'inquiry:inq-7', version: 0 },
    number: 'Your request 7',
    life: 'SENT',
    may: { open: true, send: false, deleteDraft: false, withdraw: false, askCancel: false, editLines: null, pick: false, picture: false },
    lines: [],
  })

  it('the request row: P, its picture shown (not a button), its number as the door — no chevron, no camera, no "choose another"', () => {
    const html = pRow(REQUEST_ROW)
    expect(html).not.toContain('fw-osh-chev"')
    expect(html).toContain('<span class="fw-osh-chev-gap" aria-hidden="true"></span>')
    expect(html).not.toContain('fw-osh-cam')
    expect(html).not.toMatch(/choose another|<button[^>]*data-picture/i)
    expect(html).toContain('>Your request 7</button>')
    expect(html.indexOf('fw-osh-chev-gap')).toBeLessThan(html.indexOf('>P<'))
  })

  it('every other P row as before: the chevron, the picture button with its camera and words; a row with no pieces has no chevron', () => {
    const before = pRow(CONFIRMED_ASKED)
    expect(before).toContain('class="fw-osh-chev"')
    expect(before).toContain('fw-osh-cam')
    expect(before).toContain(': choose another</span>')
    expect(before).not.toContain('fw-osh-chev-gap')
    const empty = pRow({ ...DRAFT, lines: [] })
    expect(empty).toContain('fw-osh-chev-gap')
    expect(empty).toContain('fw-osh-cam') // the draft may still change its picture
  })

  it('the tick box: every P row unless its door says no (may.pick false); never a C row', () => {
    const row = (of: OrdersSheetOrder, kind: 'P' | 'C' = 'P'): SheetRow => ({ key: of.key, kind, order: of, line: kind === 'C' ? (of.lines[0] ?? null) : null, index: kind === 'C' ? 0 : -1 }) as SheetRow
    expect(pickable(row(CONFIRMED_ASKED))).toBe(true)
    expect(pickable(row(DRAFT))).toBe(true)
    expect(pickable(row(REQUEST_ROW))).toBe(false)
    expect(pickable(row(DRAFT, 'C'))).toBe(false)
    expect(pickable(undefined)).toBe(false)
    const sheet = readFileSync(new URL('./view/OrdersSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain('checkboxes: (params: { data?: SheetRow }) => pickable(params.data),')
    expect(sheet).toContain('isRowSelectable: (node: IRowNode<SheetRow>) => pickable(node.data),')
  })

  it('the phone card of the request: its picture without the camera', () => {
    const html = draw(createElement(SheetCards, { orders: [REQUEST_ROW], kind: 'portal', t, locale: 'en', onOpen: noop }))
    expect(html).not.toContain('fw-osh-cam')
    expect(html).toContain('<span class="fw-osh-strong">Your request 7</span>')
  })
})
// ── end owb-of-lm26

// ── owb-of-wf2 (walk fix W4, W5; prototype sheet.js sheetCell + sheetIdentity, core.js canEditOrder) ─────────────────────────────────
describe('owb-of-wf2 — the office\u2019s N row and the P row\u2019s "+"', () => {
  const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
  const noop = () => undefined
  const ctx = (kind: 'office' | 'portal'): SheetContext => ({ kind, withNew: true, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: () => null, onToggle: noop, onOpen: noop, onNewOrder: noop })
  const draw = (element: ReactElement, reader: 'office' | 'outside' = 'office') => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture']) }, createElement(ReaderProvider, { reader }, element)))
  const nCell = (kind: 'office' | 'portal', column: 'what' | 'customer') => draw(createElement(ValueCell, { data: { key: NEW_ROW_KEY, kind: 'N', order: null, line: null, index: -1 }, context: ctx(kind), sheetColumn: column } as never), kind === 'portal' ? 'outside' : 'office')
  const pRow = (of: OrdersSheetOrder, kind: 'office' | 'portal' = 'office') => draw(createElement(IdentityCell, { data: { key: of.key, kind: 'P', order: of, line: null, index: -1 }, context: ctx(kind) } as never), kind === 'portal' ? 'outside' : 'office')

  it('W4: the office\u2019s N row says "Pick a customer…" only — no "Type a subject…"; the customer\u2019s still says "Type to start an order…"', () => {
    expect(nCell('office', 'customer')).toContain('Pick a customer…')
    expect(nCell('office', 'what')).toBe('')
    expect(nCell('office', 'what')).not.toContain('Type a subject')
    expect(nCell('portal', 'what')).toContain('Type to start an order…')
    const words = JSON.parse(readFileSync(new URL('../../../messages/en/orders-sheet.json', import.meta.url), 'utf8')) as { part: { newRow: Record<string, string> } }
    expect(words.part.newRow['subject']).toBeUndefined()
  })

  it('W5: "+" on the office\u2019s draft and confirmed order (draft page · Lines tab), held on a Sent order it may confirm; the customer\u2019s on its draft only', () => {
    expect(addLineOf(DRAFT, 'office')).toBe('go')
    expect(addLineOf(CONFIRMED_ASKED, 'office')).toBe('go')
    expect(addLineOf(SENT_TEXT, 'office')).toBe('held')
    expect(addLineOf({ ...SENT_TEXT, may: { ...SENT_TEXT.may, confirm: false } }, 'office')).toBeNull()
    expect(addLineOf(IN_PRODUCTION, 'office')).toBeNull()
    expect(addLineOf({ ...DRAFT, life: 'WITHDRAWN' }, 'office')).toBeNull()
    expect(addLineOf(DRAFT, 'portal')).toBe('go')
    expect(addLineOf(SENT_TEXT, 'portal')).toBeNull()
    expect(addLineOf(CONFIRMED_ASKED, 'portal')).toBeNull()
  })

  it('W5: the P row draws the "+" after the dots — a door on a confirmed order, held with why on a Sent order, none in production', () => {
    const confirmed = pRow({ ...CONFIRMED_ASKED, departments: [{ no: 1, state: 'later' }, { no: 2, state: 'later' }] })
    expect(confirmed).toContain('aria-label="Add a piece to SO-2026-0101"')
    expect(confirmed.indexOf('fw-osh-dots')).toBeLessThan(confirmed.indexOf('Add a piece to'))
    expect(confirmed).not.toContain('aria-disabled')
    const sent = pRow(SENT_TEXT)
    expect(sent).toContain('aria-label="Add a piece to RQ-0042"')
    expect(sent).toContain('aria-disabled="true"')
    expect(sent).toContain('aria-description="Confirm the order first: then a piece is added on the order"')
    expect(pRow(IN_PRODUCTION)).not.toContain('Add a piece to')
    expect(pRow(SENT_TEXT, 'portal')).not.toContain('Add a piece to')
  })
})
// ── end owb-of-wf2
