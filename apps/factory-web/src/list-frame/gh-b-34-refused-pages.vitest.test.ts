import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Locale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { PageRefused } from './ListRefused'
import { designScreen as invoicesScreen } from '../areas/finance/invoices/list/fixtures'
import { InvoicesListView } from '../areas/finance/invoices/list/view/InvoicesListView'
import { designScreen as paymentsScreen } from '../areas/finance/payments/list/fixtures'
import { PaymentsListView } from '../areas/finance/payments/list/view/PaymentsListView'
import { designScreen as allocationScreen } from '../areas/planning/allocation/fixtures'
import { AllocationView } from '../areas/planning/allocation/view/AllocationView'
import { designScreen as boardScreen } from '../areas/planning/board/fixtures'
import { designScreen as calendarScreen } from '../areas/planning/settings/print/fixtures'
import { CalendarPrintView } from '../areas/planning/settings/print/view/CalendarPrintView'
import { designScreen as operationsScreen } from '../areas/products/operations/fixtures'
import { designScreen as structuresScreen } from '../areas/production/order-structures/fixtures'
import { designScreen as structureScreen } from '../areas/people/structure/fixtures'
import { designScreen as skillsPrintScreen } from '../areas/people/skills/print/fixtures'
import { designScreen as capaReportScreen } from '../areas/quality/capa/report/fixtures'

/**
 * gh-b-34 (glitch hunt 2026-12-07, S2 visual review VS9 + VS12, the pages gh-b-23 (#2990) did not reach): a page without its right drew
 * half a page — tiles of "—", live New / Record payment / Publish / What-if, a title with a gap ("Plant calendar 2026 —"), an empty
 * summary band — above a load error, often with a Try again that cannot help. Now each says so ONCE: list-frame `PageRefused` (a page)
 * or print-page `PrintRefused` (a paper), no button, no data. A CAPA report opened with no CAPA says "Nothing chosen to print" and
 * the way back (VS12). A real failure keeps its words and its Try again. Made-up names (the design cases).
 */

const at = vi.hoisted(() => ({ path: '/w/SEED%20A/quality/capa/report' }))
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), usePathname: () => at.path }))

const html = (words: string): string => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const word = (locale: Locale, namespace: string, key: string): string => {
  const value = CATALOGUE[locale][namespace]?.[key]
  expect(value, `${locale} ${namespace} ${key}`).toBeTruthy()
  return html(value!)
}
/** A view drawn alone (its page loads its words when the view does not: `namespaces`). */
const draw = <P extends object>(component: ComponentType<P>, props: P, locale: Locale = 'en', namespaces: readonly string[] = []): string =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'lists', 'ds-words', ...namespaces]) }, createElement(component, props)))
const caseOf = <M,>(screen: { cases: ReadonlyArray<{ id: string; model: M }> }, id: string): M => {
  const entry = screen.cases.find((one) => one.id === id)
  if (!entry) throw new Error(`no case ${id}`)
  return entry.model
}
const LOCALES = ['en', 'it'] as const

describe('gh-b-34 — the shared part: a whole page the role does not show', () => {
  it('"You cannot see this page" and the reason, its own words anywhere; the page\'s own title and words when given; no button', () => {
    for (const locale of LOCALES) {
      const alone = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: {} }, createElement(PageRefused)))
      expect(alone, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      expect(alone, locale).toContain(word(locale, 'lists', 'refused.pageBody'))
      expect(alone, locale).toContain('fw-list-refused')
      expect(alone, locale).not.toContain('<button')
    }
    const own = draw(PageRefused, { title: 'Only the Owner sees this', body: 'Ask the Owner.' })
    expect(own).toContain('Only the Owner sees this')
    expect(own).toContain('Ask the Owner.')
    expect(own).not.toContain(word('en', 'lists', 'refused.pageTitle'))
  })
})

