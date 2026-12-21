import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { messagesFor } from '../../../../lib/i18n/messages'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { DraftOverview } from './view/DraftOverview'

/**
 * FR-12 (fix round 2026-12-21, R2 #1 + seen 4) — the office's request page (a Draft / Sent order, `/sales/orders/new?draft=`) at 390 px:
 * "Give the graphics to the designer" ran past the People card. The narrow-card rule that puts People's doors on their own row, the card's
 * width, wrapping inside it (people.css, owr-s2-44 item 4c) matched only `.fw-so-people.fw-ro-marked` — the confirmed order's card. The
 * request page's People card had no hook and did not load people.css; and `.fw-flow-peopledoors` was styled twice (flex, then
 * inline-flex). Now the draft card carries the same hook and loads the same stylesheet, and the doors are ONE rule: a wrapping flex row.
 * Written, not run (Owner rule: checks at the end).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (locale: 'en' | 'it', node: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'orders']) }, node))
const record = kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', requestedDate: '2027-01-01', customerRef: 'PO-ESEMPIO-1' } })
const base = { record, life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' }

describe('FR-12 (R2 #1) — the request page\'s People card is the confirmed order\'s: the same hook, the same narrow-card rule', () => {
  it('DraftOverview gives the People card `fw-so-people` and loads people.css', () => {
    const view = read('./view/DraftOverview.tsx')
    expect(view).toContain("import '../../record/view/overview/people.css'")
    expect(view).toMatch(/<OverviewCard\s+className="fw-so-people"[^\n]*\n\s*icon=\{<Users aria-hidden \/>\}\s*tone="blue"\s*count=\{people\.length \|\| null\}/)
  })

  it('drawn (en, it): ONE People card, the kit\'s marked card with the hook beside it — what people.css reaches', () => {
    for (const locale of ['en', 'it'] as const) {
      const out = html(locale, createElement(DraftOverview, { ...base, people: [] }))
      expect(out.match(/fw-so-people/g), locale).toHaveLength(1)
      expect(out, locale).toMatch(/<div class="nds-card pad fw-so-people fw-ro-marked"[^>]*><div class="fw-ro-head is-marked">/)
    }
  })

  it('people.css: in a narrow card (≤ 520 px, the kit\'s container) the doors take the row under the head, the card\'s width, and wrap', () => {
    const css = read('../record/view/overview/people.css')
    expect(css).toMatch(/@container fw-so-ov-card \(max-width: 520px\) \{\s*\.fw-so-people\.fw-ro-marked > \.fw-ro-head > \.fw-flow-peopledoors \{\s*order: 1;\s*flex: 1 1 100%;\s*min-width: 0;\s*max-width: 100%;\s*flex-wrap: wrap;/)
    // the confirmed order's card keeps its hook: one rule for both pages
    expect(read('../record/view/overview/PeopleCard.tsx')).toContain('className="fw-so-people"')
  })
})

describe('FR-12 (R2 seen 4) — People\'s doors are ONE rule: a wrapping flex row', () => {
  it('flow-parts.css styles `.fw-flow-peopledoors` once, as flex with wrap; no second inline-flex copy', () => {
    const css = read('../record/view/overview/flow-parts.css')
    const rules = css.match(/\.fw-flow-peopledoors\s*\{[^}]*\}/g) ?? []
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatch(/display:\s*flex;/)
    expect(rules[0]).toMatch(/flex-wrap:\s*wrap;/)
    expect(rules[0]).not.toContain('inline-flex')
    // the doors are still drawn in that box, on both pages (FlowParts' PeopleDoors)
    expect(read('../record/view/overview/FlowParts.tsx')).toContain('<div className="fw-flow-peopledoors">')
  })
})
