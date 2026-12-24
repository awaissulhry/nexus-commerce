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
import { fiveYearsAfter } from '../certificates/model'
import { FiveYears } from '../certificates/view/parts'
import { freshProgress, openWindow, register, standardOf, windowHeld, type Steps } from './certificate'
import { countOf, firstName, LABELS, languagesOf, NS, problemOf } from './model'

/** Certificates & papers › Missing: which tabs a person has, in which languages a paper is made, and every view in both languages. */

const draw = (id: string, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['certificates', 'shell', 'ds-words', NS]) }, createElement(designScreen.view as never, { model: designScreen.cases.find((one) => one.id === id)!.model })))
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
    expect(LABELS).toBe('/compliance/labels?new=1')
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
  // The print starts without the label's text, with a yes: only the label waits for it.
  const label = JACKET.papers.find((paper) => paper.paper === 'LABEL_TEMPLATE') ?? { ...JACKET.papers[0]!, paper: 'LABEL_TEMPLATE' as const, stops: ['PRODUCTION', 'LABELS'], endsBefore: false, languages: [] }
  const alone = { ...designScreen.cases.find((each) => each.id === 'all')!.model, all: { today: '2026-12-24', products: [{ ...JACKET, papers: [label] }], complete: 0, more: false } }
  const words = text(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['certificates', 'shell', 'ds-words', NS]) }, createElement(designScreen.view as never, { model: alone } as never))))
  expect(words).toContain('The label cannot be printed without it.')
  expect(words).not.toMatch(/The work cannot start|This is the law/)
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

describe('a certificate from its paper', () => {
  const style = { id: 's', code: 'S', name: 'S', companyId: null, sizes: [], mtmAllowed: true, ppeCategory: 'II', ppeStandard: 'EN 17092', ppeClass: 'AA', colourways: [] }
  const bodies = [{ id: 'b1', number: '0302', name: 'Seed Test House' }, { id: 'b2', number: '0197', name: 'Seed Institute' }] as never[]
  const PRODUCT = { style: { id: 'style-1', code: 'SEED-JKT-02', name: 'Seed Jacket', companyId: null } } as never
  const file = new File(['%PDF'], 'seed.pdf', { type: 'application/pdf' })
  const picked = async (one: File) => ({ name: one.name, contentType: one.type, size: one.size, bytes: new ArrayBuffer(1) })
  const full = () => {
    const open = openWindow(PRODUCT, 'c1', { style, bodies, register: [{ notifiedBodyNumber: '0197', createdAt: '2026-01-02' }, { notifiedBodyNumber: '0302', createdAt: '2025-01-02' }] as never[] })
    return { ...open, file, draft: { ...open.draft, number: 'SEED-1', validFrom: '2026-01-01', validTo: '2030-12-31' } }
  }

  it('fills in what the app knows: the part of the standard from the product’s class, the body of the newest certificate, the company', () => {
    const open = full()
    expect(open.draft).toMatchObject({ standard: 'EN 17092-3:2020', notifiedBodyNumber: '0197', holder: 'company:c1' })
    expect(open).toMatchObject({ bodyId: 'b2', mtmOffered: true, mtm: false })
    // The part the product names wins over its class; one that says neither is asked, never guessed.
    expect(standardOf({ ppeStandard: 'EN 17092-4', ppeClass: 'AA' })).toBe('EN 17092-4:2020')
    expect(standardOf({ ppeStandard: 'EN 17092', ppeClass: 'AAA' })).toBe('EN 17092-2:2020')
    expect(standardOf({ ppeStandard: 'EN 17092', ppeClass: null })).toBeNull()
    expect(windowHeld({ ...full(), draft: { ...full().draft, standard: '' } })).toMatchObject({ key: expect.stringContaining('standard') })
    // Never the dates or the number: they stand on the paper.
    expect(openWindow(PRODUCT, 'c1', { style, bodies, register: [] }).draft).toMatchObject({ number: '', validFrom: '', validTo: '', notifiedBodyNumber: '' })
  })

  it('gives the usual end in one press: five years, the longest the law allows, and says the day', () => {
    expect(fiveYearsAfter('2026-01-10')).toBe('2031-01-10')
    expect(fiveYearsAfter('')).toBeNull()
    expect(windowHeld({ ...full(), draft: { ...full().draft, validFrom: '2026-01-10', validTo: fiveYearsAfter('2026-01-10')! } })).toBeNull()
    const press = (from: string, to: string) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['certificates']) }, createElement(FiveYears, { from, to, onPick: () => undefined })))
    expect(press('2026-01-10', '')).toMatch(/5 years: .*2031/)
    expect(press('2026-01-10', '2031-01-10')).toBe('')
    expect(press('', '')).toBe('')
  })

  it('needs the paper itself and every field right, by the register’s own rules', () => {
    expect(windowHeld({ ...full(), file: null })).toBe('file')
    expect(windowHeld(full())).toBeNull()
    // Longer than the law allows.
    expect(windowHeld({ ...full(), draft: { ...full().draft, validTo: '2036-01-01' } })).toMatchObject({ key: expect.stringContaining('fiveYears') })
  })

  const scripted = (fails: string[] = []) => {
    const done: string[] = []
    let version = 1
    const step = (name: string) => async (...args: any[]) => {
      if (fails[0] === name) {
        fails.shift()
        throw new Error(name)
      }
      done.push(name === 'move' ? `move:${args[1]}` : name)
      version += 1
      return { id: 'cert', version } as never
    }
    const steps = { create: step('create'), update: step('update'), body: async (...args: any[]) => ((await step('body')(...args)) as { version: number }).version, pdf: step('pdf'), cover: step('cover'), move: step('move') }
    return { steps: steps as unknown as Steps, done }
  }

  it('runs the register’s own steps in their order, the register last', async () => {
    const { steps, done } = scripted()
    await register(steps, full(), freshProgress(), picked)
    expect(done).toEqual(['create', 'body', 'pdf', 'cover', 'move:issue'])
  })

  it('goes on where it stopped, corrects its own draft, and never makes a second one', async () => {
    const { steps, done } = scripted(['pdf', 'move'])
    const progress = freshProgress()
    const open = full()
    await expect(register(steps, open, progress, picked)).rejects.toThrow('pdf')
    await expect(register(steps, open, progress, picked)).rejects.toThrow('move')
    // A number that was wrong is put right in the window: the draft is corrected, the rest stands.
    await register(steps, { ...open, draft: { ...open.draft, number: 'SEED-2' } }, progress, picked)
    expect(done).toEqual(['create', 'body', 'pdf', 'cover', 'update', 'body', 'move:issue'])
  })
})
