import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Locale } from '../i18n/locales'
import { CATALOGUE, messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { PrintNothingChosen, PrintRefused } from './PrintPageState'
// The print pages that draw these states (their design cases, the views a page renders).
import { designScreen as complianceReports } from '../../areas/compliance/reports/print/fixtures'
import { designScreen as complianceStatus } from '../../areas/compliance/status/print/fixtures'
import { designScreen as qualityReports } from '../../areas/quality/reports/print/fixtures'
import { designScreen as peopleEfficiency } from '../../areas/people/efficiency/print/fixtures'
import { designScreen as peopleReports } from '../../areas/people/reports/print/fixtures'
import { designScreen as plantCalendar } from '../../areas/plant/calendar/print/fixtures'
import { designScreen as plantIncidents } from '../../areas/plant/incidents/print/fixtures'
import { designScreen as roleSheets } from '../../areas/plant/risk/role-sheets/fixtures'
import { designScreen as ppeCard } from '../../areas/plant/ppe/card/fixtures'
import { designScreen as ppeReceipt } from '../../areas/plant/ppe/receipt/fixtures'
import { designScreen as checkReport } from '../../areas/plant/preventive/report/fixtures'
import { designScreen as dvr } from '../../areas/plant/risk/dvr/fixtures'
import { designScreen as declarationPdf } from '../../areas/compliance/declarations/windows/pdf/fixtures'
import { designScreen as noticePdf } from '../../areas/compliance/register/depth/notice-pdf/fixtures'
import { designScreen as evidencePack } from '../../areas/compliance/techfiles/window/fixtures'
import { designScreen as authorityLink } from '../../areas/compliance/techfiles/link/fixtures'
import { ReportPrintView } from '../../areas/production/reports/print/view/ReportPrintView'

/**
 * gh-b-23 (glitch hunt 2026-12-07, S2 visual review): VS9 — a print page without its right drew the paper's head ("Printed by Sam
 * Sales on …", the filters) and a Print button above "… not in your role" (V04-P18/P22, V05-P07/P17, V06, V08-P23, V11-P20); VS12 — a
 * print page opened with nothing chosen said nothing useful or read as a failure (V04-P07/P16/P25/P26, V07-P06/P07/P10/P15/P17). Now
 * the shared states (lib/print-page): no Print, no "Printed by", no Try again — what is true, what to do, the way back.
 */

const at = vi.hoisted(() => ({ path: '/w/SEED%20A/plant/risk/role-sheets' }))
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), usePathname: () => at.path }))

const words = (locale: Locale, key: string) => CATALOGUE[locale]['print-page']![key]!.replace(/'/g, '&#x27;')
const draw = <P extends object>(component: ComponentType<P>, props: P, locale: Locale = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(component, props)))
interface Screen<M> {
  view: ComponentType<{ model: M }>
  cases: ReadonlyArray<{ id: string; model: M }>
}
/** A case's model with `patch` on its PAGE: a design case that draws the page inside a shell holds it as `model.model`. */
function drawCase<M>(screen: Screen<M>, id: string, patch: object = {}, locale: Locale = 'en'): string {
  const entry = screen.cases.find((one) => one.id === id)
  if (!entry) throw new Error(`no case ${id}`)
  const model = entry.model as Record<string, unknown>
  const inner = typeof model.model === 'object' && model.model !== null ? { ...model, model: { ...(model.model as object), ...patch } } : { ...model, ...patch }
  return draw(screen.view as unknown as ComponentType<{ model: unknown }>, { model: inner }, locale)
}
/** No paper drawn: the DS PrintView's strip (Print) and head ("Printed by …", the filters) are absent. */
const noPaper = (html: string) => {
  expect(html).not.toContain('nds-printview')
  expect(html).not.toMatch(/Printed by|Stampato da/)
}

describe('the shared states (lib/print-page/PrintPageState)', () => {
  it('PrintRefused: "You cannot see this paper" and why, in en and it; the way back; no Print, no "Printed by", no Try again', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(PrintRefused, { back: { href: '/w/A/compliance/reports' } }, locale)
      expect(html).toContain(words(locale, 'refused.title'))
      expect(html).toContain(words(locale, 'refused.body'))
      expect(html).toContain('href="/w/A/compliance/reports"')
      expect(html).toContain(words(locale, 'back'))
      expect(html).not.toContain('<button')
      noPaper(html)
    }
    const own = draw(PrintRefused, { title: 'Compliance reports are not in your role', body: 'Ask the administrator.' })
    expect(own).toContain('Compliance reports are not in your role')
    expect(own).not.toContain(words('en', 'refused.title'))
    expect(draw(PrintRefused, {})).not.toContain('<a ')
  })

  it('PrintNothingChosen: what to do (open it from its list) and a real link back to that list, in en and it', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(PrintNothingChosen, { back: { href: '/w/A/plant/ppe', label: 'Back to PPE' } }, locale)
      expect(html).toContain(words(locale, 'none.title'))
      expect(html).toContain(words(locale, 'none.body'))
      expect(html).toMatch(/<a [^>]*href="\/w\/A\/plant\/ppe"[^>]*>[\s\S]*Back to PPE<\/a>/)
      noPaper(html)
    }
  })
})

