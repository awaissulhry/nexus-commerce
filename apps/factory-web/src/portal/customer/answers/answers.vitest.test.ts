import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { APPROVAL_KINDS } from '@nexus/factory-domain/approvals-out/kinds'
import { HELD_KINDS } from '@nexus/factory-domain/approvals-out/hold'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { ApprovalRead } from '../home/api'
import { waitingApprovalSchema } from '../waiting/api'
import { AskFacts } from './AskFacts'
import { answersOf, asksOf, countsOf, isLook, isTyped, nounOf, NS, orderNoOf, pressesOf, saidOf, saidOfHolds, secondsOf, sendKeyOf, stepsOf, ticked, waitsForFacts, waitsForFiles, worded, writing, type Ask, type Sight } from './model'
import type { WaitingHold } from './api'
import { sightOf } from './use-files'
import { answerWordsOf } from './words'
import { AnswerStrip } from './view/AnswerStrip'

/** The window that answers what the factory asks: what is asked, what a press sends, and the words before and after it. */

const ask = (n: number, over: Partial<Ask> = {}): Ask => ({ id: `ask-${n}`, version: n, kind: 'ARTWORK', name: `Seed suit ${n}`, about: `#1${n} · line 2`, question: '', files: [], order: null, withChanges: true, ...over })
const three = [ask(1), ask(2), ask(3)]

describe('what is asked', () => {
  const row = (over: object) => waitingApprovalSchema.parse({ id: 'a', kind: 'ARTWORK', words: { it: '#14', en: '#14' }, question: 'Seed?', dueAt: '2026-12-28T10:00:00.000Z', status: 'OPEN', waitingFor: null, version: 3, name: 'Seed suit', files: [], may: { answer: true, withChanges: true }, held: null, order: null, ...over })
  it('only what this person may answer now: not a colleague’s, not one that waits with an answer, not an older answer without the fields', () => {
    expect(asksOf([row({})], 'en')).toMatchObject([{ id: 'a', version: 3, name: 'Seed suit', about: '#14' }])
    for (const over of [{ may: { answer: false, withChanges: false } }, { held: { holdId: 'h', decision: 'APPROVED' } }, { status: 'WITHDRAWN' }, { may: undefined }, { version: undefined }]) expect(asksOf([row(over)], 'en'), JSON.stringify(over)).toEqual([])
  })
  it('a file with prices that this person does not see: the ask knows of it, and the window says so in both languages; none, and nothing is said', () => {
    expect(asksOf([row({ moreFiles: 2 })], 'en')[0]).toMatchObject({ moreFiles: 2 })
    expect(asksOf([row({ moreFiles: 0 })], 'en')[0]).not.toHaveProperty('moreFiles')
    // Nobody of theirs sees prices: then no buyer is named.
    expect(asksOf([row({ moreFiles: 1, moreFilesSeen: false })], 'en')[0]).toMatchObject({ moreFiles: 1, moreFilesUnseen: true })
    expect(asksOf([row({ moreFiles: 1, moreFilesSeen: true })], 'en')[0]).not.toHaveProperty('moreFilesUnseen')
    expect(asksOf([row({})], 'en')[0]).not.toHaveProperty('moreFiles')
    for (const [locale, one] of [['en', 'A file with prices is not shown here. Your buyer sees it.'], ['it', 'Un file con prezzi non è mostrato qui. Lo vede il vostro buyer.']] as const) {
      const words = CATALOGUE[locale]['portal-answers']!
      expect([words['window.priced_one'], words['window.priced_other']]).toEqual([one, expect.stringContaining('{count}')])
      expect(words['window.pricedOnly_one']).toBe(`${one.split('.')[0]}.`)
    }
  })

  it('every kind has its place: together with pictures, one question, or the law’s own window with the typed name (never by one press)', () => {
    for (const kind of APPROVAL_KINDS) expect(isTyped(kind), kind).toBe(!HELD_KINDS.includes(kind))
    expect(APPROVAL_KINDS.filter(isLook)).toEqual(['SAMPLE', 'COLOUR', 'LEATHER', 'ARTWORK', 'PROOF', 'FABRIC', 'TRIM'])
    expect([nounOf(['ARTWORK', 'PROOF']), nounOf(['SAMPLE']), nounOf(['LEATHER', 'TRIM']), nounOf(['ARTWORK', 'SAMPLE'])]).toEqual(['design', 'sample', 'material', 'thing'])
  })
  it('the customer’s own order number out of the words, never another number', () => {
    expect([orderNoOf('#14'), orderNoOf('#14 · line 2'), orderNoOf('SKU 14'), orderNoOf('—')]).toEqual([14, 14, null, null])
  })
})

