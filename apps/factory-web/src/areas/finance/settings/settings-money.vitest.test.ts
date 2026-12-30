import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { minorOf } from './differences/view/DifferencesView'
import { designScreen } from './fixtures'
import { RULES_NEW, RULES_ON } from './reminders/demo/fixtures'
import { bodyOf, changed, draftOf, draftProblem, isProposal, openingOf, pctOf, withChange, withoutStep, withStep } from './reminders/model'
import { TOPICS_NEW, TOPICS_SET, topicsFor } from './topics/demo/fixtures'
import { isTopic, shownTopic, TOPICS, topicRows, topicsTouched } from './topics/model'

/** Settings › Money: the topics and what is true about each, the reminder steps as a draft, the small differences, in both languages. */

const rowsOf = (answer: Parameters<typeof topicRows>[0], costing = false) => topicRows(answer, { costing }, 'en')
const drawn = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  const View = designScreen.view as unknown as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: item.model })))
}

describe('the topics', () => {
  it('say what is ready and what is missing; a choice nobody has to make is neither', () => {
    expect(Object.fromEntries(rowsOf(TOPICS_SET, true).map((row) => [row.id, row.state]))).toEqual({ bank: 'ready', terms: 'ready', reminders: 'ready', deposits: 'ready', differences: 'ready', tax: 'ready', taxOffice: 'open', currencies: 'ready', suppliers: 'ready', costing: 'none' })
    expect(Object.fromEntries(rowsOf(TOPICS_NEW).map((row) => [row.id, row.word]))).toMatchObject({ bank: 'missing', reminders: 'off', differences: 'none', taxOffice: 'notLinked' })
  })
  it('what a role may not read is not there, and an amount without its right is said, never zero', () => {
    const rows = rowsOf(topicsFor('sales'))
    expect(rows.map((row) => row.id)).not.toContain('bank')
    expect(rows.find((row) => row.id === 'differences')).toMatchObject({ word: 'hidden', line: { key: 'topics.line.differences.hidden' } })
  })
  it('a company outside Italy has no tax office row', () => {
    expect(rowsOf({ ...TOPICS_SET, inItaly: false, topics: { ...TOPICS_SET.topics, taxOffice: null } }).map((row) => row.id)).not.toContain('taxOffice')
  })
  it('open the one the address names, else the first worth a look, else the first', () => {
    const rows = rowsOf(TOPICS_NEW)
    expect(shownTopic(rows, 'currencies')).toBe('currencies')
    expect(shownTopic(rows, 'costing')).toBe('bank')
    expect(shownTopic(rows.map((row) => ({ ...row, state: 'ready' as const })), null)).toBe('bank')
    expect(shownTopic([], null)).toBeNull()
    expect([isTopic('tax'), isTopic('x'), isTopic(null)]).toEqual([true, false, false])
    expect([topicsTouched({ type: 'receivables_settings.changed' }), topicsTouched({ type: 'e_invoicing.settings_changed' }), topicsTouched({ type: 'invoice.issued' })]).toEqual([true, true, false])
  })
  it('have their words in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['finance-setup'])['finance-setup']!)
      for (const topic of TOPICS) expect(t(`topics.name.${topic}`)).not.toBe(`topics.name.${topic}`)
      for (const answer of [TOPICS_SET, TOPICS_NEW, topicsFor('sales')]) for (const row of topicRows(answer, { costing: true }, locale)) {
        expect(t(row.line.key, row.line.params), row.line.key).not.toBe(row.line.key)
        expect(t(row.line.key, row.line.params)).not.toContain('{')
        if (row.state !== 'none') expect(t(`topics.word.${row.word}`)).not.toBe(`topics.word.${row.word}`)
      }
    }
  })
})

