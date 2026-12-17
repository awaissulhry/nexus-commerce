import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../lib/record-thread/parts/testing'
import { DispatchPrintView } from './production/dispatch/print/view/DispatchPrintView'
import { ManifestWindowView } from './warehouse/shipments/end-of-day/view/ManifestWindowView'
import { PaperWindowView } from './warehouse/shipments/export/view/PaperWindowView'

/**
 * owr-gh-s2-visual (glitch hunt 2026-12-07, lead 43's visual review of BASE's crawler shots; research-S2.md § Visual review, the S2
 * rows). What the shots showed on S2's pages, at 1440 and 390 px:
 *   V12-P13 Picking & kits — "Started" cut mid-date: "16/11/202(" (a date is ~76 px; 100 − 2 × 14 px padding left 72).
 *   V12-P15 Ready to ship — at 390 "Ship the ready pieces…" stuck out of its order card.
 *   V03-P09 Invoices › Shipped, not invoiced — the table was 31 px wider than its card: the pinned "More" covered "Open the d(raft)",
 *           Orders cut "SEED-SO-000(2)", Suggested type "Monthly deferred in".
 *   V03-P16 Receivables — the header "Credit limit u…".   V12-P27 Carriers & shipping — "None: labels print as PD" in a half select.
 *   V12-P14 the pick lists on paper — the how-to sentence cut to one line at 390.
 *   V11-P11 Dispatch print without the right — a red "The board could not be read" under a held Print.
 *   V12-P25/P26 a customs paper / a manifest that is not there — only "There is no such paper.", no way back.
 *   V03-P17 the statement with no customer — "No statement named".
 * No DOM here (environment node): widths and classes are pinned in the source, the three states are drawn.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it', file: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../messages/${lang}/${file}.json`, import.meta.url), 'utf8'))
const at = (tree: Record<string, unknown>, path: string): string => String(path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree))
/** The minWidth of each column def in `text` between two markers. */
const minWidths = (text: string, from: string, to: string): Record<string, number> => {
  const block = text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)) + to.length)
  return Object.fromEntries([...block.matchAll(/colId: '([a-z]+)'[^\n]*?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}
/** The table's card at 1440 px: 1,312 px between its outer borders (the shots), less its two 1 px borders and the 43 px box column. */
const ROOM_1440 = 1312 - 2 - 43

describe('owr-gh-s2-visual — tables that fit their card at 1440', () => {
  it('Picking & kits: Started and Finished hold a whole date; the columns still fit', () => {
    const view = source('./warehouse/picking/list/view/PickingListView.tsx')
    // N12 (2026-12-17): the ⋯ is the design system's actionsColumn, last, pinned right, 56 px (28 + 2 × 14 padding).
    const widths = minWidths(view, "{ colId: 'number'", 'actionsColumn<PickRow>({')
    expect(widths.started).toBeGreaterThanOrEqual(76 + 28)
    expect(widths.finished).toBeGreaterThanOrEqual(76 + 28)
    expect(widths.readiness).toBe(116)
    expect(Object.keys(widths)).toHaveLength(10)
    // The columns' least widths and the ⋯ leave Style ≥ 26 px over its 150 (its "Seed production jacket" is ~171 px with the padding).
    expect(Object.values(widths).reduce((sum, width) => sum + width, 0) + 56).toBeLessThanOrEqual(ROOM_1440 - 26)
  })

  it('Invoices › Shipped, not invoiced (with money): the columns fit, so the pinned "More" covers nothing; an order number, the type and "Open the draft" fit', () => {
    const view = source('./finance/invoices/list/view/InvoicesListView.tsx')
    // N12 (2026-12-17): the ⋯ is the design system's actionsColumn, last, pinned right, 56 px (28 + 2 × 14 padding).
    const widths = minWidths(view, 'owr-gh-s2-visual (V03-P09)', 'actionsColumn<ShippedRow>({ items: shippedMenu')
    expect(Object.keys(widths)).toEqual(['customer', 'ddt', 'orders', 'pieces', 'value', 'deposit', 'type', 'deadline', 'draft'])
    expect(Object.values(widths).reduce((sum, width) => sum + width, 0) + 56).toBeLessThanOrEqual(ROOM_1440)
    expect(widths.orders).toBeGreaterThanOrEqual(128)
    expect(widths.draft).toBeGreaterThanOrEqual(122)
    expect(view).toContain('<span className="fw-fin-ellipsis" title={t(`shipType.${type}`)}>')
  })

  it('Receivables: "Credit limit used" has room for its header', () => {
    expect(source('./finance/receivables/view/ReceivablesView.tsx')).toMatch(/colId: 'creditUsed',\n {14}headerName: t\('col\.creditUsed'\),\n[^\n]*\n {14}minWidth: 160,/)
  })
})

describe('owr-gh-s2-visual — at 390 px and on paper', () => {
  it('Ready to ship: the order card\'s ship button may wrap (the sm tier then grows, never out of the card)', () => {
    expect(source('./warehouse/ready-to-ship/view/ReadyToShipView.tsx')).toContain('<Button size="sm" wrap onClick={() => actions.onShip?.(row.salesOrderId)}>')
    const primitives = readFileSync(new URL('../../../../packages/ui/src/styles/primitives.css', import.meta.url), 'utf8')
    expect(primitives).toMatch(/\.nds-btn\.wrap \{\n {2}white-space: normal;/)
    expect(primitives).toMatch(/\.nds-btn\.sm\.wrap:not\(\.inline\) \{\n {2}height: auto;/)
  })

  it('Carriers & shipping: the two printer selects take a row each', () => {
    expect(source('./warehouse/shipping/view/ShippingSettingsView.tsx')).toContain('<div className="fw-shipset-fields is-one">')
    expect(source('./warehouse/shipping/shipping-setup.css')).toMatch(/\.fw-shipset-fields\.is-one \{\n {2}grid-template-columns: minmax\(0, 1fr\);\n\}/)
  })

  it('the pick lists on paper: the head\'s sentences wrap', () => {
    expect(source('./warehouse/picking/picking.css')).toMatch(/\.fw-pk-print-head > \.fw-st-sub \{\n {2}white-space: normal;\n\}/)
  })
})

describe('owr-gh-s2-visual — what a page says when there is nothing to show', () => {
  it('Dispatch print without the right: the board\'s own "You cannot open Dispatch", no red error, nothing to print', () => {
    for (const lang of ['en', 'it'] as const) {
      const page = textOf(render(createElement(DispatchPrintView, { model: { papers: null, problem: 'error.forbidden' } }), lang))
      expect(page, lang).toContain(at(words(lang, 'dispatch'), 'noPermission.title'))
      expect(page, lang).toContain(at(words(lang, 'dispatch'), 'noPermission.body'))
      expect(page, lang).not.toContain(at(words(lang, 'dispatch'), 'error.title'))
      expect(page, lang).not.toContain(at(words(lang, 'dispatch'), 'print.button'))
    }
    // Any other problem keeps the red banner.
    expect(textOf(render(createElement(DispatchPrintView, { model: { papers: null, problem: 'error.read' } })))).toContain(at(words('en', 'dispatch'), 'error.title'))
  })

  it('a customs paper or a manifest that is not there: the warning brings the way back to Shipments; a failed read keeps Try again', () => {
    for (const lang of ['en', 'it'] as const) {
      const back = at(words(lang, 'warehouse-dispatch'), 'window.back')
      for (const html of [
        render(createElement(PaperWindowView, { model: { prefix: '/w/SCA', read: { status: 'error', problem: 'notFound' }, pdf: null } }), lang),
        render(createElement(ManifestWindowView, { model: { prefix: '/w/SCA', read: { status: 'error', problem: 'notFound' }, pdf: null, readFiles: true } }), lang),
      ]) {
        expect(textOf(html), lang).toContain(at(words(lang, 'warehouse-dispatch'), 'window.problem.notFound'))
        expect(textOf(html), lang).toContain(back)
        expect(html).toContain('href="/w/SCA/warehouse/shipments"')
      }
    }
    const failed = render(createElement(ManifestWindowView, { model: { prefix: '/w/SCA', read: { status: 'error', problem: 'failed' }, pdf: null, readFiles: true } }))
    expect(textOf(failed)).toContain(at(words('en', 'warehouse-dispatch'), 'window.retry'))
    expect(failed).not.toContain('href="/w/SCA/warehouse/shipments"')
  })

  it('the statement with no customer says so', () => {
    expect(at(words('en', 'finance-receivables'), 'pdf.noneTitle')).toBe('No customer chosen')
    expect(at(words('it', 'finance-receivables'), 'pdf.noneTitle')).toBe('Nessun cliente scelto')
  })
})
