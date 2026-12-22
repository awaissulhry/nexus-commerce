import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES, type Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { orderWaitingFor, waitWords } from '../../areas/quality/check/model'
import { ADD_PAPER_NS, fileProblem, slotsOf, uploadHeld } from './model'
import { AddPaperBody, type AddPaperModel } from './view/AddPaperView'

const papers = [
  { kind: 'DECLARATION_OF_CONFORMITY' as const, needed: ['it', 'en'], choices: [] },
  { kind: 'USER_INFORMATION' as const, needed: [], choices: ['de', 'en', 'it'] },
]
const model = (over: Partial<AddPaperModel> = {}): AddPaperModel => ({
  product: 'SEED-1 Seed jacket',
  slots: slotsOf(papers),
  files: {},
  done: [],
  problems: {},
  failed: null,
  may: true,
  busy: false,
  held: 'noFile',
  drafts: papers.map((paper) => ({ kind: paper.kind, href: `/w/A/compliance/declarations?new=1&style=s&newKind=${paper.kind}` })),
  ...over,
})
const draw = (over: Partial<AddPaperModel> = {}, locale: Locale = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [ADD_PAPER_NS, 'ds-words']) }, createElement(AddPaperBody, { model: model(over) }))).replace(/<!-- -->/g, '')

describe('what the window asks', () => {
  it('has one place for each language a paper is needed in, and one to choose the language where none is named', () => {
    expect(slotsOf(papers).map((slot) => [slot.key, slot.language])).toEqual([
      ['DECLARATION_OF_CONFORMITY:it', 'it'],
      ['DECLARATION_OF_CONFORMITY:en', 'en'],
      ['USER_INFORMATION', 'de'],
    ])
    expect(slotsOf(papers, { USER_INFORMATION: 'it' }).at(-1)).toMatchObject({ key: 'USER_INFORMATION', language: 'it' })
  })

  it('goes with one PDF; the rest may come later', () => {
    const slots = slotsOf(papers)
    expect(uploadHeld(slots, {}, false)).toBe('noFile')
    expect(uploadHeld(slots, { 'DECLARATION_OF_CONFORMITY:it': {} }, false)).toBeNull()
    expect(uploadHeld(slots, { 'DECLARATION_OF_CONFORMITY:it': {} }, true)).toBe('busy')
  })

  it('says before it sends that a file is no PDF', () => {
    expect(fileProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toBeNull()
    expect(fileProblem({ name: 'a.PDF', type: '', size: 10 })).toBeNull()
    expect(fileProblem({ name: 'a.docx', type: 'application/msword', size: 10 })).toBe('notPdf')
    expect(fileProblem({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toBe('empty')
  })
})

describe('the window', () => {
  it('shows the two ways side by side, and that a draft opens nothing', () => {
    const html = draw()
    for (const words of ['I have the signed paper', 'It is not signed yet', 'A draft opens nothing', 'EU declaration', 'Paper for the user', 'Italian', 'German', 'Draft of the declaration']) expect(html).toContain(words)
  })

  it('says a refusal in the server’s own words at its line, and what is in already', () => {
    const html = draw({ problems: { 'DECLARATION_OF_CONFORMITY:en': { key: 'problem.refused', words: 'The maker is not known.' } }, done: ['DECLARATION_OF_CONFORMITY:it'] })
    expect(html).toContain('Not added. The maker is not known.')
    expect(html).toContain('Added')
  })

  it('tells who adds it to somebody who does not, and that nothing is missing any more', () => {
    expect(draw({ may: false })).toContain('Who keeps the declarations adds the paper.')
    expect(draw({ slots: [] })).toContain('No paper is missing any more')
  })

  it('has its words in both languages', () => {
    for (const locale of LOCALES) expect(draw({ held: null }, locale)).not.toMatch(/signed\.title|draft\.body|kind\./)
  })
})

describe('Quality check', () => {
  const wait = { code: 'DOCUMENTS', styleId: 'style-1', papers: ['USER_INFORMATION'], label: null } as never
  it('names the one paper that is missing; two are said together', () => {
    expect(waitWords(wait)).toBe('wait.USER_INFORMATION')
    expect(waitWords({ code: 'DOCUMENTS', label: null, papers: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] } as never)).toBe('wait.DOCUMENTS')
  })

  it('asks the window for the order whose pieces wait: of the baskets chosen, else of the last press', () => {
    const basket = { basket: { workOrderId: 'wo-1' }, check: { standing: { waits: [wait] }, rights: null } } as never
    const row = { bundleId: 'b-1', workOrderId: 'wo-1' }
    expect(orderWaitingFor('style-1', [row], [basket], null, [])).toBe('wo-1')
    expect(orderWaitingFor('style-1', [], [], { waits: [{ bundleId: 'b-1', code: 'B-1', waits: [wait] }] } as never, [row])).toBe('wo-1')
    expect(orderWaitingFor('style-2', [row], [basket], null, [row])).toBeNull()
  })
})
