import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { rolePermissions } from '../../../shell/design-data'
import { reportPrintHeld, reportsCanOf } from './model'
import { ReportPrintView } from './print/view/ReportPrintView'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): as Sales, /production/reports/print showed "could not be read · forbidden"
 * but first sent GET /production/reports/daily, answered 403 (a console error). The read asks production.reports.view (factory-api
 * production/reports/manifest.ts): without it the print says the same words at once and asks nothing; a planner's print reads as before.
 */

const source = readFileSync(new URL('./print/ReportPrint.tsx', import.meta.url), 'utf8')
const html = (words: string): string => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const draw = (locale: 'en' | 'it', problem: string): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(ReportPrintView, { model: { person: 'Mara Demo', daily: { value: null, problem } } })))

describe('gh-s4 (glitch hunt SW-4) — the day\'s report on paper asks nothing of a person without production.reports.view', () => {
  it('Sales: "forbidden" at once; a planner: read', () => {
    expect(reportPrintHeld(reportsCanOf(rolePermissions('sales')))).toBe('error.forbidden')
    expect(reportPrintHeld(reportsCanOf(rolePermissions('planner')))).toBeNull()
  })

  it('the print sets the held words and returns before GET /production/reports/daily', () => {
    expect(source).toContain('const held = reportPrintHeld(reportsCanOf(session.permissions))')
    expect(source).toMatch(/if \(held\) \{\s*setDaily\(\{ value: null, problem: held \}\)\s*return\s*\}\s*let live = true\s*\/\/ F-PR-02[^\n]*\s*getDaily\(api,/)
    expect(source).toContain('}, [api, address, held])')
  })

  it('it draws the print\'s own "forbidden" words, in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['production-reports']?.['error.forbidden']
      expect(words, locale).toBeTruthy()
      expect(draw(locale, reportPrintHeld(reportsCanOf(rolePermissions('sales')))!)).toContain(html(words!))
    }
  })
})
