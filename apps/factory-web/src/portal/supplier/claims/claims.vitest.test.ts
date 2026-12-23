import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { beforeSignOut, finishBeforeSignOut } from '../../shell/before-sign-out'
import { portalNavFor, portalPlace, recordPageOf } from '../../shell/nav/portal-nav'
import { answerClaim, claimSchema, claimsSchema, fetchClaim, type Claim } from './api'
import { claimBandOf, workListOf, workTabsOf } from './band'
import { claimOf } from './fixtures'
import { answersFor, bodyOf, fileProblem, goesSoon, missingIn, NS, readsClaims, refusalOf, showOf, standsAt } from './model'
import { ClaimsView } from './view/ClaimsView'
import { ClaimView, type ClaimViewModel } from './view/ClaimView'
import { claimWordsOf } from './words'

/** The supplier's page of a claim: what it says in each state, which answers it offers in which order, and what it never shows. */

type Locale = 'en' | 'it'
const wordsFor = (locale: Locale) => claimWordsOf(createTranslator(locale, messagesFor(locale, [NS])[NS]!), locale)
const draw = (element: ReactElement, locale: Locale = 'en'): string => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS, 'portal', 'ds-words']) }, element))
const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const PREFIX = '/p/EXAMPLE'
const page = (claim: Claim | null, over: Partial<ClaimViewModel> = {}): ReactElement =>
  createElement(ClaimView, { model: { state: 'ready', claim, prefix: PREFIX, answer: { state: 'idle' }, held: null, others: null, dialog: null, pictureOf: () => null, ...over } })
const day = (iso: string) => iso

describe('what the answers ask', () => {
  it('what we ask for stands first, no last', () => {
    expect(answersFor('CREDIT')).toEqual(['CREDIT', 'REPLACEMENT', 'NO'])
    expect(answersFor('REPLACEMENT')).toEqual(['REPLACEMENT', 'CREDIT', 'NO'])
  })
  it('new goods need a day from today on, a no needs why; nothing else is asked', () => {
    const draft = { by: '', words: ' ' }
    expect(missingIn({ ...draft, answer: 'REPLACEMENT' }, '2027-01-12')?.field).toBe('by')
    expect(missingIn({ ...draft, answer: 'REPLACEMENT', by: '2027-01-11' }, '2027-01-12')?.key).toBe('window.missing.past')
    expect(missingIn({ ...draft, answer: 'REPLACEMENT', by: '2027-01-12' }, '2027-01-12')).toBeNull()
    expect(missingIn({ ...draft, answer: 'NO' }, '2027-01-12')?.field).toBe('words')
    expect(missingIn({ ...draft, answer: 'NO', words: 'It was cut already.' }, '2027-01-12')).toBeNull()
  })
  it('the body holds what was given and no more', () => {
    expect(bodyOf(3, 'CREDIT', null, [])).toEqual({ version: 3, answer: 'CREDIT' })
    expect(bodyOf(3, 'REPLACEMENT', { answer: 'REPLACEMENT', by: '2027-02-01', words: '' }, ['f'])).toEqual({ version: 3, answer: 'REPLACEMENT', by: '2027-02-01', fileIds: ['f'] })
    expect(bodyOf(3, 'NO', { answer: 'NO', by: '2027-02-01', words: ' It was cut. ' }, [])).toEqual({ version: 3, answer: 'NO', words: 'It was cut.' })
  })
  it('a lost answer may be pressed again, one that was refused may not', () => {
    expect(refusalOf(new ApiError('unavailable', 0, 'network', 'x')).again).toBe(true)
    expect(refusalOf(new ApiError('conflict', 409, 'conflict', 'x'))).toEqual({ key: 'problem.answered', again: false })
    expect(refusalOf(new ApiError('not_found', 404, 'not_found', 'x')).again).toBe(false)
  })
  it('only a PDF or a picture goes with it, 15 MB at most', () => {
    expect(fileProblem({ type: 'application/pdf', size: 10 })).toBeNull()
    expect(fileProblem({ type: 'image/svg+xml', size: 10 })).toBe('files.problem.type')
    expect(fileProblem({ type: 'image/png', size: 0 })).toBe('files.problem.empty')
    expect(fileProblem({ type: 'image/png', size: 16 * 1_048_576 })).toBe('files.problem.size')
  })
})

