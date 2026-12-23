import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Route } from 'lucide-react'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { OverviewCard } from '../../../../../../lib/record-overview/Overview'
import { AnswerLine, Section, SectionCount } from '../../../../../../lib/record-sections/Kit'
import { ORDER_FLOW_NS } from '../../flow-words'
import { LinesWhere, NextBox, lifeStepsOf } from './FlowParts'

/**
 * owb-of-lm2 (LOOK MATCH; the Owner 2026-11-28: "the exact replicate" of the prototype) — the order page's Overview and the section
 * marks every tab shares: the tinted icon tile, the count chip (no zero), the ONE answer line, the order's five steps, the next box
 * with Pieces · Promised · Open points, the lines and where each is, the cards in the design's order, the band's customer words and
 * faces, and no "0" on a tab.
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-of-lm2: the section marks (prototype rec.js sec, answerLine)', () => {
  it('a marked section draws the tile in its tone, the title, the count and the answer under the head', () => {
    const out = html(createElement(Section, { id: 'now', title: 'Production now', icon: createElement(Route), tone: 'orange', count: 3, answer: 'Cutting next.', children: null }))
    expect(out).toContain('fw-sec-tile fw-sec-tone-orange')
    expect(out).toContain('fw-sec-n')
    expect(out).toContain('>3<')
    expect(out).toContain('fw-pt-answer is-lead')
  })
  it('a section without its mark keeps today\'s head (no tile, no count)', () => {
    const out = html(createElement(Section, { id: 'now', title: 'Production now', answer: 'Cutting next.', children: null }))
    expect(out).not.toContain('fw-sec-tile')
    expect(out).not.toContain('is-lead')
  })
  it('the count chip shows no zero and no empty count', () => {
    expect(html(createElement(SectionCount, { count: 0 }))).toBe('')
    expect(html(createElement(SectionCount, { count: null }))).toBe('')
    expect(html(createElement(SectionCount, { count: 2 }))).toContain('fw-sec-n')
  })
  it('the answer line is one tinted card with its tile, its sentence and its doors', () => {
    const out = html(createElement(AnswerLine, { icon: createElement(Route), tone: 'yellow', doors: createElement('button', null, 'Add a line'), children: '3 pieces · 3 lines.' }))
    expect(out).toContain('fw-sec-ans fw-sec-tone-yellow')
    expect(out).toContain('3 pieces · 3 lines.')
    expect(out).toContain('Add a line')
  })
  it('an Overview card takes the same marks (one look); without them it is today\'s card', () => {
    expect(html(createElement(OverviewCard, { title: 'People', icon: createElement(Route), tone: 'blue', count: 4, answer: null }))).toContain('fw-sec-tile fw-sec-tone-blue')
    expect(html(createElement(OverviewCard, { title: 'People' }))).not.toContain('fw-sec-tile')
  })
})

describe('owb-of-lm2: Where it is now (prototype ui.js lifeLine, rec.js nextBox, whereTable)', () => {
  it('the five steps: done before the life, now at it, to come after; a draft has none done; a withdrawn order has no steps', () => {
    expect(lifeStepsOf('SENT').map((step) => [step.id, step.state, step.current])).toEqual([
      ['SENT', 'todo', true],
      ['CONFIRMED', 'todo', false],
      ['IN_PRODUCTION', 'todo', false],
      ['SHIPPED', 'todo', false],
      ['DELIVERED', 'todo', false],
    ])
    expect(lifeStepsOf('CONFIRMED').filter((step) => step.state === 'done').map((step) => step.id)).toEqual(['SENT'])
    expect(lifeStepsOf('IN_PRODUCTION').find((step) => step.current)?.id).toBe('IN_PRODUCTION')
    expect(lifeStepsOf('AT_OUR_WAREHOUSE').find((step) => step.current)?.id).toBe('SHIPPED')
    expect(lifeStepsOf('DELIVERED').every((step) => step.state === 'done')).toBe(true)
    expect(lifeStepsOf('DRAFT').some((step) => step.current || step.state === 'done')).toBe(false)
    expect(lifeStepsOf('WITHDRAWN')).toEqual([])
  })
  it('the next box says the step and the three facts: Pieces · Promised · Open points', () => {
    const out = html(createElement(NextBox, { life: 'CONFIRMED', tone: 'emerald', facts: [{ label: 'Pieces', value: '3' }, { label: 'Promised', value: '18/12/2026' }, { label: 'Open points', value: '5' }] }))
    expect(out).toContain('Next step')
    expect(out).toContain('Print and start the work: the pages and the basket cards.')
    expect(out).toContain('Open points')
    expect(out).toContain('fw-sec-tone-emerald')
  })
  it('the lines and where each is: Not started (sent) · Waits for the print (confirmed); no line, no table', () => {
    const lines = [{ id: 'l1', name: 'Seed leather jacket · Black', pieces: 8, picture: null }]
    expect(html(createElement(LinesWhere, { lines, life: 'SENT' }))).toContain('Not started')
    const confirmed = html(createElement(LinesWhere, { lines, life: 'CONFIRMED' }))
    expect(confirmed).toContain('Waits for the print')
    expect(confirmed).toContain('Progress by line')
    expect(confirmed).toContain('8 pieces')
    expect(html(createElement(LinesWhere, { lines: [], life: 'CONFIRMED' }))).toBe('')
  })
  it('the card is the design\'s with the flow\'s reads: tile in the life\'s tone, "Confirmed: waits for the print." as the answer, Open production in production', () => {
    const where = read('./WhereCard.tsx')
    // gh-s1-walk2-order (E19): "Confirmed: waits for the print" only before the first print (FlowParts confirmedPlaceKeysOf).
    expect(where).toContain('confirmedPlaceKeysOf(printed).map((key) => cells.life(key))')
    expect(where).toContain("f('lm.where.openProduction')")
    expect(where).toContain("{ label: f('lm.facts.open'), value: open === null ? '—' : String(open) }")
    // the stage set by hand stays only for who may set it (or while one stands)
    expect(where).toContain("const showStages = Boolean(hand) || (!byBaskets && (Boolean(stepPicks) || (handDoor?.kind === 'set' && !handDoor.held)))")
    expect(where).toContain("stage={!showStages && handDoor?.kind === 'set' ?") // its door is then in the card's More menu
    // no moves row while every move is held (sales)
    expect(where).toContain('!(quietWhenHeld && moves.shown.every((move) => move.held)) ? moves : null')
  })
})

describe('owb-of-lm2: the Overview in the design\'s order, the band, the tabs', () => {
  it('Where it is now, Progress by line only in production, the message | what waits · the dates · the facts with their links', () => {
    const tab = read('../OverviewTab.tsx')
    // Five cards: where it is (its lines under it), the customer's message | what waits, the dates, the facts with the links under them.
    const flow = tab.slice(tab.indexOf('function FlowOverview('))
    const order = ['<BeforePrintPart', '<WhereCard', '<FlowProgressCard', '<MessageSection', '<RequestsCard', '<DatesCard', '<FactsCard', '<LinkedCard'].map((part) => flow.indexOf(part))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // owr-ord-fin1 (pin moved; prototype rec.js:103): in production the design's own "Progress by line" (lines, basket, worker).
    expect(tab).toContain("{life === 'IN_PRODUCTION' ? <FlowProgressCard order={order} model={model} /> : null}")
  })
  it('the band: "number · subject", the customer in plain words, the design\'s tags only; People as letter faces; no zero on a tab', () => {
    const view = read('../OrderRecordView.tsx')
    // owb-of-lm20 (pin moved): the customer is the design band's `ref` (plain words after the title), no longer inside the title.
    // The band has the order's one menu on every tab, and its Chat (`chatInBand`, W12: the design draws Chat on the order band only).
    // owr-s2-30 (pin moved; BASE's final look B-4, prototype rec.js:80 `custOf(o).name`): the customer's short name, else its legal name.
    // owr-s2-37a (pin moved): the same short name through the ONE rule customerNameOf (lib/order-cells).
    expect(view).toContain('...(model.flow ? { design: true, chatInBand: true, ref: order.party ? customerNameOf(order.party) : undefined /* owr-s2-37a: the ONE rule */ } : {})')
    // owr-s2-41 step 3 (pin moved, lead 04's decision (a)): the band's own People faces are the order chat's members once read (S1's ONE
    // people read, as BandPeopleFaces and the Overview card), the order read's names only before it.
    expect(view).toContain('faces={model.flow ? bandPeople.map((person) => person.name) : undefined')
    // owr-s2-42 item 2 (pin moved): through the People card's own rule `orderPeopleOf` (each named, not hidden member once): ONE number.
    expect(view).toContain("const bandPeople: readonly { readonly name: string }[] = flowMembers?.state === 'ready' ? orderPeopleOf(flowMembers.people, () => '') : order.people")
    expect(view).toContain("return flow && count === 0 ? null : count")
    expect(read('../../band/view/BandParts.tsx')).toContain('<Avatar key={`${index}:${name}`} name={name} size="sm" />')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['lm.steps.list', 'lm.steps.done', 'lm.steps.now', 'lm.steps.todo', 'lm.where.notStarted', 'lm.where.waitsPrint', 'lm.where.lines', 'lm.where.picture', 'lm.where.piece', 'lm.where.where', 'lm.where.pieces_one', 'lm.where.pieces_other', 'lm.where.openProduction', 'lm.where.allLines', 'lm.facts.pieces', 'lm.facts.promised', 'lm.facts.open', 'lm.asks.yours_one', 'lm.asks.yours_other', 'lm.asks.nothing', 'lm.asks.all', 'lm.people.nobody', 'lm.dates.late', 'lm.dates.promised', 'lm.dates.none', 'lm.band.people_one', 'lm.band.people_other', ...ORDER_LIFE.map((life) => `next.${life}`)]
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

describe('the Overview asks the room it has', () => {
  it('two columns by the tab\'s own width (the chat beside the order takes some of the window\'s), and each card in a column reads its own', () => {
    const css = read('./flow-parts.css')
    expect(css).toMatch(/@container fw-so-ov \(min-width: 1120px\) \{\s*\.fw-flow-two \{ grid-template-columns/)
    expect(css).toMatch(/\.fw-flow-col > :not\(\.fw-flow-one\),\s*\.fw-flow-one > \* \{ container: fw-so-ov-card \/ inline-size; \}/)
    // Only what a person asked for by hand (less motion) reads the screen.
    expect(css.match(/@media[^{]*/g)?.map((rule) => rule.trim())).toEqual(['@media (prefers-reduced-motion: reduce)'])
    // One under the other: the steps and the next step stand before the picture.
    expect(css).toMatch(/max-width: 659px\) \{\s*\.fw-flow-hero \{ grid-template-columns: minmax\(0, 1fr\); \}\s*\.fw-flow-hero:not\(\.has-said\) > \.fw-flow-hero-side \{ order: -1; \}/)
  })
})
