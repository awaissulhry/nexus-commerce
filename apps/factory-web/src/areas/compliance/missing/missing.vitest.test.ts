import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PAPER_ACTS, PAPERS } from '@nexus/factory-domain/compliance/missing/rules'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { paperTabsFor } from '../_tabs/PaperTabs'
import { designScreen, GLOVES, JACKET, SUIT } from './fixtures'
import { addHref, countOf, firstName, languagesOf, NS, problemOf } from './model'

/** Certificates & papers › Missing: which tabs a person has, in which languages a paper is made, and every view in both languages. */

const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words', NS]) }, createElement(designScreen.view as never, { model: designScreen.cases.find((one) => one.id === id)!.model })))
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

it('a person has the tabs of the pages they may read, Missing first', () => {
  expect(paperTabsFor(['compliance.certificates.view', 'quality.lots.view', 'compliance.register.view'])[0]).toBe('missing')
  expect(paperTabsFor(['quality.lots.view'])).toEqual(['tests'])
  expect(paperTabsFor(['orders.view'])).toEqual([])
})

describe('a missing paper', () => {
  it('is made in the languages that miss it, the maker’s own first', () => {
    expect(languagesOf({ languages: ['de', 'it', 'en'] }, 'it')).toEqual(['it', 'de', 'en'])
    expect(languagesOf({ languages: ['de'] }, 'it')).toEqual(['de'])
    expect(languagesOf({ languages: [] }, 'it')).toEqual(['it'])
  })
  it('opens the page where it is added, and names who is asked by their first name', () => {
    expect(addHref({ paper: 'CERTIFICATE' })).toBe('/compliance/certificates?new=1')
    expect(addHref({ paper: 'LABEL_TEMPLATE' })).toBe('/compliance/labels?new=1')
    expect(firstName(' Quinn Quality ')).toBe('Quinn')
    expect(countOf({ products: [GLOVES, JACKET, SUIT] })).toBe(6)
  })
  it('says why it could not be made', () => {
    const refused = (path: string) => new ApiError('conflict', 409, 'conflict', 'server words', null, [{ path, message: 'server words' }])
    expect(problemOf(refused('refusal/NO_CERTIFICATE'))).toBe('problem.NO_CERTIFICATE')
    expect(problemOf(refused('refusal/SOMETHING'))).toBe('problem.failed')
    expect(problemOf(new Error('x'))).toBe('problem.offline')
  })
})

it('who adds nothing sees who does and asks them, and never a button to make or add', () => {
  const asks = text(draw('asks'))
  expect(asks).toContain('Ask Quinn')
  expect(asks).toContain('Quinn Quality was asked on 22/12/2026')
  expect(asks).not.toMatch(/Make it|Add it|It is signed/)
  expect(text(draw('nobody'))).toContain('Nobody may add it yet')
})

it('says the law and what stops, in words', () => {
  const all = text(draw('all'))
  expect(all).toContain('The goods cannot leave without it. This is the law.')
  expect(all).toContain('The work cannot start without it. This is the law.')
  expect(all).toContain('Good today, but it ends before the goods leave')
  expect(all).toContain('missing in: IT, DE')
})

describe('the words', () => {
  for (const locale of LOCALES) {
    it(`are there for every paper and press, and every case draws in ${locale} with no key left`, () => {
      const messages = messagesFor(locale, [NS])[NS]!
      const t = createTranslator(locale, messages)
      for (const key of [...PAPERS.map((paper) => `paper.${paper}`), ...PAPER_ACTS.map((act) => `act.${act}`)]) expect(t(key, { who: 'x' }), key).not.toBe(key)
      const groups = [...new Set(Object.keys(messages).filter((key) => key.includes('.')).map((key) => key.split('.')[0]))]
      const left = new RegExp(`(?<![\\w.@/])(?:${groups.join('|')})\\.[a-zA-Z_]+`)
      for (const one of designScreen.cases) {
        const drawn = text(draw(one.id, locale))
        expect(left.exec(drawn)?.[0] ?? null, one.id).toBeNull()
        expect(/\{[a-zA-Z]+\}/.exec(drawn)?.[0] ?? null, one.id).toBeNull()
      }
    })
  }
})
