import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { automationReads, NAMESPACE } from './model'

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B33): Admin › Approvals, automation & AI reached by its address. Each list is read only with
 * the right its read asks — Reminders & timers GET /alerts/rules (alerts.view, factory-api platform/alerts/manifest.ts), Approval
 * rules GET /approvals/rules and /approvals/kinds (approvals.view, platform/approvals/manifest.ts) — on open, on a live change and
 * on a reconnect (before, a live change or a reconnect read both lists again, the one not held answered 403). With neither right the
 * page shows its "Not yours to open" and asks nothing. Made-up rights.
 */

const source = readFileSync(new URL('./AutomationPage.tsx', import.meta.url), 'utf8')

describe('gh-b-11 — Automation asks a list only with the right its read needs', () => {
  it('Reminders & timers with alerts.view, Approval rules with approvals.view; neither: refused', () => {
    expect(automationReads(new Set(['alerts.view']))).toEqual({ timers: true, approvals: false, access: 'open' })
    expect(automationReads(new Set(['approvals.view']))).toEqual({ timers: false, approvals: true, access: 'open' })
    expect(automationReads(new Set(['alerts.view', 'alerts.rules.manage', 'approvals.view']))).toEqual({ timers: true, approvals: true, access: 'open' })
    // The menu's right alone reads nothing: the lists' reads ask alerts.view and approvals.view.
    expect(automationReads(new Set(['alerts.rules.manage']))).toEqual({ timers: false, approvals: false, access: 'refused' })
    expect(automationReads(new Set())).toEqual({ timers: false, approvals: false, access: 'refused' })
  })

  it('the first reads, the live re-reads and the reconnect ask a list only with its right', () => {
    expect(source).toMatch(/const reads = automationReads\(permissions\)\s*const timersAllowed = reads\.timers\s*const approvalsAllowed = reads\.approvals\s*const allowed = reads\.access === 'open'/)
    expect(source).toMatch(/useRules\(\{ api, enabled: timersAllowed,/)
    expect(source).toMatch(/useApprovalRules\(\{ api, enabled: approvalsAllowed,/)
    expect(source).toMatch(/const readSoon = \(\) => \{\s*if \(!timersAllowed\) return/)
    expect(source).toMatch(/if \(approvalsAllowed && \(type === 'approval\.rule_changed' \|\| type === 'approval\.requested'\)\) approvals\.refresh\(\)/)
    expect(source).toMatch(/onReconnect: \(\) => \{\s*readSoon\(\)\s*if \(approvalsAllowed\) approvals\.refresh\(\)\s*\}/)
    expect(source).toMatch(/\n\s*allowed,\n\s*\)/)
    expect(source).toMatch(/access: reads\.access,/)
  })

  for (const locale of LOCALES) {
    it(`with neither right the page shows its held state (${locale})`, () => {
      const View = designScreen.view as ComponentType<{ model: unknown }>
      const model = designScreen.cases.find((item) => item.id === 'no-permission')!.model
      const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
      const title = CATALOGUE[locale][NAMESPACE]!['refused.title']!
      expect(title.length).toBeGreaterThan(5)
      expect(html).toContain(title.replace(/'/g, '&#x27;'))
    })
  }
})