describe('the last call of a page that is closed', () => {
  it('is finished by the browser: the answer asks for it, a read does not', async () => {
    const calls: RequestInit[] = []
    const answer = { ...claimOf({ state: 'YOU_SAID_YES' }) }
    const api = createApiClient({ baseUrl: 'http://api.example', fetch: async (_url, init) => (calls.push(init ?? {}), new Response(JSON.stringify({ claim: answer }), { status: 200 })) })
    await answerClaim(api, answer.id, { version: 3, answer: 'CREDIT' }, 'key-1')
    await fetchClaim(api, answer.id)
    expect(calls.map((call) => call.keepalive ?? false)).toEqual([true, false])
  })
})

describe('signing out within the ten seconds', () => {
  it('waits for what must go first, and not for ever', async () => {
    const order: string[] = []
    const back = beforeSignOut(async () => {
      await Promise.resolve()
      order.push('answer')
    })
    await finishBeforeSignOut()
    order.push('signed out')
    expect(order).toEqual(['answer', 'signed out'])
    back()
    const never = beforeSignOut(() => new Promise(() => undefined))
    await finishBeforeSignOut(5)
    never()
    await finishBeforeSignOut()
    expect(order).toHaveLength(2)
    expect(refusalOf(new ApiError('signed_out', 401, 'unauthorized', 'x'))).toEqual({ key: 'problem.signedOut', again: true })
  })
})

describe('the page of a claim', () => {
  for (const locale of ['en', 'it'] as const) {
    it(`${locale}: every state says itself with no word missing`, () => {
      const { say, t } = wordsFor(locale)
      const answered = (said: 'CREDIT' | 'REPLACEMENT' | 'NO', by: string | null = null) => ({ said, by, words: null, at: '2027-01-13T10:00:00.000Z' })
      for (const claim of [
        claimOf(),
        claimOf({ asked: 'REPLACEMENT', askedAgain: true, answer: answered('NO'), goodsBack: true, returnNote: { number: 'DDT 9', day: '2027-01-14' } }),
        claimOf({ state: 'YOU_SAID_YES', answer: answered('CREDIT') }),
        claimOf({ state: 'YOU_SAID_YES', answer: answered('REPLACEMENT', '2027-02-01') }),
        claimOf({ state: 'YOU_SAID_NO', answer: answered('NO') }),
        claimOf({ state: 'CLOSED', what: null, order: null, delivery: null }),
      ]) {
        const text = textOf(draw(page(claim), locale))
        expect(text).toContain(say(standsAt(claim, wordsFor(locale).day)))
        expect(text, 'a key was drawn, not its words').not.toMatch(/\b(claim|stands|answer|files|state|window|asked|list)\.[A-Za-z_]+/)
        expect(text.includes(t('answer.title'))).toBe(claim.state === 'WAITS_YOU')
      }
      expect(say(goesSoon({ version: 1, answer: 'REPLACEMENT', by: '2027-02-01' }, day))).toContain('2027-02-01')
    })
  }
  it('says the goods by their own code, lot and hide, and the paper as our letter', () => {
    const text = textOf(draw(page(claimOf())))
    for (const said of ['your code NAP-77', 'your lot L-5', 'your hide 12', 'our code MAT-002', 'Two scratches of 10 cm.', 'DDT 118', 'PO-2027-0011', 'Our claim letter (PDF)', '42.5']) expect(text).toContain(said)
    expect(text).not.toContain('MAT-001')
  })
  it('asked again after a no: the answer of before stands beside the question', () => {
    const text = textOf(draw(page(claimOf({ askedAgain: true, answer: { said: 'NO', by: null, words: 'It was cut already.', at: '2027-01-13T10:00:00.000Z' } }))))
    for (const said of ['We read your answer and ask you again', 'You had said no.', '“It was cut already.”', 'Yes, a credit note']) expect(text).toContain(said)
  })
  it('refused because somebody answered already: the page says it and how the claim stands, with no question left', () => {
    const text = textOf(draw(page(claimOf({ state: 'YOU_SAID_YES', answer: { said: 'CREDIT', by: null, words: null, at: '2027-01-13T10:00:00.000Z' } }), { answer: { state: 'failed', key: 'problem.answered', again: false } })))
    expect(text).toContain('This claim was answered or changed already')
    expect(text).toContain('You send us a credit note')
    expect(text).not.toContain('Your answer')
  })
  it('who may not answer reads who can, and gets no button', () => {
    const html = draw(page(claimOf({ canAnswer: false }), { others: 'Ask Rita Example.' }))
    expect(textOf(html)).toContain('Ask Rita Example.')
    expect(html).not.toContain('Yes, a credit note')
  })
  it('while the answer waits to go no second one can be pressed', () => {
    const html = draw(page(claimOf(), { answer: { state: 'soon' } }))
    expect(html.match(/aria-disabled="true"/g)?.length).toBe(3)
    expect(textOf(html)).toContain('Your answer goes in a few seconds')
  })
  it('drops a price, a note or a customer that an answer of the server might ever hold', () => {
    const more = { ...claimOf(), expectedCreditAmount: 9900, internalNote: 'secret', customer: 'Brand', lines: [{ ...claimOf().lines[0], unitCost: '3.10', creditAmount: 9900 }] }
    const read = JSON.stringify(claimSchema.parse({ claim: more }))
    for (const word of ['9900', 'secret', 'Brand', '3.10', 'unitCost']) expect(read).not.toContain(word)
  })
})

