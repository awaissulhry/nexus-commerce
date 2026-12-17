import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { accountingCanOf } from './accounting/model'
import { ExportFilesView } from './accounting/files/view/ExportFilesView'
import { canAs, TODAY, VALUATION } from './reports/demo/fixtures'
import { addressOf } from './reports/model'
import { ValuationPrintView } from './reports/print/view/ValuationPrintView'

/**
 * owr-gh-s2-nl-finance (glitch hunt 2026-12-07, lead 43's visual review of BASE's crawler shots; the Finance rows with no lane,
 * visual-review/nl-finance.md). What the shots showed at 1440 and 390 px:
 *   V03-P11 Margins — Order cut "SEED-SO-W39-0" for -01 and -02 (two orders read the same); the header "Cost estimated…".
 *   V03-P18 Finance reports — Lot cut "SEED-LOT-LEA…" for LEA-01 and LEA-09; "Cost per …"; a "No value" chip and its words wrapped to
 *           three lines in a two-line row; a zero category or row read "0.00" beside "€ 603".
 *   V03-P12 Supplier invoices › SDI inbox — the Actions cell wrapped: "Open the file" on the header line, "Dismiss…" cut by the border.
 *   V03-P03 Export files with no batch — "No batch named" (a cut sentence) and no way back.
 *   V03-P06 Bank › Their figures vs ours — "1 orders · 1 payments"; the header "Their stat…".
 *   V03-P07 Standard vs actual — with the cost grain 1,300 px of columns on a 1,267 px card: "Standard …", "Estimate at …",
 *           "Nothing to comp…" cut while Variance and Biggest reason sat empty.
 *   V03-P08 / P19 the variance report and the stock valuation on paper — equal column shares broke ids inside ("PROTO-WO-0103- / 2").
 *   V03-P14 a payment's "Where it went" — "Invoice FT-2026- / 00004" beside an empty Action column.
 *   V03-P20 Finance settings — five cards in three columns left a hole beside "Number series".
 * No DOM here (environment node): widths, classes and CSS are pinned in the source; the empty export files and the paper are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` from the first `from` to the next `to`. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const start = text.indexOf(from)
  expect(start).toBeGreaterThanOrEqual(0)
  const block = text.slice(start, text.indexOf(to, start) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-zA-Z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
const sum = (widths: Record<string, number>): number => Object.values(widths).reduce((total, width) => total + width, 0)
/** A table card at 1440 px: 1,312 px between its outer borders (the shots), less its two 1 px borders and the 43 px box column. */
const ROOM_1440 = 1312 - 2 - 43
/** A grid cell's padding, both sides. */
const PADDING = 28

describe('owr-gh-s2-nl-finance — P2: ids that told rows apart are whole again', () => {
  it('Margins: Order holds "SEED-SO-W39-02" (~114 px); the cost headers wrap instead of "Cost estimated…"', () => {
    const view = source('./margins/view/MarginsView.tsx')
    const widths = minWidths(view, "{ colId: 'order'", "cellRenderer: StateCell }")
    expect(widths.order).toBe(156)
    expect(widths.order).toBeGreaterThanOrEqual(114 + PADDING)
    for (const column of ['quotedCost', 'estimateCost', 'actualCost']) expect(view).toMatch(new RegExp(`colId: '${column}'[^\\n]*wrapHeaderText: true, autoHeaderHeight: true`))
  })

  it('Finance reports: Lot holds "SEED-LOT-LEA-01" (~120 px), "Cost per unit" has room, and the columns still fit the card', () => {
    const view = source('./reports/view/ValuationView.tsx')
    const widths = minWidths(view, "colId: 'category'", 'cellRenderer: BasisCell }')
    expect(Object.keys(widths)).toEqual(['category', 'item', 'lot', 'site', 'quantity', 'value', 'unitCost', 'basis'])
    expect(widths.lot).toBe(160)
    expect(widths.lot).toBeGreaterThanOrEqual(120 + PADDING)
    expect(widths.unitCost).toBe(136)
    expect(widths.basis).toBe(240)
    expect(sum(widths)).toBeLessThanOrEqual(ROOM_1440)
  })

  it('SDI inbox: the two buttons stay on one line in an Actions column that holds them', () => {
    const view = source('./payables/inbox/view/SdiInboxSection.tsx')
    // N12 (2026-12-17): the design system's actions column — one line, pinned right, as wide as its buttons (it measures them).
    expect(view).toContain('actionsColumn<InboxItem>({')
    for (const verb of ["id: 'file'", "id: 'reopen'", "id: 'dismiss'"]) expect(view).toContain(verb)
    expect(view).not.toContain("colId: 'actions'")
    const widths = minWidths(view, "colId: 'received'", 'actionsColumn<InboxItem>({')
    // The data columns leave the buttons their room: "Open the file" (~121 px with its icon) + the gap + "Dismiss…" (~82 px) + the padding.
    expect(sum(widths) + 121 + 8 + 82 + PADDING).toBeLessThanOrEqual(ROOM_1440)
  })
})

