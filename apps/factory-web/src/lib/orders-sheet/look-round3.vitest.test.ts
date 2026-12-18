import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'
import { I18nProvider, ReaderProvider } from '../i18n/provider'
import { CONFIRMED_ASKED, DRAFT } from './fixtures'
import { SheetCards } from './view/SheetCards'

/**
 * owr-s2-26 (look round 3, Batch A — the ONE orders sheet, both doors; LF2/look/S2.md "Real-side round 3 › Batch A" + "-r3b") — the
 * fixes that make the real shots agree with the prototype's (design/order-workflow-2026-11-25/prototype). Pins of the part's own CSS
 * and source; the plans' counts are pinned in areas/sales/orders/list/office-sheet (designer.vitest, look-round2.vitest).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('owr-s2-26 C-O6 — a held bulk act is greyed as the design (prototype v2.css:842 `.bulkbar .btn:disabled{opacity:.45}`)', () => {
  it('the band greys the DS held button at .45 (not the DS .62 that left a held Confirm a filled blue button), and the band loads its CSS', () => {
    expect(rule(read('./orders-sheet.css'), ".fw-osh-bulk .nds-btn[aria-disabled='true']")).toMatch(/opacity:\s*0\.45/)
    expect(read('./view/BulkBand.tsx')).toContain("import '../orders-sheet.css'")
    // still the DS held button: focusable, a press says why (never a plain disabled one)
    expect(read('./view/BulkBand.tsx')).toMatch(/heldReason=\{count === 0 \? t\('part\.bulkNone'\) : null\}/)
  })
})

describe('owr-s2-26 grid lines / C-P2 — the rows\' tick boxes square (prototype v2.css:443 `.sheet .ck`, the native square box)', () => {
  it('N19 (2026-12-17): the square box is ONE rule for the whole Factory (shell/base.css), no longer the sheet\'s own', () => {
    expect(read('./orders-sheet.css').replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('--nds-grid-checkbox-radius')
    expect(read('../../shell/base.css')).toMatch(/html:root \{\s*--nds-grid-checkbox-radius: var\(--nds-radius-xs\);\s*\}/)
  })
})

describe('owr-s2-26 M-114 / S2-3 — the phone cards: a loading state, and the design\'s full chip', () => {
  const t = createTranslator('en', messagesFor('en', ['orders-sheet'])['orders-sheet']!)
  const noop = () => undefined
  const draw = (element: ReactElement) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['orders-sheet', 'department', 'record-picture', 'order-life']) }, createElement(ReaderProvider, { reader: 'outside' }, element)))

  it('while the first read runs the cards say "Loading the orders…" (three quiet placeholders), never "No order here" before the answer', () => {
    const loading = draw(createElement(SheetCards, { orders: [], kind: 'portal', t, locale: 'en', onOpen: noop, loading: true }))
    expect(loading).toContain('role="status"')
    expect(loading).toContain('aria-busy="true"')
    expect(loading).toContain('aria-label="Loading the orders…"')
    expect(loading.match(/nds-skeleton/g)?.length).toBe(12) // 3 cards × (picture + 3 lines)
    expect(loading).not.toContain('No order here.')
    // the answer came and holds nothing: the empty words; orders: the cards, also while a later read runs
    expect(draw(createElement(SheetCards, { orders: [], kind: 'portal', t, locale: 'en', onOpen: noop }))).toContain('No order here.')
    const cards = draw(createElement(SheetCards, { orders: [CONFIRMED_ASKED, DRAFT], kind: 'portal', t, locale: 'en', onOpen: noop, loading: true }))
    expect(cards).not.toContain('nds-skeleton')
    expect(cards.match(/class="fw-osh-card"/g)?.length).toBe(2)
  })

  it('every host passes its loading to the cards: the Sheet (both doors) and the Lists of both doors', () => {
    expect(read('./view/OrdersSheet.tsx')).toContain('department={department} loading={props.loading} />')
    expect(read('../../areas/sales/orders/list/office-sheet/OfficeListView.tsx')).toContain('<SheetCards orders={props.orders} kind="office" t={t} locale={locale} onOpen={onOpen} department={department} loading={props.loading} empty={props.empty} />') // N33: + empty
    expect(read('../../portal/customer/orders/view/PortalListView.tsx')).toContain('<SheetCards orders={props.orders} kind="portal" t={t} locale={locale} onOpen={onOpen} department={department} loading={props.loading} empty={props.')
    expect(messagesFor('it', ['orders-sheet'])['orders-sheet']!['part.cards.loading']).toBe('Caricamento degli ordini…')
  })

  it('the card\'s state chip is the design\'s full chip: 13 px, 26 px high, 2px 10px 2px 8px (prototype v2.css `.chip`, measured at 390 px)', () => {
    const html = draw(createElement(SheetCards, { orders: [CONFIRMED_ASKED], kind: 'portal', t, locale: 'en', onOpen: noop }))
    expect(html).toMatch(/class="nds-pill [a-z]+ md fw-sheet-st/)
    const css = read('./orders-sheet.css')
    expect(rule(css, '.fw-osh-card-facts')).toMatch(/font-size:\s*var\(--nds-font-size-base\)/)
    const chip = rule(css, '.fw-osh-card-facts > .nds-pill.fw-sheet-st')
    expect(chip).toMatch(/min-height:\s*26px/)
    expect(chip).toMatch(/padding:\s*2px 10px 2px 8px/)
    expect(chip).toMatch(/font-size:\s*inherit/)
    // the sheet's cells keep the small chip (only the card passes size="md")
    // s3-steps, pin moved: a piece's chip reads the order's facts (factsOrderOf: N16, a step set by hand moves the order's shown step only)
    expect(read('./view/SheetCells.tsx').match(/<WhereChip order=\{(order|factsOrderOf\(order\))\} department=\{ctx\.department\} \/>/g)?.length).toBe(2)
  })
})

describe('N15 (Session 3, the look at 1440): the band with two acts more', () => {
  it('short of room an act that takes none goes first, then the words; every act keeps its name', () => {
    expect(rule(read('./orders-sheet.css'), ".fw-osh-bulk .nds-grid-selbar[data-fit~='no-note'] .nds-btn[aria-disabled='true']")).toMatch(/display:\s*none/)
    expect(read('./view/BulkBand.tsx')).toContain('aria-label={words}')
  })
})