describe('a yes counts only for what is on the screen', () => {
  const files = [{ id: 'f', originalName: 'front.png', contentType: 'image/png' }]
  const design = ask(1, { files })
  const sample = ask(2, { kind: 'SAMPLE', files })
  const changed = ask(3, { kind: 'REVISED_ORDER', name: null, files: [] })
  const price = ask(4, { kind: 'ORDER_PRICE', name: null, files: [] })
  const steps = (asks: readonly Ask[]) => stepsOf(asks).map((step) => step.map((one) => one.id))
  it('one design and one changed order: the first window holds the design only; the changed order comes alone after it', () => {
    expect(steps([changed, design])).toEqual([['ask-1'], ['ask-3']])
    expect(answersOf(stepsOf([changed, design])[0]!, {}).map((answer) => answer.requestId), 'one press never answers what is not shown').toEqual(['ask-1'])
  })
  it('the same with a question about the price; the pictures stay together', () => {
    expect(steps([design, price, sample])).toEqual([['ask-1', 'ask-2'], ['ask-4']])
  })
  it('questions only: each alone, never two in one window, whatever they ask', () => {
    expect(steps([changed, price])).toEqual([['ask-3'], ['ask-4']])
    for (const kind of APPROVAL_KINDS.filter((one) => !isLook(one))) expect(steps([design, ask(9, { kind, files })]), kind).toEqual([['ask-1'], ['ask-9']])
  })
  it('a question takes no answer while its facts are read, and none when they could not be read; a picture that is there says it all', () => {
    expect(waitsForFacts([changed], 'reading')).toBe('window.reading')
    expect(waitsForFacts([price], 'failed')).toBe('window.readFailed')
    expect(waitsForFacts([price], 'read')).toBeNull()
    for (const state of ['reading', 'failed', 'read'] as const) expect(waitsForFacts([design], state), state).toBeNull()
    expect(waitsForFacts([ask(6, { files: [] })], 'reading'), 'a design without a file shows nothing by itself').toBe('window.reading')
    expect(waitsForFacts([design, sample], 'reading')).toBeNull()
  })
  it('only one with ONE picture stands with others: more pictures, a PDF or another file is asked alone, all of it drawn', () => {
    const more = ask(5, { files: [...files, { id: 'b', originalName: 'back.png', contentType: 'image/png' }] })
    const pdf = ask(6, { files: [{ id: 'p', originalName: 'sheet.pdf', contentType: 'application/pdf' }] })
    expect(steps([more, design, pdf, sample, price])).toEqual([['ask-1', 'ask-2'], ['ask-5'], ['ask-6'], ['ask-4']])
  })
  it('a yes rests while a file of it loads, could not be opened, or was not opened yet; what to change never waits; a yes names only what was seen', () => {
    const more = ask(5, { files: [...files, { id: 'b', originalName: 'back.png', contentType: 'image/png' }] })
    const sight = (back: Sight) => (file: { readonly id: string }): Sight => (file.id === 'b' ? back : 'seen')
    expect([waitsForFiles([more], {}, sight('loading')), waitsForFiles([more], {}, sight('failed')), waitsForFiles([more], {}, sight('other')), waitsForFiles([more], {}, sight('seen'))]).toEqual(['window.reading', 'window.notSeen', 'window.openFirst', null])
    expect(waitsForFiles([more], worded({}, 'ask-5', 'The back is wrong.'), sight('failed'))).toBeNull()
    expect(waitsForFiles([design, more], {}, sight('failed')), 'beside others it can lose its tick').toBe('window.notSeenOf')
    expect(waitsForFiles([design, more], ticked({}, 'ask-5'), sight('failed')), 'its tick taken off, the others go').toBeNull()
    expect(answersOf([more], {}, sight('failed'))[0]!.files).toEqual(['f'])
    // What the page has of a file, as a yes asks it: nothing yet is still loading.
    const states = { picture: { state: 'picture', url: 'blob:1' }, pdf: { state: 'pdf', bytes: new Uint8Array() }, opened: { state: 'opened' }, error: { state: 'error' }, other: { state: 'other' }, loading: { state: 'loading' }, none: null } as const
    expect(Object.values(states).map((state) => sightOf({ of: () => state })(files[0]!))).toEqual(['seen', 'seen', 'seen', 'failed', 'other', 'loading', 'loading'])
  })
})

