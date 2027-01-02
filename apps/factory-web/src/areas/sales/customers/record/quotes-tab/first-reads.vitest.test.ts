import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BeforeOrderCountsAnswer } from '@nexus/factory-domain/sales/before-order/contracts'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { bandOf, closedToCome, DOORS, sectionReads, termsOfDoor, type Door, type TabFacts } from './band'
import { QuotesTabFrame, TabSection } from './view/QuotesTabParts'

/** The tab while it is read for the first time: what has no size yet keeps what stands under it unseen, and what is known before has its place. */

const COUNTS = {
  groups: { WRITING: 0, TO_ANSWER: 1, PREPARING: 2, APPROVAL: 0, WAITING_CUSTOMER: 0, ORDER_WAITS: 0, WON: 1, MOVED: 0, LOST: 0 },
  openQuotes: 2,
  byKind: { quotes: { PREPARING: 2, APPROVAL: 0, WAITING_CUSTOMER: 0, ORDER_WAITS: 0, WON: 1, LOST: 0 }, requests: { TO_ANSWER: 1, WAITING_CUSTOMER: 0, WON: 0, MOVED: 0, LOST: 0 }, portalOrders: { TO_ANSWER: 0, WON: 0, MOVED: 0, LOST: 0 }, drafts: 0 },
  sampleRounds: 0,
} as unknown as BeforeOrderCountsAnswer
const RIGHTS = { quotes: true, requests: true, drafts: true, samples: true, newQuote: true, newRequest: true }
const facts = (more: Partial<TabFacts> = {}): TabFacts => ({ counts: null, failed: false, door: null, terms: termsOfDoor(more.door ?? null), rights: RIGHTS, room: 1100, hrefs: Object.fromEntries(DOORS.map((door) => [door, `?group=${door}`])) as Record<Door, string>, everything: '?', prefix: '/w/SEED', ...more })
const draw = (node: ReactNode, locale: (typeof LOCALES)[number] = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['before-order', 'parties', 'orders-sheet']) }, node))
const section = (tab: TabFacts, reads: boolean, locale?: (typeof LOCALES)[number]) => draw(createElement(TabSection, { kind: 'quotes', customer: 'Seed Customer One', tab, reads }, 'THE LIST'), locale)
const frame = (tab: TabFacts, locale?: (typeof LOCALES)[number]) =>
  draw(createElement(QuotesTabFrame, { model: { partyId: 'p-1', customer: 'Seed Customer One', tab, band: bandOf(tab.counts, tab.rights, tab.door) }, incoming: 'INCOMING', quotes: 'QUOTES', drafts: null }), locale)
const MARK = 'class="fw-first-read"'
const PLACE = /<span class="fw-kept-place" aria-hidden="true" inert="">/

describe('a section has its size when its counts, its rows and its words are here', () => {
  it('the counts may still fold it to one line: it waits for them; counts that failed fold nothing', () => {
    expect(sectionReads(facts(), 'list', true)).toBe(true)
    expect(sectionReads(facts({ counts: COUNTS }), 'list', true)).toBe(false)
    expect(sectionReads(facts({ failed: true }), 'list', true)).toBe(false)
  })
  it('a list that is not drawn yet; a folded section has no list to wait for', () => {
    expect(sectionReads(facts({ counts: COUNTS }), 'list', false)).toBe(true)
    for (const state of ['folded', 'none', 'onlyClosed'] as const) expect(sectionReads(facts({ counts: COUNTS }), state, false)).toBe(false)
  })

  it('the mark stands in the section that is read, and what stands under that section waits (the rule of lib/stand-still)', () => {
    expect(section(facts(), true)).toMatch(/^<section class="fw-qt-section"[^>]*><span hidden="" class="fw-first-read"><\/span>/)
    expect(section(facts({ counts: COUNTS }), false)).not.toContain(MARK)
    expect(frame(facts())).toMatch(/^<div class="fw-qt fw-stand-still">/)
    // Four lists that wait for each other are a page that comes late: never longer than half a second.
    expect(readFileSync(new URL('./quotes-tab.css', import.meta.url), 'utf8')).toMatch(/\.fw-qt \{[^}]*--fw-still: 0\.5s;/)
  })

  it('the live tab says so for both lists: rows or a failed read, and the words the list draws with', () => {
    const tab = readFileSync(new URL('../QuotesIncomingTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('useListReads(tab, state, model.rows.items !== null || model.rows.problem !== null, QUOTES_LIST_WORDS)')
    expect(tab).toContain('useListReads(tab, state, model.list !== null || !!model.problem, INCOMING_LIST_WORDS)')
    // The first reading only: a list that is read again (another door, a live change) keeps the page as it stands.
    expect(tab).toContain('return useFirstReads(sectionReads(tab, state, answered && wordsHere))')
  })
})

describe('what comes with the counts has its place before', () => {
  it("a section's count: nobody reads it until it is true", () => {
    for (const locale of LOCALES) expect(section(facts(), true, locale)).toMatch(new RegExp(`<p class="fw-qt-quiet">${PLACE.source}`))
    expect(section(facts(), true)).toContain('1 not closed')
    expect(section(facts({ counts: COUNTS }), false)).toContain('<p class="fw-qt-quiet">2 not closed')
    for (const tab of [facts({ counts: COUNTS }), facts({ failed: true })]) expect(section(tab, false)).not.toMatch(PLACE)
  })

  it("the band's row of closed groups: those the reader will see, gone when the counts are here or failed", () => {
    expect(closedToCome(facts())).toEqual(['WON', 'MOVED', 'LOST'])
    expect(closedToCome(facts({ rights: { ...RIGHTS, requests: false } }))).toEqual(['WON', 'LOST'])
    expect(closedToCome(facts({ counts: COUNTS }))).toEqual([])
    expect(closedToCome(facts({ failed: true }))).toEqual([])
    const notes = new RegExp(`<div class="fw-cb-notes">${PLACE.source}<span class="fw-cb-closed">`)
    for (const locale of LOCALES) expect(frame(facts(), locale)).toMatch(notes)
    expect(frame(facts({ counts: COUNTS }))).not.toMatch(PLACE)
    expect(frame(facts({ failed: true }))).not.toMatch(PLACE)
  })

  it('the room of the tab is measured before the first picture, so a phone never shows the long words first', () => {
    const hook = readFileSync(new URL('./use-quotes-tab.ts', import.meta.url), 'utf8')
    expect(hook).toMatch(/useLayoutEffect\(\(\) => \{\s+const root = rootRef\.current/)
  })
})