describe('owr-gh-s2-nl-finance — P3', () => {
  it('Finance reports: the chip and the basis words share one line, the words end in "…" with the whole sentence as the title', () => {
    const view = source('./reports/view/ValuationView.tsx')
    expect(view).toContain('<span className="fw-frv-line">')
    expect(view).toContain('<span className="fw-frv-ellipsis" title={words}>{words}</span>')
    const css = source('./reports/reports.css')
    expect(css).toMatch(/\.fw-frv-line \{\n {2}display: flex;\n {2}flex-wrap: nowrap;/)
    expect(css).toMatch(/\.fw-frv-line > \.fw-frv-ellipsis \{\n {2}flex: 0 1 auto;\n {2}min-width: 0;/)
    // A row or a category with no currency of its own takes the report's.
    expect(view).toContain('moneyText(entry.value ?? null, entry.currency ?? valuation.currency, locale)')
    expect(view).toContain('moneyText(data.value ?? null, data.currency ?? context.currency ?? null, locale)')
  })

  it('the stock valuation on paper: a category and a row with no currency say "€ 0", never "0.00"; the Item column takes its room', () => {
    const valuation = {
      ...VALUATION,
      rows: VALUATION.rows.map((row) => (row.valued === 'NONE' ? { ...row, currency: null } : row)),
      categories: VALUATION.categories.map((entry) => (entry.category === 'TRIMS' ? { ...entry, rows: 0, value: 0, currency: null } : entry)),
    }
    const page = textOf(render(createElement(ValuationPrintView, { model: { person: 'Demo Person', company: 'Demo Company', can: canAs('finance'), address: addressOf(null), today: TODAY, valuation: { value: valuation, problem: null }, readAt: '2026-10-30T08:39:00.000Z' } })))
    expect(page).toContain('Trims 0 € 0')
    expect(page).not.toMatch(/(^|\s)0\.00(\s|$)/)
    const print = source('./reports/print/view/ValuationPrintView.tsx')
    expect(print).toContain("const ITEM_WIDTHS_COST: readonly string[] = ['27%', '14%', '6%', '11%', '10%', '10%', '22%']")
    expect(print).toContain("const ITEM_WIDTHS: readonly string[] = ['34%', '18%', '8%', '14%', '26%']")
    expect(print).toContain('widths={cost ? ITEM_WIDTHS_COST : ITEM_WIDTHS}')
  })

  it('Export files with no batch: "No batch chosen" and the way back to the exports (en + it)', () => {
    const model = { can: accountingCanOf(['accounting.view']), ids: [], batches: {}, problem: null, prefix: '/w/DEMO' }
    const en = render(createElement(ExportFilesView, { model }), 'en')
    expect(textOf(en)).toContain('No batch chosen')
    expect(textOf(en)).toContain('Back to the exports')
    expect(en).toContain('href="/w/DEMO/finance/accounting"')
    const italian = textOf(render(createElement(ExportFilesView, { model }), 'it'))
    expect(italian).toContain('Nessuna esportazione scelta')
    expect(italian).toContain('Torna alle esportazioni')
    expect(at(words('en', 'finance-accounting'), 'files.none.title')).toBe('No batch chosen')
    expect(at(words('it', 'finance-accounting'), 'files.none.title')).toBe('Nessuna esportazione scelta')
    expect(source('./accounting/files/ExportFiles.tsx')).toContain("const prefix = usePathname().replace(/\\/finance\\/accounting\\/files\\/?$/, '')")
  })

  it('Bank › Their figures vs ours: each count in its own number, and "Their statement" has room', () => {
    for (const [locale, one, many] of [
      ['en', '1 order · 1 payment', '2 orders · 3 payments'],
      ['it', '1 ordine · 1 pagamento', '2 ordini · 3 pagamenti'],
    ] as const) {
      const t = createTranslator(locale, messagesFor(locale, ['finance-bank'])['finance-bank']!)
      const listed = (orders: number, payments: number) => t('figures.listed', { orders: t('figures.listedOrders', { count: orders }), payments: t('figures.listedPayments', { count: payments }) })
      expect(listed(1, 1)).toBe(one)
      expect(listed(2, 3)).toBe(many)
    }
    const view = source('./bank/view/FiguresSection.tsx')
    expect(view).toContain("t('figures.listed', { orders: t('figures.listedOrders', { count: data.theirs.orders }), payments: t('figures.listedPayments', { count: data.theirs.payments }) })")
    const widths = minWidths(view, "colId: 'customer'", 'cellRenderer: FileCell }')
    expect(widths.file).toBe(150)
    expect(sum(widths)).toBeLessThanOrEqual(ROOM_1440)
  })

  it('Standard vs actual: with the cost grain the columns fit the card, "Compared with" holds its words, the money headers wrap', () => {
    const view = source('./costing/view/CostingView.tsx')
    const widths = minWidths(view, 'owr-gh-s2-nl-finance (V03-P07)', 'cellRenderer: StateCell }')
    expect(Object.keys(widths)).toEqual(['workOrder', 'pieces', 'basis', 'standard', 'estimate', 'actual', 'variance', 'reason', 'state'])
    expect(sum(widths)).toBeLessThanOrEqual(ROOM_1440)
    // "Nothing to compare with yet" and "Provisional (method not decided)" are ~176 px (the sales shot).
    expect(widths.basis).toBeGreaterThanOrEqual(176 + PADDING)
    for (const column of ['standard', 'estimate', 'actual', 'reason']) expect(view).toMatch(new RegExp(`colId: '${column}', headerName: t\\('col\\.${column}'\\)[^\\n]*wrapHeaderText: true, autoHeaderHeight: true`))
  })

  it('the variance report on paper: the work order takes the room its number and style code need', () => {
    const print = source('./costing/print/view/CostingPrintView.tsx')
    const shares = (name: string): number[] => {
      const line = print.split('\n').find((entry) => entry.startsWith(`const ${name}: readonly string[] = [`))
      expect(line).toBeDefined()
      return [...(line ?? '').matchAll(/'(\d+)%'/g)].map((match) => Number(match[1]))
    }
    const cost = shares('REPORT_WIDTHS_COST')
    expect(cost).toHaveLength(10)
    expect(cost.reduce((total, share) => total + share, 0)).toBe(100)
    // 17 % of the 1,314 px sheet ≈ 223 px for "PROTO-WO-0103-2 · ST-0009" (~180 px).
    expect(cost[0]).toBe(17)
    const plain = shares('REPORT_WIDTHS')
    expect(plain).toHaveLength(5)
    expect(plain.reduce((total, share) => total + share, 0)).toBe(100)
    expect(print).toContain('widths={cost ? REPORT_WIDTHS_COST : REPORT_WIDTHS}')
  })

  it('a payment\'s "Where it went": the placement takes the room its invoice number needs', () => {
    expect(source('./payments/record/view/PaymentRecordView.tsx')).toContain("widths={model.can.price ? ['36%', '30%', '18%', '16%'] : ['44%', '36%', '20%']}")
  })

  it('Finance settings: the last card fills what is left of its row (2, 3, 4 and 5 columns)', () => {
    expect(source('./settings/view/FinanceSettingsView.tsx')).toContain('<div className="fw-fin-cards fw-fin-cards--fill">')
    const css = source('./_shared/finance.css')
    expect(css).toMatch(/\.fw-fin-cards--fill \{\n {2}container-type: inline-size;\n\}/)
    expect(css).toContain('@container (min-width: 1048px) and (max-width: 1401.98px) {\n  .fw-fin-cards--fill > :last-child:nth-child(3n + 1) { grid-column: span 3; }\n  .fw-fin-cards--fill > :last-child:nth-child(3n + 2) { grid-column: span 2; }\n}')
    expect(css).toContain('@container (min-width: 694px) and (max-width: 1047.98px) {\n  .fw-fin-cards--fill > :last-child:nth-child(2n + 1) { grid-column: span 2; }\n}')
    expect(css).toContain('.fw-fin-cards--fill > :last-child:nth-child(4n + 1) { grid-column: span 4; }')
    expect(css).toContain('.fw-fin-cards--fill > :last-child:nth-child(5n + 1) { grid-column: span 5; }')
  })
})