describe('what a press sends', () => {
  it('all ticked: a yes for each; the tick off leaves one open; with words it asks for the change', () => {
    expect(answersOf(three, {}).map((answer) => answer.decision)).toEqual(['APPROVED', 'APPROVED', 'APPROVED'])
    const off = ticked({}, 'ask-2')
    expect(answersOf(three, off).map((answer) => answer.requestId)).toEqual(['ask-1', 'ask-3'])
    const words = worded(writing(off, 'ask-2'), 'ask-2', '  The number is too small. ')
    expect(answersOf(three, words)[1]).toEqual({ requestId: 'ask-2', version: 2, decision: 'REFUSED', answer: 'The number is too small.' })
    expect(countsOf(answersOf(three, words))).toEqual({ yes: 2, change: 1 })
    // Ticked again: a yes, its words are not sent.
    expect(answersOf(three, ticked(words, 'ask-2'))[1]).toMatchObject({ decision: 'APPROVED', answer: null })
  })
  it('the button and the message say exactly that', () => {
    const none = [ask(1)]
    expect(sendKeyOf(none, answersOf(none, {}))).toEqual({ key: 'window.yesTo', params: { name: 'Seed suit 1' } })
    expect(sendKeyOf([ask(1, { name: null })], answersOf([ask(1, { name: null })], {})), 'nothing to name').toEqual({ key: 'window.yesOne', params: {} })
    expect(sendKeyOf(none, answersOf(none, ticked({}, 'ask-1')))).toBeNull()
    expect(sendKeyOf(three, answersOf(three, {}))).toEqual({ key: 'window.yesThese', params: { count: 3 } })
    const mixed = answersOf(three, worded({}, 'ask-1', 'x'))
    expect(sendKeyOf(three, mixed)).toEqual({ key: 'window.both', params: { yes: 2, change: 1 } })
    expect(saidOf(three, mixed)).toEqual({ key: 'said.both', params: { yes: 2, change: 1 } })
    expect(saidOf(none, answersOf(none, {}))).toEqual({ key: 'said.yesTo', params: { name: 'Seed suit 1' } })
  })
  it('a page opened again offers each press its own Undo, with what was said and the server’s seconds', () => {
    const hold = (n: number, at: string, decision: 'APPROVED' | 'REFUSED', over: Partial<WaitingHold> = {}): WaitingHold => ({ holdId: `h${n}`, requestId: `r${n}`, decision, mine: true, finalAt: `2026-12-22T10:00:${at}Z`, undoSeconds: 7, ...over })
    const presses = pressesOf([hold(3, '09.000', 'REFUSED', { undoSeconds: 9 }), hold(1, '02.000', 'APPROVED', { undoSeconds: 2 }), hold(2, '02.400', 'APPROVED', { undoSeconds: 3 }), hold(4, '09.100', 'APPROVED', { mine: false }), hold(5, '01.000', 'APPROVED', { undoSeconds: null })])
    expect(presses.map((press) => press.map((item) => item.holdId))).toEqual([['h1', 'h2'], ['h3']])
    expect(presses.map(saidOfHolds)).toEqual([{ key: 'said.yes', params: { count: 2 } }, { key: 'said.change', params: { count: 1 } }])
    expect(presses.map(secondsOf)).toEqual([2, 9])
  })
})