describe('VS9 — a print page without its right is the refusal alone', () => {
  it('compliance review and status board, quality and people reports, safety calendar, incidents: no paper head, no Print', () => {
    for (const [name, screen] of [
      ['compliance reports', complianceReports],
      ['compliance status', complianceStatus],
      ['quality reports', qualityReports],
      ['people efficiency', peopleEfficiency],
      ['people reports', peopleReports],
      ['safety calendar', plantCalendar],
      ['incidents', plantIncidents],
      ['role sheets', roleSheets],
    ] as const) {
      const html = drawCase(screen as Screen<unknown>, 'no-permission')
      expect(html, name).toContain('fw-print-refused')
      noPaper(html)
    }
  })

  it('the page keeps its own words where it had them; the people prints get the plain refusal, not a bare "No access"', () => {
    expect(drawCase(complianceReports as Screen<unknown>, 'no-permission')).toContain('Compliance reports are not in your role')
    expect(drawCase(peopleEfficiency as Screen<unknown>, 'no-permission')).toContain(words('en', 'refused.title'))
    expect(drawCase(peopleReports as Screen<unknown>, 'no-permission', {}, 'it')).toContain(words('it', 'refused.title'))
  })

  it('the daily production report: its "You have no permission to read this." as the refusal, no held Print and no bare name', () => {
    const html = draw(ReportPrintView, { model: { person: 'Sam Sales', daily: { value: null, problem: 'error.forbidden' } } })
    expect(html).toContain('fw-print-refused')
    expect(html).toContain(CATALOGUE.en['production-reports']!['error.forbidden']!)
    expect(html).not.toContain('Sam Sales')
    expect(html).not.toContain('fw-prr-print-button')
    // A real failure stays the report's own red line.
    expect(draw(ReportPrintView, { model: { person: 'Sam Sales', daily: { value: null, problem: 'error.unavailable' } } })).toContain('fw-prr-print-button')
  })
})

describe('VS12 — a print page opened with nothing chosen says what to do and leads back', () => {
  it('a role sheet, a PPE card, a PPE receipt, a check report, a DVR version: the plant list it is printed from', () => {
    at.path = '/w/SEED%20A/plant/risk/role-sheets'
    const sheets = drawCase(roleSheets, 'one', { sheets: [] })
    expect(sheets).toContain('fw-print-none')
    expect(sheets).toContain(CATALOGUE.en['plant-risk']!['sheetPrint.none']!)
    expect(sheets).toContain('href="/w/SEED%20A/plant/risk"')
    noPaper(sheets)
    at.path = '/w/SEED%20A/plant/ppe/card'
    const card = drawCase(ppeCard, 'empty')
    expect(card).toContain('fw-print-none')
    expect(card).toContain(CATALOGUE.en['plant-ppe']!['card.none']!)
    expect(card).toContain('href="/w/SEED%20A/plant/ppe"')
    at.path = '/w/SEED%20A/plant/ppe/receipt'
    const receipt = drawCase(ppeReceipt, 'error', { ids: [] })
    expect(receipt).toContain('fw-print-none')
    expect(receipt).not.toContain(CATALOGUE.en['plant-ppe']!['receipt.failed']!.replace(/'/g, '&#x27;'))
    expect(receipt).toContain('href="/w/SEED%20A/plant/ppe"')
    at.path = '/w/SEED%20A/plant/preventive/report'
    const check = drawCase(checkReport, 'error', { nothing: true })
    expect(check).toContain('fw-print-none')
    expect(check).toContain('href="/w/SEED%20A/plant/preventive"')
    at.path = '/w/SEED%20A/plant/risk/dvr'
    const version = drawCase(dvr, 'error', { nothing: true })
    expect(version).toContain('fw-print-none')
    expect(version).toContain('href="/w/SEED%20A/plant/risk"')
  })

  it('a declaration PDF, an authority notice, an evidence pack and its authority link: the compliance list it is opened from', () => {
    const pdf = drawCase(declarationPdf, 'error', { nothing: true })
    expect(pdf).toContain('fw-print-none')
    expect(pdf).toMatch(/href="[^"]*\/compliance\/declarations"/)
    at.path = '/w/SEED%20A/compliance/register/notice'
    // The design case wraps the page in the office shell: its page model is `model.page`.
    const failed = noticePdf.cases.find((entry) => entry.id === 'error')!.model
    const notice = drawCase(noticePdf, 'error', { page: { ...failed.page, nothing: true } })
    expect(notice).toContain('fw-print-none')
    expect(notice).toContain('href="/w/SEED%20A/compliance/register"')
    const pack = drawCase(evidencePack, 'error', { nothing: true })
    expect(pack).toContain('fw-print-none')
    expect(pack).toMatch(/href="[^"]*\/compliance\/techfiles"/)
    at.path = '/w/SEED%20A/compliance/techfiles/pack/link'
    const link = drawCase(authorityLink, 'error', { nothing: true })
    expect(link).toContain('fw-print-none')
    expect(link).toContain('href="/w/SEED%20A/compliance/techfiles"')
  })

  it('a record that IS named and is not there stays a read problem (the page\'s own words), not "nothing chosen"', () => {
    expect(drawCase(declarationPdf, 'error')).not.toContain('fw-print-none')
    expect(drawCase(evidencePack, 'error')).not.toContain('fw-print-none')
    expect(drawCase(dvr, 'error')).not.toContain('fw-print-none')
  })
})
