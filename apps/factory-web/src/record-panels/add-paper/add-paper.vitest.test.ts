import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { LOCALES, type Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { eachPaper, orderWaitingFor, waitWords } from '../../areas/quality/check/model'
import { ADD_PAPER_NS, fileProblem, otherOf, refusalWords, slotsOf, uploadHeld, wentOutWords } from './model'
import { AddPaperBody, type AddPaperModel } from './view/AddPaperView'

const papers = [
  { kind: 'DECLARATION_OF_CONFORMITY' as const, needed: ['it', 'en'], choices: [] },
  { kind: 'USER_INFORMATION' as const, needed: [], choices: ['de', 'en', 'it'] },
]
const model = (over: Partial<AddPaperModel> = {}): AddPaperModel => ({
  product: 'SEED-1 Seed jacket',
  revision: 3,
  noRevision: false,
  slots: slotsOf(papers),
  files: {},
  signed: {},
  both: {},
  mayBoth: [],
  done: [],
  problems: {},
  failed: null,
  went: null,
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
    const chosen = { 'DECLARATION_OF_CONFORMITY:it': {} }
    expect(uploadHeld(slots, {}, {}, false)).toBe('noFile')
    // A paper counts at once: each PDF is ticked as the signed one first.
    expect(uploadHeld(slots, chosen, {}, false)).toBe('notSigned')
    expect(uploadHeld(slots, chosen, { 'DECLARATION_OF_CONFORMITY:it': true }, false)).toBeNull()
    expect(uploadHeld(slots, { ...chosen, USER_INFORMATION: {} }, { 'DECLARATION_OF_CONFORMITY:it': true }, false)).toBe('notSigned')
    expect(uploadHeld(slots, chosen, { 'DECLARATION_OF_CONFORMITY:it': true }, true)).toBe('busy')
  })

  it('says before it sends that a file is no PDF', () => {
    expect(fileProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toBeNull()
    expect(fileProblem({ name: 'a.PDF', type: '', size: 10 })).toBeNull()
    expect(fileProblem({ name: 'a.docx', type: 'application/msword', size: 10 })).toBe('notPdf')
    expect(fileProblem({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toBe('empty')
  })
})

describe('one PDF that holds both papers', () => {
  const slots = slotsOf([
    { kind: 'DECLARATION_OF_CONFORMITY', needed: ['it', 'en'], choices: [] },
    { kind: 'USER_INFORMATION', needed: ['it'], choices: [] },
  ])
  it('is the other paper of the same language, or the one whose language is still to choose; not one that is in', () => {
    expect(otherOf(slots[0]!, slots, {})?.key).toBe('USER_INFORMATION:it')
    expect(otherOf(slots[1]!, slots, {})).toBeNull()
    expect(otherOf(slots[0]!, slots, { 'USER_INFORMATION:it': {} })).toBeNull()
    expect(otherOf(slotsOf(papers)[1]!, slotsOf(papers), {})?.key).toBe('USER_INFORMATION')
  })
  it('the tick stands where it can be asked; a refused twin has its own press', () => {
    const key = 'DECLARATION_OF_CONFORMITY:it'
    expect(draw({ files: { [key]: 'made-up.pdf' }, mayBoth: [key] })).toContain('This PDF holds both papers')
    expect(draw({ files: { [key]: 'made-up.pdf' } })).not.toContain('holds both')
    expect(draw({ files: { [key]: 'made-up.pdf' }, problems: { [key]: { key: 'problem.refused', words: 'Here already.', twin: true } } })).toContain('It holds both papers: add it')
    const twin = new ApiError('invalid' as never, 400, 'validation', 'The upload is not valid.', null, [{ path: 'body/sha256', message: 'Made-up words' }, { path: 'refusal/SAME_FILE_OTHER_PAPER', message: 'Made-up words' }] as never)
    expect(refusalWords(twin)).toMatchObject({ twin: true })
  })
})

describe('what left already with a paper that is taken back', () => {
  const t = (key: string, params: Record<string, string | number> = {}) => `${key}(${Object.values(params).join(' ')})`
  it('names the shipments and how many pieces; the ones out of reach only as a number; nothing when nothing left', () => {
    expect(wentOutWords({ shipments: [{ id: 's', number: 'SH-1', pieces: 24 }], others: 2 }, t)).toBe('wentOut.one(SH-1 24), wentOut.others(2)')
    expect(wentOutWords({ shipments: [], others: 0 }, t)).toBeNull()
    expect(wentOutWords(null, t)).toBeNull()
    expect(draw({ went: 'SH-1 (24 pieces)' })).toContain('left already with SH-1 (24 pieces)')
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

  it('says for which product and version, asks the tick beside a chosen PDF, and takes an added one back', () => {
    const chosen = draw({ files: { 'DECLARATION_OF_CONFORMITY:it': 'made-up.pdf' } })
    expect(chosen).toContain('For SEED-1 Seed jacket, version 3.')
    expect(chosen).toContain('This is the signed one: EU declaration, Italian, version 3')
    expect(draw()).not.toContain('This is the signed one')
    expect(draw({ done: ['DECLARATION_OF_CONFORMITY:it'] })).toContain('Take it back')
  })

  it('a product without a version has its own words: never that nothing is missing', () => {
    const html = draw({ slots: [], noRevision: true })
    expect(html).toContain('no released version yet')
    expect(html).not.toContain('No paper is missing')
  })

  it('has its words in both languages', () => {
    for (const locale of LOCALES) expect(draw({ held: null }, locale)).not.toMatch(/signed\.title|draft\.body|kind\./)
  })
})

describe('Quality check', () => {
  const wait = { code: 'DOCUMENTS', styleId: 'style-1', papers: ['USER_INFORMATION'], label: null } as never
  it('names each paper that is missing, one line for each', () => {
    expect(waitWords(wait)).toBe('wait.USER_INFORMATION')
    expect(eachPaper({ code: 'DOCUMENTS', label: null, papers: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] } as never).map(waitWords)).toEqual(['wait.DECLARATION_OF_CONFORMITY', 'wait.USER_INFORMATION'])
  })

  it('asks the window for the order whose pieces wait: of the baskets chosen, else of the last press', () => {
    const basket = { basket: { workOrderId: 'wo-1' }, check: { standing: { waits: [wait] }, rights: null } } as never
    const row = { bundleId: 'b-1', workOrderId: 'wo-1' }
    expect(orderWaitingFor('style-1', [row], [basket], null, [])).toBe('wo-1')
    expect(orderWaitingFor('style-1', [], [], { waits: [{ bundleId: 'b-1', code: 'B-1', waits: [wait] }] } as never, [row])).toBe('wo-1')
    expect(orderWaitingFor('style-2', [row], [basket], null, [row])).toBeNull()
  })
})
