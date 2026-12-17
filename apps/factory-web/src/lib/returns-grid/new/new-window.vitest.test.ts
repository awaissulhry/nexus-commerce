import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { networkError } from '../../api/errors'
import { I18nProvider } from '../../i18n/provider'
import type { Locale } from '../../i18n/locales'
import { messagesFor } from '../../i18n/messages'
import type { Door } from '../model'
import { returnsWordsFor } from '../words'
import { NewReturnBody, restLines, type CustomersRead, type NewLinesHost } from './NewReturnFrame'
import { BLANK_DRAFT, blankRow, stepsAfter, type DraftFile, type ReturnDraft } from './model'
import type { ReturnDraftDesk } from './use-return-draft'

/** s4 (N29) — the window around the rows, as drawn: what it says in each state, in both languages, with made-up data. */

const deskOf = (draft: ReturnDraft, over: Partial<ReturnDraftDesk> = {}): ReturnDraftDesk => ({
  ready: true,
  kept: 'device',
  draft,
  delivered: { state: 'ready', items: [] },
  reasons: [],
  readAgain: () => undefined,
  edit: () => undefined,
  addPhotos: async () => [],
  dropPhoto: () => undefined,
  preview: () => null,
  sending: null,
  failed: [],
  refusal: null,
  marked: new Map(),
  lost: [],
  send: async () => null,
  reopen: () => undefined,
  discard: async () => undefined,
  ...over,
})
const photo = (id: string): DraftFile => ({ id, name: `${id}.jpg`, type: 'image/jpeg', size: 1000 })

function drawn(door: Door, locale: Locale, draft: ReturnDraft, over: { held?: string | null; noAnswer?: boolean; refused?: readonly string[]; rest?: { name: string; count: number; lines: readonly string[] } | null; offline?: boolean; customers?: CustomersRead; desk?: Partial<ReturnDraftDesk> } = {}) {
  const t = returnsWordsFor(locale, door === 'portal' ? 'outside' : 'office')
  const lines = vi.fn((host: NewLinesHost) => createElement('p', null, `rows held: ${host.held ?? 'no'}; orders held: ${host.ordersHeld ?? 'no'}`))
  const body = createElement(NewReturnBody, {
    door,
    desk: deskOf(draft, over.desk),
    seesPrices: true,
    offline: over.offline ?? false,
    t,
    locale,
    customers: over.customers ?? [],
    onCustomersAgain: () => undefined,
    lines,
    held: over.held ?? null,
    refused: over.refused ?? [],
    noAnswer: over.noAnswer ?? false,
    rest: over.rest ?? null,
    onPhotos: () => undefined,
    onAddFromOrders: () => undefined,
    onAddRows: () => undefined,
    end: null,
  })
  const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, body)).replace(/<!-- -->/g, '')
  return { html, t }
}

describe('s4 N29 — the window', () => {
  it('draws every state in both languages with no key left on screen', () => {
    const made: ReturnDraft = { ...BLANK_DRAFT, files: [photo('f1')], rows: [{ ...blankRow('1'), item: { kind: 'FREE', words: 'Zip' } }], sent: { id: 'r1', number: '#9', lineOf: {}, amounts: [], files: [] } }
    for (const locale of ['en', 'it'] as const)
      for (const door of ['portal', 'office'] as const) {
        const states = [
          drawn(door, locale, BLANK_DRAFT),
          drawn(door, locale, BLANK_DRAFT, { offline: true, customers: 'reading' }),
          drawn(door, locale, BLANK_DRAFT, { customers: 'failed', desk: { refusal: { en: 'No.', it: 'No.' } } }),
          drawn(door, locale, BLANK_DRAFT, { customers: 'none', noAnswer: true, held: 'wait' }),
          drawn(door, locale, made, { rest: { name: 'Case #9', count: 1, lines: ['“f1.jpg”'] }, refused: ['Too big.'] }),
          drawn(door, locale, BLANK_DRAFT, { desk: { ready: false } }),
        ]
        for (const { html } of states) expect(html).not.toMatch(/new\.(window|needs|refused|pick)\./)
      }
  })

  it('the customer is the office’s to choose, and only then are there orders to add from', () => {
    expect(drawn('portal', 'en', BLANK_DRAFT).html).not.toContain('Customer')
    const { html } = drawn('office', 'en', BLANK_DRAFT, { customers: [{ id: 'c1', name: 'Brand Alpha', code: 'BA' }] })
    expect(html).toContain('Customer')
    expect(html).toContain('orders held: Choose the customer first.')
    const chosen: ReturnDraft = { ...BLANK_DRAFT, customer: { id: 'c1', name: 'Brand Alpha' }, rows: [{ ...blankRow('1'), item: { kind: 'SOLD', item: { key: 'a', invoiceLineId: 'a', salesOrderLineId: null, size: null, description: 'Jacket', order: null, canReturn: 1, deliveredOn: null, warning: null } } }] }
    const after = drawn('office', 'en', chosen, { customers: [{ id: 'c1', name: 'Brand Alpha', code: 'BA' }] }).html
    expect(after).toContain('orders held: no')
    expect(after).toContain('Another customer takes the chosen items and the amounts out of the rows.')
  })

  it('a Send without an answer says that it may have arrived and that nothing is sent twice; its rows stand still', () => {
    const draft: ReturnDraft = { ...BLANK_DRAFT, files: [photo('f1')], sendKey: { body: '{}', key: 'k' } }
    const { html, t } = drawn('portal', 'en', draft, { noAnswer: true, held: 'Press first.' })
    expect(html).toContain('Your return or claim may have arrived.')
    expect(html).toContain('the factory never gets it twice')
    expect(html).toContain('rows held: Press first.')
    // A photo on it cannot be taken off either.
    expect(html).not.toContain(t('new.window.takeOff', { name: 'f1.jpg' }))
    expect(drawn('portal', 'en', { ...draft, sendKey: null }).html).toContain(t('new.window.takeOff', { name: 'f1.jpg' }))
  })

  it('names what did not arrive, with the reason of the last try, and counts what is past five', () => {
    const t = returnsWordsFor('en', 'outside')
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(photo)
    const draft: ReturnDraft = { ...BLANK_DRAFT, files, rows: [{ ...blankRow('1'), amount: 500 }], sent: { id: 'r1', number: '#9', lineOf: { '1': 'l1' }, amounts: [], files: [] } }
    const steps = stepsAfter(draft)
    const said = restLines(steps, [{ step: steps[0]!, error: networkError(null) }], () => 1, { door: 'portal', t, locale: 'en' })
    expect(said).toHaveLength(6)
    expect(said[0]).toMatch(/^“a\.jpg”: .+/)
    expect(said[1]).toBe('“b.jpg”')
    expect(said[5]).toBe('and 3 more')
    expect(restLines(steps.slice(-1), [], () => 1, { door: 'portal', t, locale: 'en' })).toEqual(['The amount of row 1'])
  })
})
