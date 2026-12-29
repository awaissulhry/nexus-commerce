import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PROBLEM_ANSWERS } from '@nexus/factory-domain/quality/problems/rules'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { queueItem } from '../../home/today/links'
import { PROBLEMS_PAGE, problemTabsFor } from '../_tabs/ProblemTabs'
import { designScreen } from './fixtures'
import { chipsOf, departmentsOf, NEW_PROBLEM, NO_DRAFT, NS, ownTab, piecesOf, problemOf, raiseHeld, showsIn, stepOf } from './model'

/** Problems: whose tabs stand, what a chip shows, what the window asks, what went wrong in plain words, and every view in both languages. */

const refusal = (path: string, kind: 'conflict' | 'invalid' = 'conflict') => new ApiError(kind, 409, 'x', 'server words', null, [{ path, message: 'server words' }])
const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'quality', 'ds-words', NS]) }, createElement(designScreen.view as never, { model: caseOf(id) } as never)))

describe('the tabs', () => {
  it('are only those the person may read; an asked one they may not read falls back to their first', () => {
    expect(problemTabsFor(['quality.ncr.view', 'quality.holds.view', 'production.scrap.view', 'production.calls.view'])).toEqual(['decide', 'hold', 'work', 'done', 'floor'])
    expect(problemTabsFor(['workorders.view'])).toEqual(['hold'])
    expect(problemTabsFor(['orders.view'])).toEqual([])
    expect(ownTab('floor', ['decide', 'hold', 'done'])).toBe('decide')
    expect(ownTab(null, ['hold'])).toBe('hold')
    expect(ownTab('work', ['hold', 'work'])).toBe('hold')
  })
})

describe('the list', () => {
  it('shows by where it was found; the chips stand only when they part the list', () => {
    const problems = caseOf('list').list!.problems
    expect(problems.filter((one) => showsIn(one, 'supplier')).map((one) => one.id)).toEqual(['2'])
    expect(problems.filter((one) => showsIn(one, 'floor')).map((one) => one.id)).toEqual(['1', '3'])
    expect(chipsOf(problems)).toEqual(['all', 'mine', 'floor', 'supplier'])
    expect(chipsOf(problems.slice(2))).toEqual([])
    expect(piecesOf({ quantity: '14.0000' })).toBe('14')
    expect(piecesOf({ quantity: '100' })).toBe('100')
  })
})

describe('an answer', () => {
  it('goes back to the proposed step; the choice names departments, not steps', () => {
    const detail = caseOf('answer').detail!
    expect(stepOf(detail, NO_DRAFT)?.id).toBe('o3')
    expect(stepOf(detail, { ...NO_DRAFT, stepId: 'o1' })?.department).toBe('Cutting')
    expect(departmentsOf(detail).map((one) => one.name)).toEqual(['Cutting', 'Patch & print', 'Stitching'])
  })

  it('shows no press to who may only read, and whom to ask; the second person sees the yes, who answered does not', () => {
    const reader = draw('reader')
    expect(reader).toContain('Ask Quinn Quality, Mario Production')
    expect(reader).not.toContain('It is no problem')
    expect(draw('yes')).toContain('Yes, do it')
    expect(draw('waits')).not.toContain('Yes, do it')
    expect(draw('waits')).toContain('Take it back')
  })
})

it('a plain hold is let go in one press; a quality hold goes to its own checks, one of a problem to its answer', () => {
  const html = draw('hold')
  expect(html).toContain('/w/SEED-A/quality/ncr/decide?problem=1')
  expect(html).toContain('/w/SEED-A/quality/holds?open=h3')
  expect(html).not.toContain('/w/SEED-A/quality/holds?open=h4')
  expect(html).toContain('Quality lets it go')
})

it('Today opens an answer that waits for a yes at the page where the yes is one press', () => {
  const row = { kind: 'NCR_DECISION', key: 'k', decide: null, companyId: 'c', siteId: 's', record: { type: 'Nonconformance', id: 'n 1', label: 'SEED-NCR-1' } }
  expect(queueItem(row as never, '/w/SEED-A', new Set([PROBLEMS_PAGE])).href).toBe('/w/SEED-A/quality/ncr/decide?problem=n%201')
})

it('the new problem asks one line; to stop something it asks its code', () => {
  expect(raiseHeld(NEW_PROBLEM)).toBe('raise.heldTitle')
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain' })).toBeNull()
  // Several plants and none chosen at the top: the window asks, and never takes the first by itself.
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain' }, 2)).toBe('raise.heldPlant')
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain', siteId: 'a' }, 2)).toBeNull()
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain', code: 'SEED-B-1' }, 2)).toBeNull()
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain', stop: true })).toBe('raise.heldCode')
  expect(raiseHeld({ ...NEW_PROBLEM, title: 'A stain', quantity: 'two' })).toBe('raise.heldQuantity')
})

it('a press that did not work says why in the person’s words', () => {
  expect(problemOf(new Error('x'))).toBe('problem.other')
  expect(problemOf(refusal('refusal/PROBLEM_OWN_ANSWER'))).toBe('problem.PROBLEM_OWN_ANSWER')
  expect(problemOf(refusal('refusal/SOMETHING_NEW'))).toBe('problem.moved')
  expect(problemOf(refusal('body/code', 'invalid'))).toBe('problem.code')
})

describe('the words', () => {
  it('every answer has its words in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [NS])[NS]!)
      for (const answer of PROBLEM_ANSWERS) for (const key of [`answer.${answer}`, `answer.${answer}sub`]) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })

  for (const locale of LOCALES) {
    it(`draws every case in ${locale} with no key and no placeholder left`, () => {
      const groups = [...new Set(Object.keys(messagesFor(locale, [NS])[NS]!).filter((key) => key.includes('.')).map((key) => key.split('.')[0]))]
      const left = new RegExp(`(?<![\\w.@/])(?:${groups.join('|')})\\.[a-zA-Z_]+`)
      for (const item of designScreen.cases) {
        const text = draw(item.id, locale).replace(/<[^>]*>/g, ' ')
        expect(left.exec(text)?.[0] ?? null, item.id).toBeNull()
        expect(/\{[a-zA-Z]+\}/.exec(text)?.[0] ?? null, item.id).toBeNull()
      }
    })
  }
})
