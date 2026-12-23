import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from './flow-words'
import { ANSWER_TONE, SECTION_MARKS, sectionMarkOf } from './marks'
import { NextBox } from './view/overview/FlowParts'

/**
 * owb-of-lm8 (LOOK MATCH; prototype rec.js productionTab, changesTab, moneyTab, files.js, custBody people) — the order's tabs and the
 * customer's People & addresses tab laid out as the prototype on the real page (the flow's reads): two columns each from the top, ONE
 * tinted answer line on Money, Files and People; the marks of every section; the designer's next box ("Sales prints …").
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-of-lm8: the marks and the answer tones', () => {
  it('every marked section has its icon and a DS group tone; a design case (no flow) draws no mark', () => {
    for (const [id, mark] of Object.entries(SECTION_MARKS)) {
      expect(mark.icon, id).toBeTruthy()
      expect(['slate', 'blue', 'emerald', 'yellow', 'orange', 'red', 'violet', 'pink', 'cyan', 'purple'], id).toContain(mark.tone)
    }
    expect(sectionMarkOf(null, 'now')).toEqual({})
    expect(sectionMarkOf({}, 'now').tone).toBe('red')
    expect(ANSWER_TONE.warning).toBe('yellow')
    expect(ANSWER_TONE.danger).toBe('red')
  })
})

describe('owb-of-lm8: the layouts on the real page', () => {
  it('Production: Problems & holds over Dates & plan, then Materials over What we make it to (two columns); today\'s layout without the flow', () => {
    const tab = read('./view/ProductionTab.tsx')
    const cols = tab.slice(tab.indexOf('<div className="fw-pt-pairs fw-pt-cols">'))
    const at = ['<ProblemsSection', '<DatesSection', '<MaterialsSection', '<MakeToSection'].map((part) => cols.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(tab).toContain('{model.flow ? (')
  })
  it('Changes: Can it still change? | Customer\'s agreement side by side', () => {
    const tab = read('./changes/view/ChangesTab.tsx')
    expect(tab.indexOf('<div className="fw-pt-pairs fw-pt-cols">')).toBeLessThan(tab.indexOf('<FreezeSection'))
  })
  it('Money and Files: the tab\'s head is ONE tinted answer line (the money wall once under it)', () => {
    expect(read('./money/view/MoneyHead.tsx')).toContain('<AnswerLine icon={<Banknote aria-hidden />}')
    // owr-s2-f3 (row 34): + the lines that still wait for a file (they count in the answer line).
    expect(read('./view/FilesTab.tsx')).toContain('<FilesHead read={files.read} marked={model.flow} waits={waits.length} />')
  })
  it('the customer\'s People & addresses: ONE answer line, the marks, Addresses | Riders side by side, the factory\'s people as letter faces', () => {
    const base = '../../customers/record/view/people/'
    expect(read(`${base}PeopleAnswer.tsx`)).toContain('<AnswerLine')
    expect(read(`${base}PeopleTab.tsx`)).toContain('<div className="fw-pt-pairs fw-pt-cols">')
    expect(read(`${base}PeopleSection.tsx`)).toContain("icon: <Users aria-hidden />, tone: 'blue' as const")
    expect(read(`${base}FactoryPeopleCard.tsx`)).toContain('<Avatar name={person.name} size="sm" />')
  })
})

describe('owb-of-lm8: the designer\'s next box', () => {
  it('who does not print reads "Sales prints the pages and starts the work."; who prints reads the act', () => {
    expect(html(createElement(NextBox, { life: 'CONFIRMED', printsNot: true }))).toContain('Sales prints the pages and starts the work.')
    expect(html(createElement(NextBox, { life: 'CONFIRMED' }))).toContain('Print and start the work: the pages and the basket cards.')
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['lm.next.salesPrints'], locale).toBeTruthy()
  })
})
