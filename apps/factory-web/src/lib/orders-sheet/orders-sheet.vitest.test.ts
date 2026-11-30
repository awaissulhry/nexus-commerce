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
import { ChipButton, IdentityCell, ValueCell, type SheetContext } from './view/SheetCells'
import { pickedColumnsOf, pickedOfPreferences, preferencesOfPicked } from './columns'
import { SheetCards } from './view/SheetCards'
import {
  NEW_ROW_KEY,
  SHEET_KEYS,
  TYPEABLE,
  addLineOf,
  askCellsOf,
  onePieceCellOf,
  sizesFromText,
  workNowOf,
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

  // owb-of-wf5 (moved: was 'a Sent order reads only in the office and says "Confirm it first"'): the Owner 2026-11-30 "Follow the design"
  // (prototype core.js:496 canEditOrder, sheet.js `can`) — the office with orders.manage (the server's editLines DRAFT on a SENT row) types
  // its cells as a draft's; without the right they read only, and the tip says why ("readOnly") — never "Confirm it first", no lock mark.
  it('a Sent order takes the office’s typing as a draft’s with the right; without it the cells read only', () => {
    const managed = sheetRowsOf([{ ...SENT_TEXT, may: { ...SENT_TEXT.may, editLines: 'DRAFT' as const } }], new Set(), true)
    const mp = rowOf(managed, SENT_TEXT.key)
    const mc = rowOf(managed, 'REQUEST:r2/L1')
    expect(mayType(mp, 'what', 'office', true)).toBe(true)
    expect(mayType(mp, 'wanted', 'office', true)).toBe(true)
    for (const column of ['what', 'material', 'sizes', 'pieces'] as const) expect(mayType(mc, column, 'office', true)).toBe(true)
    expect(heldWhyOf(mc, 'pieces', 'office')).toBeNull()
    expect(commitOf(mc, 'pieces', '9', 'office', true)).toMatchObject({ kind: 'commit', commit: { orderKey: SENT_TEXT.key, column: 'pieces', value: '9' } })
    // the fixture's Sent order without the right (editLines null): read only
    const p = rowOf(rows, SENT_TEXT.key)
    const c = rowOf(rows, 'REQUEST:r2/L1')
    expect(mayType(p, 'what', 'office', true)).toBe(false)
    expect(mayType(c, 'pieces', 'office', true)).toBe(false)
    expect(heldWhyOf(c, 'pieces', 'office')).toBe('readOnly')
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
    // owr-s2-3 (P5; prototype sheet.js:91-92): the "x" where the door may withdraw — a sent order; a draft the portal cannot withdraw: none
    expect(sideActOf(DRAFT, 'portal')).toBeNull()
    expect(sideActOf({ ...SENT_TEXT, may: { ...SENT_TEXT.may, withdraw: true } }, 'portal')).toBe('withdraw')
    expect(sideActOf(SENT_TEXT, 'portal')).toBeNull()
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
    // owr-s2-3 (walk 113/114, pin moved): the camera is a round mark around its icon, the picture ONE button
    expect(portal).toContain('<span class="fw-osh-cam" aria-hidden="true">')
    expect(portal).toContain('lucide-camera')
    expect(portal).toContain('width="14"')
    const office = cards('office', [CONFIRMED_ASKED])
    expect(office).toContain('<span class="fw-osh-strong">SO-2026-0101 · Team suits</span><span class="fw-osh-muted">Alpha Racing · 5 pieces</span>')
    expect(office).not.toContain('fw-osh-dots')
    const css = readFileSync(new URL('./orders-sheet.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-osh-card .fw-rpic-phone {\n  --fw-rpic-size: 64px;\n}')
    expect(css).toMatch(/\.fw-osh-card \.fw-osh-cam \{[^}]*top: -7px;[^}]*width: 22px;/)
    expect(css).toMatch(/\.fw-osh-cam \{[^}]*background: var\(--nds-primary\);/)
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
    // owr-s2-3 (walk 113, pin moved): the picture button's own name says what it does (prototype coverBtn)
    expect(before).toContain('aria-label="The picture of SO-2026-0101: change it"')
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

  // owb-of-wf3 (moved pin; the Owner 2026-11-30 "Follow the design": core.js:496 canEditOrder): was "held on a Sent order it may confirm"
  // ('held', aria-disabled, "Confirm the order first: then a piece is added on the order") — the office's Sent order takes its "+" now.
  it('W5: "+" on the office\u2019s draft, Sent and confirmed order (draft page · Lines tab) it may change; the customer\u2019s on its draft only', () => {
    expect(addLineOf(DRAFT, 'office')).toBe('go')
    expect(addLineOf(CONFIRMED_ASKED, 'office')).toBe('go')
    expect(addLineOf(SENT_TEXT, 'office')).toBe('go')
    expect(addLineOf({ ...SENT_TEXT, may: { ...SENT_TEXT.may, confirm: false } }, 'office')).toBeNull()
    expect(addLineOf(IN_PRODUCTION, 'office')).toBeNull()
    expect(addLineOf({ ...DRAFT, life: 'WITHDRAWN' }, 'office')).toBeNull()
    expect(addLineOf(DRAFT, 'portal')).toBe('go')
    expect(addLineOf(SENT_TEXT, 'portal')).toBeNull()
    expect(addLineOf(CONFIRMED_ASKED, 'portal')).toBeNull()
  })

  // owb-of-wf3 (moved pin): was "held with why on a Sent order" (aria-disabled + aria-description) — an active door now, as on a confirmed one.
  it('W5: the P row draws the "+" after the dots — a door on a confirmed order and on a Sent order, none in production', () => {
    const confirmed = pRow({ ...CONFIRMED_ASKED, departments: [{ no: 1, state: 'later' }, { no: 2, state: 'later' }] })
    expect(confirmed).toContain('aria-label="Add a piece to SO-2026-0101"')
    expect(confirmed.indexOf('fw-osh-dots')).toBeLessThan(confirmed.indexOf('Add a piece to'))
    expect(confirmed).not.toContain('aria-disabled')
    const sent = pRow(SENT_TEXT)
    expect(sent).toContain('aria-label="Add a piece to RQ-0042"')
    expect(sent).toContain('title="Add a piece to RQ-0042"')
    expect(sent).not.toContain('aria-disabled')
    expect(sent).not.toContain('aria-description')
    expect(sent).not.toContain('Confirm the order first')
    // a Sent order this reader may not confirm (no orders.manage over it): no "+" at all
    expect(pRow({ ...SENT_TEXT, may: { ...SENT_TEXT.may, confirm: false } })).not.toContain('Add a piece to')
    expect(pRow(IN_PRODUCTION)).not.toContain('Add a piece to')
    expect(pRow(SENT_TEXT, 'portal')).not.toContain('Add a piece to')
  })
})
// ── end owb-of-wf2

// ── owr-s2-3 (the ONE sheet, both doors; prototype sheet.js:91-92, :128, :161, :165, newsChips; oplus.js coverBtn; portal.js card) ────────
describe('owr-s2-3 — the ONE sheet as the design, in both doors', () => {
  const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
  const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
  const noop = () => undefined
  const ctx = (kind: 'office' | 'portal', totals = { orders: 4, lines: 6, pieces: 27, selected: false }): SheetContext => ({ kind, withNew: false, shut: new Set(), totals, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop })
  const draw = (element: ReactElement, reader: 'office' | 'outside' = 'office') => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader }, element)))
  const reader = (kind: 'office' | 'portal') => (kind === 'portal' ? 'outside' : 'office')
  const pRow = (of: OrdersSheetOrder, kind: 'office' | 'portal') => draw(createElement(IdentityCell, { data: { key: of.key, kind: 'P', order: of, line: null, index: -1 }, context: ctx(kind) } as never), reader(kind))
  const cell = (of: OrdersSheetOrder, column: string, kind: 'office' | 'portal', lineIndex: number | null = null) =>
    draw(createElement(ValueCell, { data: lineIndex === null ? { key: of.key, kind: 'P', order: of, line: null, index: -1 } : { key: of.lines[lineIndex]!.key, kind: 'C', order: of, line: of.lines[lineIndex]!, index: lineIndex }, context: ctx(kind), sheetColumn: column } as never), reader(kind))
  const total = (column: string | null, kind: 'office' | 'portal', selected = false) => {
    const data = { key: 'totals', kind: 'T', order: null, line: null, index: -1 }
    return column === null ? draw(createElement(IdentityCell, { data, context: ctx(kind, { orders: 4, lines: 6, pieces: 27, selected }) } as never)) : draw(createElement(ValueCell, { data, context: ctx(kind, { orders: 4, lines: 6, pieces: 27, selected }), sheetColumn: column } as never))
  }

  // owr-s2-3 (P5, the S2 lead's fix; prototype sheet.js:127 + :91-92): a draft has "+" and its bin in the order cell, both doors; the act
  // cell has the main button, then — the portal only — the "x": Withdraw a sent order, Ask to cancel after Confirm; a draft none (the
  // server has no Withdraw for a draft: its bin deletes it).
  it('P5: the bin on a draft in both doors\' order cell; the portal\'s act cell — Send… on a draft (no "x"), Withdraw on a sent order', () => {
    const portal = pRow(DRAFT, 'portal')
    expect(portal).toContain('aria-label="Add a piece to Draft"')
    expect(portal).toContain('aria-label="Delete this draft (Draft): it was never sent"')
    expect(pRow(DRAFT, 'office')).toContain('aria-label="Delete this draft (Draft): it was never sent"')
    const draftAct = cell({ ...DRAFT, may: { ...DRAFT.may, send: true } }, 'act', 'portal')
    expect(draftAct).toContain('Send…')
    expect(draftAct).not.toContain('Withdraw this order')
    expect(cell({ ...SENT_TEXT, may: { ...SENT_TEXT.may, withdraw: true } }, 'act', 'portal')).toContain('aria-label="Withdraw this order. It is kept under “Withdrawn”."')
    expect(cell({ ...SENT_TEXT, may: { ...SENT_TEXT.may, withdraw: true } }, 'act', 'office')).not.toContain('Withdraw this order')
  })

  it('P5: "As text" is the office\'s word only — the customer\'s line in its own words has no chip', () => {
    expect(cell(DRAFT, 'what', 'office', 1)).toContain('As text')
    expect(cell(DRAFT, 'what', 'portal', 1)).not.toContain('As text')
    expect(cell(DRAFT, 'what', 'portal', 1)).toContain('A rain jacket')
  })

  it('P5: the totals row — "Totals" in the identity, "Totals of n orders" (or of the selected ones) under Subject, the pieces', () => {
    for (const kind of ['office', 'portal'] as const) {
      expect(total(null, kind)).toContain('Totals')
      expect(total(null, kind)).not.toContain('Totals of')
      expect(total('what', kind)).toContain('Totals of 4 orders')
      expect(total('what', kind, true)).toContain('Totals of 4 selected orders')
      expect(total('pieces', kind)).toContain('27')
    }
  })

  it('P14: after Confirm the customer asks in the Sizes cell or the Pieces cell only (a change ask is pieces per size); its ask shows "⌛ new value"', () => {
    expect(TYPEABLE.ASK).toEqual({ P: [], C: ['sizes', 'pieces'] })
    const asking = { ...CONFIRMED_ASKED, may: { ...CONFIRMED_ASKED.may, editLines: 'ASK' as const } }
    const rows = sheetRowsOf([asking], new Set(), false)
    const c = rowOf(rows, 'ORDER:o1/L1')
    expect(['what', 'material', 'sizes', 'pieces'].map((column) => mayType(c, column as never, 'portal', false))).toEqual([false, false, true, true])
    const html = cell(CONFIRMED_ASKED, 'pieces', 'portal', 0)
    expect(html).toContain('aria-label="Asked: 7"')
    expect(html).toContain('<span aria-hidden="true">7</span>')
    expect(html).toContain('title="Asked: 7. It changes only after a yes."')
  })

  it('P13 / P14: the Sizes cell read ONCE for both doors; an ask names every size (a size left out at 0); pieces on one size only', () => {
    expect(sizesFromText('50 × 2 · 52 × 3')).toEqual([{ size: '50', quantity: 2 }, { size: '52', quantity: 3 }])
    expect(sizesFromText('XL x 1, XXL x 2')).toEqual([{ size: 'XL', quantity: 1 }, { size: 'XXL', quantity: 2 }])
    expect(sizesFromText('large')).toBeNull()
    expect(askCellsOf('50 × 2 · 52 × 3', [{ size: '50', quantity: 4 }])).toEqual([{ size: '50', quantity: 4 }, { size: '52', quantity: 0 }])
    expect(askCellsOf('as in my message', [{ size: '50', quantity: 4 }])).toBeNull()
    expect(onePieceCellOf('M × 3', 5)).toEqual({ size: 'M', quantity: 5 })
    expect(onePieceCellOf('S × 1 · M × 2', 5)).toBeNull()
    const office = readFileSync(new URL('../../areas/sales/orders/list/office-sheet/map.ts', import.meta.url), 'utf8')
    expect(office).toContain("import { sizesFromText } from '../../../../../lib/orders-sheet/rows'")
    expect(office).not.toContain('export function sizesFromText')
  })

  it('step 4: the office\'s order in production shows the department its work is in ("4 Stitching"); the customer keeps the life word', () => {
    const working = { ...IN_PRODUCTION, departments: [{ no: 2, state: 'done' as const }, { no: 4, state: 'now' as const }, { no: 5, state: 'later' as const }] }
    expect(workNowOf(working)).toBe(4)
    expect(workNowOf({ ...working, life: 'CONFIRMED' })).toBeNull()
    expect(workNowOf(IN_PRODUCTION)).toBeNull()
    const office = cell(working, 'where', 'office')
    expect(office).toContain('class="fw-dept-chip fw-dept-tone-cyan"')
    expect(office).toContain('data-dept="4"')
    const portal = cell(working, 'where', 'portal')
    expect(portal).not.toContain('fw-dept-chip')
    expect(portal).toContain('data-life="IN_PRODUCTION"')
    expect(cell(IN_PRODUCTION, 'where', 'office')).toContain('data-life="IN_PRODUCTION"') // no step is now: the life word
  })

  it('P15: a chip in a group tone (violet "Remake of …", pink "Designer helps") — a door when it has one, the office cards\' flag look', () => {
    const remake = draw(createElement(ChipButton, { chip: { tone: 'neutral', hue: 'violet', icon: 'undo-2', words: 'Remake of Your order 13', hint: 'Open the order this is a remake of', door: { kind: 'page', target: 'remake:o9' } }, onOpen: noop }))
    expect(remake).toContain('class="fw-oc-flag fw-osh-flagbtn fw-dept-tone-violet"')
    expect(remake).toContain('<button type="button"')
    expect(remake).toContain('Remake of Your order 13')
    const plain = draw(createElement(ChipButton, { chip: { tone: 'neutral', hue: 'pink', icon: 'image', words: 'Designer helps', door: null }, onOpen: noop }))
    expect(plain).toContain('<span class="fw-oc-flag fw-dept-tone-pink"')
    expect(draw(createElement(ChipButton, { chip: { tone: 'warning', icon: 'clock', words: 'Late', door: null }, onOpen: noop }))).toContain('nds-pill warning')
  })

  it('walk 113: the picture is ONE button named "The picture of …: change it", its camera shown under the mouse; never a second "open it large"', () => {
    const html = pRow(CONFIRMED_ASKED, 'office')
    expect(html).toContain('<button type="button" class="fw-osh-pic fw-osh-picbtn" aria-label="The picture of SO-2026-0101: change it" title="Change the picture of the order">')
    expect(html).not.toContain('data-picture')
    const css = readFileSync(new URL('./orders-sheet.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-osh-cam \{[^}]*opacity: 0;/)
    expect(css).toContain('.ag-row:hover .fw-osh-cam,')
    expect(css).toContain('.fw-osh-picbtn:focus-visible .fw-osh-cam,')
  })

  it('walk 114: the phone card — the state and Late, the department bar, then "Promised …" on its own line', () => {
    const html = draw(createElement(SheetCards, { orders: [{ ...CONFIRMED_ASKED, number: 'Your order 14', daysLate: 2, departments: [{ no: 1, state: 'done' }, { no: 2, state: 'later' }] }], kind: 'portal', t, locale: 'en', onOpen: noop, department: (no: number) => depts.get(no) ?? null }), 'outside')
    expect(html.indexOf('fw-osh-card-facts')).toBeLessThan(html.indexOf('fw-osh-dots'))
    expect(html.indexOf('fw-osh-dots')).toBeLessThan(html.indexOf('Promised '))
    expect(html).toContain('nds-pill danger')
  })

  it('walk 33: the selection\'s acts are ONE band under the toolbar — each act counts what it takes, holds with why at 0, Clear at the end', () => {
    const sheet = readFileSync(new URL('./view/OrdersSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain('<div className="fw-osh-bulk" role="region"')
    expect(sheet).toContain("const words = count ? t('part.bulkCount', { words: act.words, count }) : act.words")
    expect(sheet).toContain("heldReason={count === 0 ? t('part.bulkNone') : null}")
    expect(sheet).toContain('{act.ellipsis ? `${words}…` : words}')
    expect(t('part.bulkCount', { words: 'Send the drafts', count: 2 })).toBe('Send the drafts · 2')
  })

  it('P12: "+ New row" puts the cursor in the "New order" row\'s first typed cell and opens it; Customise is ONE rule for both doors', () => {
    const sheet = readFileSync(new URL('./view/OrdersSheet.tsx', import.meta.url), 'utf8')
    expect(sheet).toContain('api.setFocusedCell(0, first)')
    expect(sheet).toContain('api.startEditingCell({ rowIndex: 0, colKey: first })')
    const all = ['what', 'wanted', 'pieces', 'act'] as const
    expect(pickedColumnsOf(null, all)).toEqual(all)
    expect(pickedColumnsOf('["pieces","customer","what"]', all)).toEqual(['pieces', 'what'])
    expect(pickedColumnsOf('not json', all)).toEqual(all)
    const value = preferencesOfPicked(['pieces', 'what'], all)
    expect(value.columnOrder).toEqual(['pieces', 'what', 'wanted', 'act'])
    expect(pickedOfPreferences({ ...value, visibleColumns: [] }, all)).toEqual(all)
    const office = readFileSync(new URL('../../areas/sales/orders/list/office-sheet/columns.ts', import.meta.url), 'utf8')
    expect(office).toContain('pickedColumnsOf(raw, OFFICE_COLUMNS)')
  })

  it('every new word of the part in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/orders-sheet.json`, import.meta.url), 'utf8')) as { part: Record<string, unknown> & { picture: Record<string, string>; totals: Record<string, string>; act: Record<string, string> } }
      expect(typeof words.part.picture['tip']).toBe('string')
      expect(typeof words.part.totals['head']).toBe('string')
      expect(typeof words.part['bulkCount']).toBe('string')
      expect(typeof words.part['bulkNone']).toBe('string')
    }
  })
})
