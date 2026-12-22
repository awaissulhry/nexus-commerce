import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { orderRecord } from '../../portal/customer/orders/design-data'
import type { OrderLine } from '../../portal/customer/orders/api'
import { WhereLook, type WhereLookModel } from '../../portal/customer/orders/view/overview/LookWhere'
import { LinesWhere, WhereHero } from '../../areas/sales/orders/record/view/overview/FlowParts'
import { CATALOGUE } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import { LINES_IN_LEAD, linesLeftOut } from './where-lines'

/**
 * Owner round 2026-12-17 (Session 3, question 1 = A; pictures 01 and 04) — on a PC the design page is small beside the steps and the lead card
 * draws the first lines only, so the customer's message comes into sight at once. Made-up data only.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const WEB = '../../'
const rowsOf = (html: string) => html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>')).match(/<tr>/g)?.length ?? 0

describe('the small face: only in a lead card that asks for it', () => {
  const css = read('./small.css').replace(/\/\*[\s\S]*?\*\//g, '')
  it('every rule starts at `fw-mk-small`, inside a width rule: a phone, a narrow card and every other place stay as they were', () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((match) => match[1]!.trim())
    const rooms = selectors.filter((one) => one.startsWith('@'))
    expect(rooms).toEqual(['@container fw-so-ov-card (min-width: 660px)', '@container fw-so-ov-card (min-width: 1000px)', '@media (min-width: 900px)', '@media (min-width: 1180px)', '@container fw-dept-strip (min-width: 800px)'])
    for (const selector of selectors.filter((one) => !one.startsWith('@')).flatMap((one) => one.split(','))) expect(selector.trim()).toMatch(/^(\.fw-flow-hero\.fw-mk-small|\.fw-plk-hero\.fw-mk-small|\.fw-mk-small )/)
    // nothing stands outside the width rules
    let depth = 0
    for (const part of css.split(/(?=[{}])/)) {
      if (part.startsWith('{')) depth += 1
      if (part.startsWith('}')) depth -= 1
      const next = part.slice(1).trim()
      if (depth === 0 && next) expect(next).toMatch(/^@/)
    }
  })
  it('only the two lead cards carry the class; the design window, Zoom…, the big window and Production never do', () => {
    expect(read(`${WEB}areas/sales/orders/record/view/overview/FlowParts.tsx`).match(/fw-mk-small/g)).toHaveLength(2) // with and without a step by hand
    expect(read(`${WEB}portal/customer/orders/view/overview/LookWhere.tsx`).match(/fw-mk-small/g)).toHaveLength(1)
    for (const file of [
      'lib/mockup-view/MockupView.tsx',
      'lib/mockup-view/BigPageWindow.tsx',
      'lib/mockup-view/mockup-view.css',
      'portal/customer/orders/view/DesignWindow.tsx',
      'portal/customer/orders/view/ZoomPage.tsx',
      'portal/customer/orders/view/RequestTabs.tsx',
      'areas/sales/orders/record/view/overview/MockupPages.tsx',
      'areas/sales/orders/record/view/overview/ZoomPage.tsx',
      'areas/sales/orders/record/view/production/MakeToSection.tsx',
    ])
      expect(read(`${WEB}${file}`), file).not.toContain('fw-mk-small')
  })
  it('the office card wears it, with a step set by hand too', () => {
    const hero = (said: string | null) => render(createElement(WhereHero, { orderId: 'o-1', number: 'SO-1', read: null, life: 'CONFIRMED', departments: null, said }), 'en')
    expect(hero(null)).toContain('class="fw-flow-hero fw-mk-small"')
    expect(hero('Shipped')).toContain('class="fw-flow-hero fw-mk-small has-said"')
  })
})

describe('the office’s lines in the lead card', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l-${i}`, name: `Race suit ${i + 1}`, pieces: 8, picture: null }))
  const draw = (n: number) => render(createElement(LinesWhere, { lines: lines(n), life: 'CONFIRMED' }), 'en')
  it('the first two; the count beside the title is always the whole order’s', () => {
    expect(LINES_IN_LEAD).toBe(2)
    for (const n of [1, 2]) expect(rowsOf(draw(n))).toBe(n)
    for (const n of [3, 12]) {
      expect(rowsOf(draw(n)), String(n)).toBe(2)
      expect(draw(n)).toContain(`<span class="fw-sec-n">${n}</span>`)
      expect(textOf(draw(n))).not.toContain('Race suit 3')
    }
  })
  it('the button says the number only when lines are left out, in both languages, on the confirmed and the Draft / Sent page', () => {
    expect([1, 2, 3, 12].map(linesLeftOut)).toEqual([false, false, true, true])
    for (const file of ['areas/sales/orders/record/view/overview/WhereCard.tsx', 'areas/sales/orders/draft/view/DraftOverview.tsx'])
      expect(read(`${WEB}${file}`), file).toContain("{linesLeftOut(lines.length) ? f('lm.where.allLinesCount', { count: lines.length }) : f('lm.where.allLines')}")
    expect(CATALOGUE.en['order-record-flow']?.['lm.where.allLinesCount']).toBe('All {count} lines')
    expect(CATALOGUE.it['order-record-flow']?.['lm.where.allLinesCount']).toBe('Tutte le {count} righe')
  })
})

describe('the portal’s lead card', () => {
  const lineOf = (i: number): OrderLine => ({ ...orderRecord().lines[0]!, id: `l-${i}`, seq: i + 1 })
  const model = (n: number, life: WhereLookModel['life'] = 'confirmed'): WhereLookModel => ({ life, tone: 'emerald', head: 'Confirmed', line: null, cancelled: null, steps: [], next: 'The factory prints the pages and starts the work.', facts: { pieces: 96, promised: '—', open: 0 }, lines: Array.from({ length: n }, (_, i) => lineOf(i)), where: () => ({ words: 'The factory prepares it', tone: 'neutral' }), linesHref: '?tab=lines', info: '', failed: null })
  const draw = (n: number, locale: 'en' | 'it' = 'en') => render(createElement(WhereLook, { model: model(n) }), locale)
  it('the same small page and the same two lines; the true count; "All 12 lines"', () => {
    expect(draw(3)).toContain('class="fw-plk-hero fw-mk-small"')
    expect(rowsOf(draw(1))).toBe(1)
    expect(rowsOf(draw(12))).toBe(2)
    expect(draw(12)).toContain('<span class="fw-pord-sec-n">12</span>')
    expect(textOf(draw(12))).toContain('All 12 lines')
    expect(textOf(draw(12, 'it'))).toContain('Tutte le 12 righe')
    expect(textOf(draw(2))).toContain('All lines')
  })
  it('a line’s place in this table is never a warning: no line can hide one (a warning is a notice or a wait of the page)', () => {
    const place = read(`${WEB}portal/customer/orders/view/OverviewTab.tsx`)
    const rule = place.slice(place.indexOf('function placeOf('), place.indexOf('function paySentenceOf('))
    expect(rule.slice(rule.indexOf('{\n'))).not.toContain("'warning'")
  })
})