describe('gh-b-34 — VS9: each page says the refusal once, with no data and no button', () => {
  it('V03-P09#4 Finance › Invoices without invoices.view: no data, no button, no "Couldn\'t load …"', () => {
    const finance = caseOf(invoicesScreen, 'finance').list
    for (const locale of LOCALES) {
      const refused = draw(InvoicesListView, { model: { ...finance, can: { ...finance.can, viewInvoices: false } } }, locale)
      expect(refused, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      for (const key of ['step.invoiceShipped', 'tile.shipped', 'shipped.failed', 'list.failed', 'list.title']) expect(refused, `${locale} ${key}`).not.toContain(word(locale, 'finance', key))
      expect(refused, locale).not.toContain('<button')
    }
    expect(draw(InvoicesListView, { model: finance })).toContain(word('en', 'finance', 'list.title'))
  })

  it('V03-P13#1 Finance › Payments without payments.view: no tiles, no Refund… / "Money came in", no "Couldn\'t load the payments"', () => {
    const entry = caseOf(paymentsScreen, 'finance')
    if (entry.kind !== 'list') throw new Error('a list case')
    const finance = entry.list
    for (const locale of LOCALES) {
      const refused = draw(PaymentsListView, { model: { ...finance, can: { ...finance.can, viewPayments: false } } }, locale)
      expect(refused, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      for (const key of ['payTile.month', 'payments.title']) expect(refused, `${locale} ${key}`).not.toContain(word(locale, 'finance', key))
      expect(refused, locale).not.toContain(word(locale, 'finance-money', 'in.open'))
      expect(refused, locale).not.toContain('<button')
    }
    expect(draw(PaymentsListView, { model: finance })).toContain(word('en', 'finance-money', 'in.open'))
  })

  it('V09-P02#2 Planning › Lines & subcontractors and V09-P03#3 the planning board: the board\'s own "forbidden" words alone', () => {
    for (const locale of LOCALES) {
      const allocation = draw(AllocationView, { model: caseOf(allocationScreen, 'no-permission').view }, locale)
      expect(allocation, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      expect(allocation, locale).toContain(word(locale, 'planning-allocation', 'error.forbidden'))
      for (const key of ['error.title', 'lanes.title', 'band.board', 'band.notRead']) expect(allocation, `${locale} ${key}`).not.toContain(word(locale, 'planning-allocation', key))
      expect(allocation, locale).not.toContain('<button')
      const board = draw(boardScreen.view as ComponentType<{ model: unknown }>, { model: caseOf(boardScreen, 'no-permission') }, locale)
      expect(board, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      expect(board, locale).toContain(word(locale, 'planning-board', 'error.forbidden'))
      expect(board, locale).not.toContain(word(locale, 'planning-board', 'error.title'))
      expect(board, locale).not.toContain('<button')
    }
    // A real failure keeps its Try again.
    const failed = draw(AllocationView, { model: { ...caseOf(allocationScreen, 'no-permission').view, read: { status: 'error', problem: 'failed' } } })
    expect(failed).toContain(word('en', 'planning-allocation', 'error.retry'))
  })

  it('V09-P16#4 the plant calendar on paper: the print page\'s refusal — no "Plant calendar 2026 —", no years, no Print', () => {
    const errorCase = caseOf(calendarScreen, 'error')
    for (const locale of LOCALES) {
      const refused = draw(CalendarPrintView, { model: { ...errorCase, site: null, load: { status: 'error', problem: 'ps.problem.forbidden' } } }, locale)
      expect(refused, locale).toContain(word(locale, 'print-page', 'refused.title'))
      expect(refused, locale).toContain(word(locale, 'planning-settings', 'ps.problem.forbidden'))
      expect(refused, locale).not.toContain(word(locale, 'planning-settings', 'print.failed'))
      expect(refused, locale).not.toContain('<button')
      expect(refused, locale).not.toContain('<h1')
    }
    // Offline is a failure: the sheet's head and "Couldn't load the plant calendar" with Try again, as before.
    const offline = draw(CalendarPrintView, { model: errorCase })
    expect(offline).toContain(word('en', 'planning-settings', 'print.failed'))
  })

  it('V10-P08#1 Products › Operations without the routing right: its own words alone — no "—" tiles or count, no Import / New operation', () => {
    const held = caseOf(operationsScreen, 'no-permission')
    for (const locale of LOCALES) {
      const refused = draw(operationsScreen.view as ComponentType<{ model: unknown }>, { model: held }, locale)
      expect(refused, locale).toContain(word(locale, 'library', 'operations.forbidden.title'))
      expect(refused, locale).toContain(word(locale, 'library', 'operations.forbidden.body'))
      for (const key of ['operations.list.new', 'operations.list.import', 'operations.tile.unused']) expect(refused, `${locale} ${key}`).not.toContain(word(locale, 'library', key))
      expect(refused, locale).not.toContain('<button')
    }
  })

  it('V11-P17#1 Production › Order structures with neither right: names who keeps them, no red "could not be read"', () => {
    const failed = caseOf(structuresScreen, 'failed')
    for (const locale of LOCALES) {
      const refused = draw(structuresScreen.view as ComponentType<{ model: unknown }>, { model: { ...failed, problem: 'error.forbidden' } }, locale, ['order-structures'])
      expect(refused, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      expect(refused, locale).toContain(word(locale, 'order-structures', 'refusedBody'))
      expect(refused, locale).not.toContain(word(locale, 'order-structures', 'failed'))
      expect(refused, locale).not.toContain('<button')
    }
    expect(draw(structuresScreen.view as ComponentType<{ model: unknown }>, { model: failed }, 'en', ['order-structures'])).toContain(word('en', 'order-structures', 'common.retry'))
  })

  it('V05-P05#3 People › People by customer: held, or a 403 on its read, is the page\'s ONE refusal (no red box, no Try again)', () => {
    const page = readFileSync(new URL('../areas/people/by-customer/PeopleByCustomerPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("if (reads === 'held') {\n      setRead({ status: 'refused' })")
    expect(page).toContain("setRead(isApiError(error) && error.kind === 'forbidden' ? { status: 'refused' } : { status: 'failed', words: refusalOf(error, t) })")
    const branch = page.slice(page.indexOf("if (read.status === 'refused') {"), page.indexOf("if (read.status === 'refused') {") + 200)
    expect(branch).toContain('<PageRefused />')
    // The refusal comes before the page's note, its grid and its red read error.
    expect(page.indexOf("if (read.status === 'refused') {")).toBeLessThan(page.indexOf("{read.status === 'failed' && <Banner"))
  })

  it('V05-P25#2 People › Skills matrix on paper without the skills right: the print page\'s refusal, no sheet head, no Print', () => {
    const errorCase = caseOf(skillsPrintScreen, 'error')
    for (const locale of LOCALES) {
      const refused = draw(skillsPrintScreen.view as ComponentType<{ model: unknown }>, { model: { ...errorCase, matrix: { value: null, problem: 'problem.forbidden' } } }, locale)
      expect(refused, locale).toContain(word(locale, 'print-page', 'refused.title'))
      expect(refused, locale).not.toContain(word(locale, 'people-skills', 'print.title'))
      expect(refused, locale).not.toContain('<button')
    }
    expect(draw(skillsPrintScreen.view as ComponentType<{ model: unknown }>, { model: errorCase })).toContain(word('en', 'people-skills', 'print.title'))
  })

  it('V05-P26#2 People › Factory structure with neither right: its title and the refusal — no empty band, no Chart · List, no Try again', () => {
    const failed = caseOf(structureScreen, 'failed')
    for (const locale of LOCALES) {
      const refused = draw(structureScreen.view as ComponentType<{ model: unknown }>, { model: { ...failed, problem: 'error.forbidden' } }, locale, ['factory-structure'])
      expect(refused, locale).toContain(word(locale, 'lists', 'refused.pageTitle'))
      expect(refused, locale).toContain(word(locale, 'lists', 'refused.pageBody'))
      expect(refused, locale).not.toContain(word(locale, 'factory-structure', 'failed'))
      expect(refused, locale).not.toContain('fw-fs-ans')
      expect(refused, locale).not.toContain('<button')
      expect(refused, locale).not.toContain('<input')
    }
    expect(draw(structureScreen.view as ComponentType<{ model: unknown }>, { model: failed }, 'en', ['factory-structure'])).toContain(word('en', 'factory-structure', 'common.retry'))
  })
})

describe('gh-b-34 — VS12: the CAPA report opened with nothing chosen', () => {
  it('V08-P04#1 "Nothing chosen to print" and the way back to CAPA — no "Not found" with Try again, no Print, no Keep a version', () => {
    const loading = caseOf(capaReportScreen, 'loading')
    for (const locale of LOCALES) {
      const nothing = draw(capaReportScreen.view as ComponentType<{ model: unknown }>, { model: { ...loading, capa: null, nothing: true } }, locale)
      expect(nothing, locale).toContain(word(locale, 'print-page', 'none.title'))
      expect(nothing, locale).toContain('href="/w/SEED%20A/quality/capa"')
      expect(nothing, locale).not.toContain('<button')
    }
    const container = readFileSync(new URL('../areas/quality/capa/report/CapaReport.tsx', import.meta.url), 'utf8')
    expect(container).toContain('nothing: !capaId')
    expect(container).toMatch(/if \(!capaId\) return \/\/ gh-b-34/)
  })
})