describe('the list and its doors', () => {
  const { lines: _l, files: _f, answer: _a, askedAgain: _g, company: _c, words: _w, delivery: _d, returnNote: _r, ...card } = claimOf()
  const read = claimsSchema.parse({ asOf: '2027-01-12T10:00:00.000Z', counts: { waiting: 1, open: 2, all: 3 }, items: [card], more: false, live: { events: [] } })
  it('a row says what is wrong, the goods, our order and what we ask for, and opens the claim', () => {
    const html = draw(createElement(ClaimsView, { model: { state: 'ready', read, show: 'waiting', prefix: PREFIX } }))
    expect(html).toContain(`href="${PREFIX}/orders/claims/${card.id}"`)
    for (const said of ['Defective goods', 'Example calf leather, Black', 'and one more', 'PO-2027-0011', 'We ask for a credit note', 'Waits for you']) expect(textOf(html)).toContain(said)
  })
  it('an empty list says so in each of its three views', () => {
    for (const show of ['waiting', 'open', 'all'] as const) expect(textOf(draw(createElement(ClaimsView, { model: { state: 'ready', read: { ...read, items: [] }, show, prefix: PREFIX } })))).toMatch(/No (open )?claims?/)
    expect(showOf('nonsense')).toBeNull()
    expect(showOf('toString')).toBeNull()
  })
  it('news, a mail and Home open the claim itself, for who sent goods only', () => {
    expect(recordPageOf(['SUPPLIER'], 'SupplierClaim', 'c1')).toBe('/orders/claims/c1')
    expect(recordPageOf(['CUSTOMER'], 'SupplierClaim', 'c1')).toBeNull()
    expect(recordPageOf(['SUBCONTRACTOR'], 'SupplierClaim', 'c1')).toBe('/orders/claims/c1')
  })
  it('who sees no order finds the claims in the menu; who sees them finds the tab, with the orders lit', () => {
    const nav = (...held: string[]) => portalNavFor({ can: (name) => ['portal.home.view', ...held].includes(name), kinds: ['SUPPLIER'] })
    const work = (...held: string[]) => nav(...held).areas.find((area) => area.id === 'work')
    expect(work('portal.supplierDocuments.view')).toMatchObject({ label: 'nav.claims', href: '/orders/claims' })
    expect(work('portal.supplierDocuments.view', 'portal.purchaseOrders.view')).toMatchObject({ label: 'nav.purchaseOrders', href: '/orders' })
    expect(portalPlace(nav('portal.supplierDocuments.view', 'portal.purchaseOrders.view'), '/orders/claims/c1')?.area.id).toBe('work')
    expect(work()).toBeUndefined()
  })
  it('the tab counts what waits; the head offers the answer only to who may give it', () => {
    const tabs = (waiting: number) => workTabsOf({ t: wordsFor('en').t, prefix: PREFIX, list: 'orders', active: 'orders', waiting })
    expect(tabs(2).items[1]).toMatchObject({ href: `${PREFIX}/orders/claims`, count: 2, label: 'Claims' })
    expect(tabs(0).items[1]).not.toHaveProperty('count')
    expect([workListOf(['portal.purchaseOrders.view']), workListOf(['portal.jobs.view']), workListOf(['portal.supplierDocuments.view'])]).toEqual(['orders', 'jobs', null])
    const head = (claim: Claim) => claimBandOf({ words: wordsFor('en'), prefix: PREFIX, claim, mayOpenOrders: false })
    expect(head(claimOf()).actions).toHaveLength(1)
    expect(head(claimOf({ canAnswer: false })).actions).toHaveLength(0)
    expect(head(claimOf()).more).toHaveLength(0)
    expect(readsClaims(['portal.supplierDocuments.view'])).toBe(true)
    expect(readsClaims(['portal.home.view', 'portal.jobs.view'])).toBe(false)
  })
})
