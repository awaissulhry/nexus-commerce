import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { rolePermissions } from '../../../shell/design-data'
import { designScreen as allocationScreen } from '../allocation/fixtures'
import { allocationReads } from '../allocation/model'
import { designScreen as cutPlanScreen } from '../leather/print/fixtures'
import { cutPlanHeld, leatherCan } from '../leather/model'
import { designScreen as calendarScreen } from '../settings/print/fixtures'
import { calendarPrintHeld, settingsCan } from '../settings/model'
import { designScreen as boardScreen } from './fixtures'
import { boardReads } from './model'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): as Sales, /planning/allocation, /planning/board, /planning/leather/print and
 * /planning/settings/calendar-print showed their honest "forbidden" words, but each still sent GET /planning/settings, answered 403 (a
 * console error). That read asks planning.view (factory-api planning/manifest.ts): without it the page now shows the same words at once and
 * asks nothing; a planner's page reads as before. The roles are the shipped templates (Sales holds no planning.view, a planner does).
 */

const SALES = rolePermissions('sales')
const PLANNER = rolePermissions('planner')
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (words: string): string => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const words = (locale: 'en' | 'it', namespace: string, key: string): string => {
  const value = CATALOGUE[locale][namespace]?.[key]
  expect(value, `${locale} ${namespace} ${key}`).toBeTruthy()
  return value!
}
function draw<M>(screen: DesignScreen<M>, model: M, locale: 'en' | 'it'): string {
  const View = screen.view as ComponentType<{ model: M }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'lists']) }, createElement(View, { model })))
}
const caseOf = <M,>(screen: DesignScreen<M>, id: string): M => screen.cases.find((entry) => entry.id === id)!.model

describe('gh-s4 (glitch hunt SW-4) — a Planning page asks nothing of a person without planning.view', () => {
  it('Sales: forbidden at once; a planner: read', () => {
    expect(SALES).not.toContain('planning.view')
    expect(PLANNER).toContain('planning.view')
    expect(allocationReads(SALES)).toBe('forbidden')
    expect(allocationReads(PLANNER)).toBe('read')
    expect(boardReads(SALES)).toBe('forbidden')
    expect(boardReads(PLANNER)).toBe('read')
    expect(cutPlanHeld(leatherCan(SALES))).toBe('error.forbidden')
    expect(cutPlanHeld(leatherCan(PLANNER))).toBeNull()
    expect(calendarPrintHeld(settingsCan(SALES))).toBe('ps.problem.forbidden')
    expect(calendarPrintHeld(settingsCan(PLANNER))).toBeNull()
  })

  it('Lines & subcontractors and the board set "forbidden" and return before GET /planning/settings; the board asks no what-if either', () => {
    for (const [file, helper] of [
      ['../allocation/AllocationPage.tsx', 'allocationReads'],
      ['./BoardPage.tsx', 'boardReads'],
    ] as const) {
      const page = source(file)
      expect(page, file).toContain(`const reads = ${helper}(session.permissions)`)
      expect(page, file).toMatch(
        /useEffect\(\(\) => \{\s*if \(reads !== 'read'\) \{\s*setSites\(\{ status: 'error', problem: reads \}\)\s*setRead\(\{ status: 'error', problem: reads \}\)\s*return\s*\}\s*let gone = false\s*listPlanningSites\(api,/,
      )
      expect(page, file).toContain('}, [api, reads, session.company?.id])')
    }
    expect(source('./BoardPage.tsx')).toContain("if (controls.whatIf && reads === 'read') void loadWhatIf(controls.whatIf)")
  })

  it('the cut plan and the plant calendar on paper say their "forbidden" words and return before any read', () => {
    const cut = source('../leather/print/CutPlanPrint.tsx')
    expect(cut).toContain('const held = cutPlanHeld(leatherCan(session.permissions))')
    expect(cut).toMatch(/if \(held\) \{\s*setModel\(\{ need: null, problem: held, controls, printedAt: new Date\(\)\.toISOString\(\) \}\)\s*return\s*\}\s*let live = true\s*const siteOf = /)
    const calendar = source('../settings/print/CalendarPrint.tsx')
    expect(calendar).toContain('const held = calendarPrintHeld(settingsCan(session.permissions))')
    expect(calendar).toMatch(/if \(held\) \{\s*setLoad\(\{ status: 'error', problem: held \}\)\s*return\s*\}\s*let live = true\s*setLoad\(\{ status: 'loading' \}\)/)
  })

  it('the state each shows is its own "forbidden" words, in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(draw(allocationScreen, caseOf(allocationScreen, 'no-permission'), locale)).toContain(html(words(locale, 'planning-allocation', 'error.forbidden')))
      expect(draw(boardScreen, caseOf(boardScreen, 'no-permission'), locale)).toContain(html(words(locale, 'planning-board', 'error.forbidden')))
      expect(draw(cutPlanScreen, { ...caseOf(cutPlanScreen, 'error'), problem: cutPlanHeld(leatherCan(SALES)) }, locale)).toContain(html(words(locale, 'planning-leather', 'error.forbidden')))
      expect(draw(calendarScreen, { ...caseOf(calendarScreen, 'error'), load: { status: 'error' as const, problem: calendarPrintHeld(settingsCan(SALES))! } }, locale)).toContain(
        html(words(locale, 'planning-settings', 'ps.problem.forbidden')),
      )
    }
    // The design's "No permission" cases are exactly the state the pages now set at once.
    expect(caseOf(allocationScreen, 'no-permission').view.read).toEqual({ status: 'error', problem: 'forbidden' })
    expect(caseOf(boardScreen, 'no-permission').read).toEqual({ status: 'error', problem: 'forbidden' })
  })
})