describe('what one window asks', () => {
  it('pictures go together; a changed order, a new day and a suggestion each alone, after them', () => {
    const files = [{ id: 'f', originalName: 'front.png', contentType: 'image/png' }]
    const kinds = [ask(1, { kind: 'REVISED_ORDER' }), ask(2, { files }), ask(3, { kind: 'REPROMISE' }), ask(4, { kind: 'SAMPLE', files }), ask(5, { kind: 'COUNTER_OFFER' }), ask(6)]
    // A design with no file shows nothing on a card: it is asked alone too.
    expect(stepsOf(kinds).map((step) => step.map((one) => one.id))).toEqual([['ask-2', 'ask-4'], ['ask-1'], ['ask-3'], ['ask-5'], ['ask-6']])
    expect(stepsOf([])).toEqual([])
  })

  it('a picture that is pressed is asked alone, whatever it is, and nothing after it: two presses are never two answers', () => {
    const picture = [{ id: 'f', originalName: 'front.png', contentType: 'image/png' }]
    const pdf = [{ id: 'd', originalName: 'drawing.pdf', contentType: 'application/pdf' }]
    const asks = [ask(1, { files: picture, name: 'Seed suit' }), ask(2, { files: pdf, name: 'Seed jacket' }), ask(3, { kind: 'REPROMISE' }), ask(4, { files: picture, name: 'Seed gloves' })]
    const ids = (pressed: string | null) => stepsOf(asks, pressed).map((step) => step.map((one) => one.id))
    expect(ids(null)).toEqual([['ask-1', 'ask-4'], ['ask-2'], ['ask-3']])
    expect(ids('ask-2'), 'a PDF').toEqual([['ask-2']])
    expect(ids('ask-3'), 'a question alone').toEqual([['ask-3']])
    expect(ids('ask-4'), 'one of the pictures that go together').toEqual([['ask-4']])
    expect(ids('gone'), 'answered meanwhile').toEqual(ids(null))
    for (const one of asks) {
      const shown = stepsOf(asks, one.id)[0]!
      expect(answersOf(shown, {}).map((answer) => answer.requestId)).toEqual([one.id])
      expect(sendKeyOf(shown, answersOf(shown, {}))).toEqual(one.name ? { key: 'window.yesTo', params: { name: one.name } } : { key: 'window.yesOne', params: {} })
    }
    const long = [ask(9, { files: picture, name: 'A very long made-up name of a race suit for two seasons' })]
    expect(sendKeyOf(long, answersOf(long, {}))!.params.name).toBe('A very long made-up name of…')
  })
})

