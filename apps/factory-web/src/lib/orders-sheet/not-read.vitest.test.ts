import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider, ReaderProvider } from '../i18n/provider'
import { fixedDepartments } from '../department/model'
import { departmentWordsFor } from '../department/words'
import { textOf } from '../record-thread/parts/testing'
import { line, order } from './fixtures'
import type { OrdersSheetOrder, SheetChip } from './model'
import { isUnreadRow, markOfferedOf, markPlanOf, parseTarget, type SheetRow } from './rows'
import { SheetCards } from './view/SheetCards'
import { actColumnOf, IdentityCell, ValueCell, type SheetContext } from './view/SheetCells'

/**
 * N15, N32, N14 (owner round 2026-12-17, Session 3 PR 2; the Owner: "highlight what i have not read … like a mail"; pictures 10, 12, 13) — the
 * ONE sheet part of both doors: an order with something new is bold with a dot, on its own row only; the message's first words stand under
 * the subject of the order's row, never a piece's; "N for you" first; the mark in the ⋯. Made-up data.
 */

const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
const depts = new Map(fixedDepartments(departmentWordsFor('en')).map((dept) => [dept.no, dept]))
const noop = () => undefined
const ctx = (kind: 'office' | 'portal'): SheetContext => ({ kind, withNew: false, shut: new Set(), totals: { orders: 0, lines: 0, pieces: 0, selected: false }, t, locale: 'en', department: (no) => depts.get(no) ?? null, onToggle: noop, onOpen: noop, onNewOrder: noop })
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader: 'office' }, element)))
const SNIPPET = 'Made-up: 12 jackets with the yellow piping.'
const NEWS: OrdersSheetOrder = order('ORDER:o1', { number: 'SO-2026-0101', subject: 'Team suits', unread: true, snippet: SNIPPET, lines: [line('ORDER:o1', 1)] })
const READ: OrdersSheetOrder = { ...NEWS, unread: false }
const rowP = (of: OrdersSheetOrder): SheetRow => ({ key: of.key, kind: 'P', order: of, line: null, index: -1 }) as unknown as SheetRow
const rowC = (of: OrdersSheetOrder): SheetRow => ({ key: of.lines[0]!.key, kind: 'C', order: of, line: of.lines[0]!, index: 0 }) as unknown as SheetRow
const cell = (row: SheetRow, column: string) => draw(createElement(ValueCell, { data: row, context: ctx('office'), sheetColumn: column } as never))
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('N15: what is bold', () => {
  it('the order’s own row while something is new; never its pieces, a read order, the totals or an empty row', () => {
    expect(isUnreadRow(rowP(NEWS))).toBe(true)
    expect(isUnreadRow(rowC(NEWS))).toBe(false)
    expect(isUnreadRow(rowP(READ))).toBe(false)
    expect(isUnreadRow(rowP({ ...NEWS, unread: undefined } as never))).toBe(false)
    expect(isUnreadRow(undefined)).toBe(false)
    // the grid's rule reads the row again at every change (a class from getRowClass would stay)
    expect(source('./view/OrdersSheet.tsx')).toContain("'is-unread': (params: { data?: SheetRow }) => isUnreadRow(params.data)")
  })
  it('a dot before the number, said in words; none on a read row', () => {
    const html = draw(createElement(IdentityCell, { data: rowP(NEWS), context: ctx('office') } as never))
    expect(html).toContain('class="fw-osh-undot"')
    expect(textOf(html)).toContain('Something new: not read yet')
    expect(draw(createElement(IdentityCell, { data: rowP(READ), context: ctx('office') } as never))).not.toContain('fw-osh-undot')
  })
  it('the phone’s card too: the dot, the tint, the message’s words, "2 for you"; an ordinary chip stays off it', () => {
    const chips: SheetChip[] = [{ tone: 'warning', icon: 'hourglass', mark: 'you', words: '2 for you', door: null }, { tone: 'info', icon: 'plus', mark: 'news', words: 'New order', door: null }, { tone: 'neutral', icon: 'x', words: 'Not here', door: null }]
    const html = draw(createElement(SheetCards, { orders: [{ ...NEWS, chips }, { ...READ, key: 'ORDER:o2' }], kind: 'office', t, locale: 'en', onOpen: noop, department: () => null } as never))
    expect(html.match(/class="fw-osh-card is-unread"/g)).toHaveLength(1)
    const text = textOf(html)
    for (const words of [SNIPPET, '2 for you', 'New order']) expect(text).toContain(words)
    expect(text).not.toContain('Not here')
  })
})

describe('N32: the message’s first words', () => {
  it('a grey second line under the subject of the order’s row; a piece’s row never has it; none: one line as before', () => {
    expect(cell(rowP(NEWS), 'what')).toContain(`<span class="fw-osh-snip fw-osh-ell" title="${SNIPPET}">${SNIPPET}</span>`)
    expect(cell(rowP(NEWS), 'what')).toContain('class="fw-osh-two"')
    expect(cell(rowC(NEWS), 'what')).not.toContain('fw-osh-snip')
    expect(cell(rowP({ ...NEWS, snippet: null }), 'what')).not.toMatch(/fw-osh-snip|fw-osh-two/)
  })
})

describe('N15: the marks', () => {
  it('"Mark as read" on a bold row, "Mark as not read" on any other; none where the door gives no mark (a draft nobody sent)', () => {
    const may = { ...NEWS.may, mark: true }
    expect(markOfferedOf({ may, unread: true })).toBe('read')
    expect(markOfferedOf({ may, unread: false })).toBe('unread')
    expect(markOfferedOf({ may: NEWS.may, unread: true })).toBeNull()
  })
  it('the row’s ⋯ on both doors opens `mark:<row>`; a piece and a row with nothing in it have none', () => {
    for (const kind of ['office', 'portal'] as const) {
      const onOpen = vi.fn()
      const params = (actColumnOf(kind, t, onOpen) as unknown as { cellRendererParams: { items: (row: SheetRow) => { id: string; label: string; onSelect: () => void }[] } }).cellRendererParams
      const items = params.items(rowP({ ...NEWS, may: { ...NEWS.may, mark: true } }))
      expect(items[0]).toMatchObject({ id: 'mark', label: 'Mark as read' })
      items[0]!.onSelect()
      expect(onOpen).toHaveBeenCalledWith('mark:ORDER:o1')
      expect(parseTarget('mark:ORDER:o1')).toEqual({ act: 'mark', key: 'ORDER:o1' })
      expect(params.items(rowC({ ...NEWS, may: { ...NEWS.may, mark: true } }))).toEqual([])
      expect(params.items(rowP(READ)).filter((item) => item.id === 'mark')).toEqual([])
    }
  })
  it('the bulk band: "read" takes the ticked bold rows, "not read" the ticked others', () => {
    const may = { ...NEWS.may, mark: true }
    const rows = [{ key: 'a', may, unread: true }, { key: 'b', may, unread: false }, { key: 'c', may: NEWS.may, unread: true }, { key: 'd', may, unread: true }]
    expect(markPlanOf(rows, ['a', 'b', 'c'], false)).toEqual(['a'])
    expect(markPlanOf(rows, ['a', 'b', 'c'], true)).toEqual(['b'])
  })
})
