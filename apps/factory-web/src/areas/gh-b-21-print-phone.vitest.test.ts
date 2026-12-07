import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { designScreen as costing } from './finance/costing/print/fixtures'
import { designScreen as incidents } from './plant/incidents/print/fixtures'
import { designScreen as warehouse } from './warehouse/reports/print/fixtures'

/**
 * gh-b-21 (glitch hunt 2026-12-07, S2's visual review VS4 — V03-P08/P19, V04-P22, V06 S1, V07 S5, V09 SP6, V12-P20): at 390 px a print
 * page's table kept every column and squeezed them into the phone, so headers and cells broke 1–4 letters a line ("Num / mb / er",
 * "SE / ED / - / INC", "€ / 217. / 56"). The shared table already stacks on a phone (`stackOnPhone`: under 760 px each row a block, each
 * cell under its column's name — the health print and the check register did it); the print pages now pass it to every table wider than
 * a phone. Paper keeps the table (A4 lays out wider than 760 px). A table of a name and two or three short figures still fits and stays.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** Each print page and how many of its tables stack on a phone (the rest are a name and a few short figures). */
const STACKED: Readonly<Record<string, number>> = {
  './compliance/reports/print/view/ReportsPrintView.tsx': 3,
  './compliance/status/print/view/StatusPrintView.tsx': 3,
  './finance/costing/print/view/CostingPrintView.tsx': 1,
  './finance/reports/print/view/ValuationPrintView.tsx': 1,
  './home/reports/print/view/ReportPrintView.tsx': 1,
  './people/efficiency/print/view/EfficiencyPrintView.tsx': 2,
  './people/reports/print/view/ReportsPrintView.tsx': 2,
  './planning/leather/print/view/CutPlanPrintView.tsx': 1,
  './planning/reports/print/view/ReportsPrintView.tsx': 3,
  './planning/settings/print/view/CalendarPrintView.tsx': 1,
  './plant/calendar/organisation/view/OrganisationPrintView.tsx': 1,
  './plant/calendar/print/view/CalendarPrintView.tsx': 1,
  './plant/incidents/print/view/IncidentsPrintView.tsx': 1,
  './plant/requests/print/view/RequestsPrintView.tsx': 1,
  './plant/risk/plan/view/PlanPrintView.tsx': 1,
  './production/cutting/orders/sheet/view/LaySheetView.tsx': 2,
  './production/dispatch/print/view/DispatchPrintView.tsx': 1,
  './production/reports/print/view/ReportPrintView.tsx': 1,
  './purchasing/reports/print/view/ReportsPrintView.tsx': 2,
  './quality/plans/print/view/PlanPrintView.tsx': 1,
  './quality/reports/print/view/ReportsPrintView.tsx': 3,
  './sales/pricelists/print/view/PriceListPrintView.tsx': 1,
  './sales/reports/print/view/ReportsPrintView.tsx': 4,
  './warehouse/reports/print/view/ReportsPrintView.tsx': 3,
}
const draw = (screen: { view: unknown; cases: readonly { id: string; model: unknown }[] }, id: string): string => {
  const View = screen.view as ComponentType<{ model: unknown }>
  const model = screen.cases.find((entry) => entry.id === id)!.model
  return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'lists', 'records']) }, createElement(View, { model })))
}

describe('gh-b-21 VS4 — a print page\'s wide table stacks on a phone', () => {
  it('every print page passes `stackOnPhone` to its wide tables', () => {
    for (const [file, count] of Object.entries(STACKED)) {
      const view = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      expect(view.match(/\bstackOnPhone\b/g)?.length ?? 0, file).toBe(count)
      expect((view.match(/<SummaryTable\b/g) ?? []).length, file).toBeGreaterThanOrEqual(count)
    }
  })

  it('the shared table stacks under 760 px only: each row a block, each cell under its column\'s name (the header row kept for a reader)', () => {
    const ds = read('../../../../packages/ui/src/styles/components.css')
    const phone = ds.slice(ds.indexOf('@media (max-width: 760px) {\n  .nds-summary-table.stack-phone'))
    expect(phone).toContain('.nds-summary-table.stack-phone, .nds-summary-table.stack-phone tbody, .nds-summary-table.stack-phone tr { display: block; width: 100%; }')
    expect(phone).toContain(".nds-summary-table.stack-phone td::before { content: attr(data-label); content: attr(data-label) / ''; ")
  })

  it('drawn: the incidents, variance and warehouse prints carry the stacking class and each cell its column\'s name', () => {
    for (const [name, html] of [
      ['incidents', draw(incidents as never, 'list')],
      ['costing', draw(costing as never, 'finance')],
      ['warehouse', draw(warehouse as never, 'review')],
    ] as const) {
      expect(html, name).toMatch(/<table class="nds-summary-table[^"]* stack-phone"/)
      const table = html.slice(html.indexOf('stack-phone"'))
      expect(table, name).toMatch(/<td[^>]* data-label="[^"]+"/)
    }
    const incidentsHtml = draw(incidents as never, 'list')
    expect(incidentsHtml).toContain('data-label="Number"')
  })
})