describe('the words', () => {
  it('every kind the factory can ask has its name, and every kind asked alone its sentence on Home, in both languages', () => {
    // The price of one order is asked by the factory's newest page: it stands here by its name until the list of kinds has it.
    const all = new Set<string>([...APPROVAL_KINDS, 'ORDER_PRICE'])
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['portal-answers']!
      for (const kind of all) {
        expect(words[`kind.${kind}`], `${locale} kind.${kind}`).toBeTruthy()
        if (!['ARTWORK', 'PROOF', 'SAMPLE', 'COLOUR', 'LEATHER', 'FABRIC', 'TRIM'].includes(kind)) expect(words[`row.${kind}`], `${locale} row.${kind}`).toBeTruthy()
      }
    }
  })
  it('English and Italian have the same keys, and the strip names each thing with its order', () => {
    const keys = (value: unknown, path = ''): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => keys(inner, path ? `${path}.${key}` : key)) : [path])
    const all = { en: messagesFor('en', [NS]), it: messagesFor('it', [NS]) }
    expect(keys(all.it).sort()).toEqual(keys(all.en).sort())
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: all.en }, createElement(AnswerStrip, { asks: three, files: { of: () => null, want: () => undefined }, onOpen: () => undefined })))
    expect(html).toContain('aria-label="Look at Design: Seed suit 1, Your order 11"')
  })
  it('two things of one order are told apart: what each one is comes first; in a sentence the name alone', () => {
    const t = (key: string, params?: Readonly<Record<string, string | number>>) => Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), CATALOGUE.en['portal-answers']![key] ?? key)
    const words = answerWordsOf(t, 'en')
    const of = (kind: string, name: string | null) => ({ ...three[0]!, kind, name }) as (typeof three)[number]
    expect([of('SAMPLE', 'Seed jacket'), of('COLOUR', 'Seed jacket'), of('PROOF', 'Seed jacket'), of('SAMPLE', null)].map(words.cardOf)).toEqual(['Sample: Seed jacket', 'Colour: Seed jacket', 'Design: Seed jacket', 'Sample'])
    expect(words.nameOf(of('SAMPLE', 'Seed jacket'))).toBe('Seed jacket')
  })
  it('a changed order says in words what changed and what it costs, on a page that has not the Home’s words', () => {
    const line = { change: 'CHANGED', lineId: 'l-1', seq: 1, style: { code: 'SEED-JKT-02', name: 'Seed jacket' }, colour: { code: 'BLK', name: 'Black' }, piecesBefore: 9, piecesAfter: 8, sizes: [{ size: '52', before: 4, after: 3 }] }
    const revisedOrder = { orderNumber: '#13', revision: 2, currency: 'EUR', header: [], lines: [line], prices: [{ lineId: 'l-1', unitPrice: { before: '100.0000', after: '100.0000' }, netBefore: 90_000, netAfter: 80_000 }], netAmountBefore: 90_000, netAmountAfter: 80_000, grossAmountBefore: 109_800, grossAmountAfter: 97_600 }
    const page = { request: { id: 'a-1', kind: 'REVISED_ORDER', label: '#13', question: 'Seed?', from: { companyName: 'Seed Factory' }, dueAt: null, status: 'OPEN', answer: null, version: 1 }, content: { facts: [], revisedOrder }, files: [], may: { answer: true, withChanges: false }, locale: 'en' } as unknown as ApprovalRead
    for (const locale of ['en', 'it'] as const) {
      // An order's page: the window's own words and nothing of the Home.
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS]) }, createElement(AskFacts, { page })))
      const text = html.replace(/<[^>]*>/g, '\n')
      expect(text, `${locale}: no key in the place of words`).not.toMatch(/\bapprove\.[A-Za-z]/)
      expect(text).toContain('Seed jacket')
      for (const amount of ['€\u00a0900', '€\u00a0800', '€\u00a0976']) expect(text.replace(/ /g, '\u00a0').replace(/(\d+)\u00a0€/g, '€\u00a0$1'), `${locale}: the amounts before and after`).toContain(amount)
    }
  })
  it('a question about prices says the price of every line, on that page too', () => {
    const priceFacts = [{ label: 'Seed jacket · Black', value: '2 x € 150,00' }, { label: 'Seed vest · Red', value: '1 x € 90,00' }]
    const page = { request: { id: 'a-2', kind: 'ORDER_PRICE', label: '#13', question: 'Seed?', from: { companyName: 'Seed Factory' }, dueAt: null, status: 'OPEN', answer: null, version: 1 }, content: { facts: [{ label: 'Order', value: '#13' }], priceFacts, revisedOrder: null }, files: [], may: { answer: true, withChanges: false }, locale: 'en' } as unknown as ApprovalRead
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [NS]) }, createElement(AskFacts, { page })))
    for (const { label, value } of priceFacts) expect(html).toContain(label), expect(html).toContain(value)
    expect(html.replace(/<[^>]*>/g, '\n')).not.toMatch(/\bapprove\.[A-Za-z]/)
  })
})