describe('the reminder steps', () => {
  it('a new factory looks at the ready steps: a proposal, 7 and 21 days by mail, 45 a call, no late interest', () => {
    const draft = draftOf(RULES_NEW)
    expect(isProposal(RULES_NEW)).toBe(true)
    expect(draft.steps.map((step) => [step.offsetDays, step.action])).toEqual([[7, 'EMAIL'], [21, 'EMAIL'], [45, 'CALL']])
    expect(draft.interest).toBe('NONE')
    expect(changed(RULES_NEW, draft)).toBe(false)
    expect(bodyOf(RULES_NEW, 'c', draft)).toMatchObject({ companyId: 'c', lateInterestMode: 'NONE', lateInterestAgreedPct: null, ladder: [{ offsetDays: 7, template: 'LATE_7', ownText: null }, { offsetDays: 21 }, { offsetDays: 45 }] })
    expect(bodyOf(RULES_NEW, 'c', draft)).not.toHaveProperty('version')
  })
  it('a save carries what the page does not show, the version and the own words', () => {
    const draft = withChange(draftOf(RULES_ON), 1, { en: '  Please pay this week:  ' })
    expect(changed(RULES_ON, draft)).toBe(true)
    expect(bodyOf(RULES_ON, 'c', draft)).toMatchObject({ version: 4, minimumAmount: 1000, ladder: [{ ownText: { it: 'forse vi è sfuggita questa fattura:', en: null } }, { ownText: { en: 'Please pay this week:', it: null } }, { ownText: null }] })
  })
  it('steps come one after the other; an own percent is above 0 and at most 100', () => {
    const start = draftOf(RULES_NEW)
    expect(draftProblem(start)).toBeNull()
    expect(draftProblem(withChange(start, 1, { offsetDays: 7 }))).toEqual({ key: 'reminders.problem.order', params: { step: 2 } })
    expect(draftProblem({ ...start, steps: [] })).toEqual({ key: 'reminders.problem.none' })
    expect(draftProblem({ ...start, interest: 'AGREED', pct: '' })).toEqual({ key: 'reminders.problem.pct' })
    expect([pctOf('8,5'), pctOf('8.5'), pctOf('0'), pctOf('101'), pctOf('x')]).toEqual(['8.5', '8.5', null, null, null])
    expect(withStep(start).steps.at(-1)).toMatchObject({ offsetDays: 52, action: 'EMAIL', template: 'LATE_30' })
    expect(withoutStep(start, 0).steps).toHaveLength(2)
  })
  it('show the sentence the mail has now, in the language of the reader', () => {
    const [first, second] = draftOf(RULES_ON).steps
    expect(openingOf(first!, 'it')).toBe('forse vi è sfuggita questa fattura:')
    expect(openingOf(first!, 'en')).toContain('according to our records')
    expect(openingOf(second!, 'it')).toContain('precedente sollecito')
  })
})

describe('the page', () => {
  it('Switch on is there for the owner only; finance reads whom to ask and may save the steps', () => {
    expect(drawn('reminders-new')).toContain('Switch on</button>')
    const finance = drawn('reminders-finance')
    expect(finance).not.toContain('Switch on</button>')
    expect(finance).toContain('Only the owner switches reminders on')
    expect(finance).toContain('Save</button>')
    const sales = drawn('reminders-sales')
    for (const word of ['Switch on</button>', 'Switch off</button>', 'Save</button>', 'Change the words']) expect(sales).not.toContain(word)
  })
  it('no amount reaches a reader without the price right', () => {
    // How much is the Owner's word; the others read it, and everybody reads who closed how much this month.
    expect(drawn('differences')).toMatch(/Demo Finance · 3 times · €\s2\.10 too little · €\s0\.05 too much/)
    expect(drawn('differences')).not.toContain('Only the Owner changes this')
    expect(drawn('differences-finance')).toContain('Only the Owner changes this')
    expect(drawn('differences-finance')).toContain('Nothing was closed this way this month')
    expect(drawn('differences-finance')).not.toContain('Up to (EUR)')
    expect(drawn('differences-sales')).toContain('your role does not show amounts')
    expect(drawn('differences-sales')).not.toMatch(/€|1[.,]00/)
  })
  it('the company outside Italy reads nothing of the tax office', () => {
    expect(drawn('abroad')).not.toContain('Tax office')
    expect(drawn('new-factory')).toContain('your bookkeeper sends the e-invoices')
  })
  it('leaves no key on screen in any new case', () => {
    for (const locale of LOCALES) for (const id of ['new-factory', 'abroad', 'reminders-new', 'reminders-on', 'reminders-finance', 'reminders-order', 'reminders-words', 'reminders-sales', 'differences', 'differences-finance', 'differences-sales']) expect(drawn(id, locale), `${id} ${locale}`).not.toMatch(/\b(?:topics|reminders|differences|deposits|stepUp|bank)\.[a-zA-Z]+/)
  })
})

describe('a small difference as typed', () => {
  it('reads both ways of writing cents; nothing typed is none; three decimals are no amount', () => {
    expect([minorOf('1'), minorOf('1,00'), minorOf('0.50'), minorOf(''), minorOf('1.005'), minorOf('abc')]).toEqual([100, 100, 50, null, undefined, undefined])
  })
})
