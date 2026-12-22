import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { APPROVAL_KINDS } from '@nexus/factory-domain/approvals-out/kinds'
import { HELD_KINDS } from '@nexus/factory-domain/approvals-out/hold'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { waitingApprovalSchema } from '../waiting/api'
import { answersOf, asksOf, countsOf, isLook, isTyped, nounOf, NS, orderNoOf, saidOf, secondsLeft, sendKeyOf, ticked, worded, writing, type Ask } from './model'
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
  it('every kind has its place: together with pictures, one question, or the law’s own window with the typed name (never by one press)', () => {
    for (const kind of APPROVAL_KINDS) expect(isTyped(kind), kind).toBe(!HELD_KINDS.includes(kind))
    expect(APPROVAL_KINDS.filter(isLook)).toEqual(['SAMPLE', 'COLOUR', 'LEATHER', 'ARTWORK', 'PROOF', 'FABRIC', 'TRIM'])
    expect([nounOf(['ARTWORK', 'PROOF']), nounOf(['SAMPLE']), nounOf(['LEATHER', 'TRIM']), nounOf(['ARTWORK', 'SAMPLE'])]).toEqual(['design', 'sample', 'material', 'thing'])
  })
  it('the customer’s own order number out of the words, never another number', () => {
    expect([orderNoOf('#14'), orderNoOf('#14 · line 2'), orderNoOf('SKU 14'), orderNoOf('—')]).toEqual([14, 14, null, null])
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
    expect(sendKeyOf(none, answersOf(none, {}))).toEqual({ key: 'window.yesOne', params: {} })
    expect(sendKeyOf(none, answersOf(none, ticked({}, 'ask-1')))).toBeNull()
    expect(sendKeyOf(three, answersOf(three, {}))).toEqual({ key: 'window.yesThese', params: { count: 3 } })
    const mixed = answersOf(three, worded({}, 'ask-1', 'x'))
    expect(sendKeyOf(three, mixed)).toEqual({ key: 'window.both', params: { yes: 2, change: 1 } })
    expect(saidOf(three, mixed)).toEqual({ key: 'said.both', params: { yes: 2, change: 1 } })
    expect(saidOf(none, answersOf(none, {}))).toEqual({ key: 'said.yesTo', params: { name: 'Seed suit 1' } })
  })
  it('the Undo stands as long as the server says, at most ten seconds', () => {
    const now = Date.parse('2026-12-22T10:00:00.000Z')
    expect([secondsLeft('2026-12-22T10:00:09.700Z', now), secondsLeft('2026-12-22T10:00:40.000Z', now), secondsLeft('2026-12-22T09:59:00.000Z', now), secondsLeft(null, now)]).toEqual([10, 10, 1, 1])
  })
})

describe('the words', () => {
  it('English and Italian have the same keys, and the strip names each thing with its order', () => {
    const keys = (value: unknown, path = ''): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => keys(inner, path ? `${path}.${key}` : key)) : [path])
    const all = { en: messagesFor('en', [NS]), it: messagesFor('it', [NS]) }
    expect(keys(all.it).sort()).toEqual(keys(all.en).sort())
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: all.en }, createElement(AnswerStrip, { asks: three, files: { of: () => null, want: () => undefined }, onOpen: () => undefined })))
    expect(html).toContain('aria-label="Look at Seed suit 1, Your order 11"')
  })
})
