import { createElement } from 'react'
import { drawn } from '../../../lib/testing/drawn'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError, type ApiErrorKind } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen as peopleScreen } from '../people/fixtures'
import { designerSharesSchema, fetchDesignerShares, shareWithDesigners, stopSharing } from './api'
import { ORDER_13, REQUEST_1, share, SHARED, sharesOf } from './fixtures'
import { describeWords, designerNamesOf, DESIGNERS_NS, failedKeyOf, heldOf, historyWords, introWords, mayShareOnOrder, NO_NAMES, notOffered, planHeldOf, planOf, readsAgain, rowWordsOf, saidOf, say, seenItemsOf, seenWords, shareRowsOf, tickedOf, whereWords, type HeldFacts } from './model'
import { DesignerSharesCard } from './view/DesignerSharesCard'
import { DesignersSeeFact, type DesignersSeeModel } from './view/DesignersSeeFact'
import { HiddenWords } from './view/HiddenWords'
import { HistoryBody } from './view/HistoryWindow'
import { ShareOnOrderBody, type ShareOnOrderModel } from './view/ShareOnOrderWindow'

/**
 * N22 (owner round 2026-12-17, session 6) — "What designers see" on Your people, "Designers see" on an order and its window: the rows and
 * their words, why a switch waits, what a press does, the history in words, and the calls.
 */

const words = (locale: Locale = 'en') => createTranslator(locale, CATALOGUE[locale][DESIGNERS_NS] ?? {})
const t = words()
const day = (iso: string) => iso.slice(0, 10)
const draw = (node: ReturnType<typeof createElement>, locale: Locale = 'en') => drawn(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DESIGNERS_NS]) }, node))
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const FREE: HeldFacts = { mayManage: true, preview: false, offline: false, saving: false }
const refusal = (kind: ApiErrorKind) => new ApiError(kind, 400, 'CODE', 'in English')

describe('the three rows of the card', () => {
  it('prices · addresses · the customers’ details, all hidden at the start', () => {
    const rows = shareRowsOf(sharesOf())
    expect(rows.map((row) => row.what)).toEqual(['PRICE', 'ADDRESS', 'END_CUSTOMER'])
    expect(rows.every((row) => row.always === null && row.orders === 0)).toBe(true)
    expect(rows.map((row) => rowWordsOf(row).map((phrase) => phrase.key))).toEqual([['card.hidden.PRICE'], ['card.hidden.ADDRESS'], ['card.hidden.END_CUSTOMER']])
  })

  it('a thing shared always is on; one shared on an order alone stays off and says on how many orders', () => {
    const rows = shareRowsOf(SHARED)
    expect(rows.find((row) => row.what === 'ADDRESS')!.always?.id).toBe(share(1).id)
    const prices = rows.find((row) => row.what === 'PRICE')!
    expect(prices).toMatchObject({ always: null, orders: 1 })
    expect(rowWordsOf(prices).map((phrase) => say(t, phrase)).join(' ')).toContain('Shared on 1 order: see History.')
    // stopped: hidden again, no order counted
    expect(rows.find((row) => row.what === 'END_CUSTOMER')).toMatchObject({ always: null, orders: 0 })
  })

  it('names the designers, or says the general words', () => {
    const names = designerNamesOf(
      [
        { name: 'Dario Finto', roleKey: 'customer-designer', status: 'ACTIVE' },
        { name: 'Elio Finto', roleKey: 'customer-designer', status: 'SUSPENDED' },
        { name: 'Luca Bianchi', roleKey: 'customer-buyer', status: 'ACTIVE' },
      ],
      [{ name: 'Dina Prova', role: 'Factory designer' }, { name: 'Sam Esempio', role: 'Sales for your brand' }],
    )
    expect(names).toEqual({ yours: ['Dario Finto'], factory: ['Dina Prova'] })
    expect(describeWords(names, t)).toBe('Your designer (Dario Finto) and the factory designer (Dina Prova) never see these, unless you share them.')
    expect(describeWords(NO_NAMES, t)).toBe('Your designers and the factory designers never see these, unless you share them.')
    expect(introWords(NO_NAMES, t)).toContain('on this order only')
  })
})

describe('why a switch or a button waits', () => {
  it('a preview, then who may, then the connection, then the one on its way; else nothing', () => {
    expect(heldOf(FREE)).toBeNull()
    expect(heldOf({ ...FREE, preview: true, mayManage: false, offline: true })).toEqual({ key: 'held.preview' })
    expect(heldOf({ ...FREE, mayManage: false, offline: true })).toEqual({ key: 'held.notAdmin' })
    expect(say(t, heldOf({ ...FREE, mayManage: false, admins: ['Anna Esempio'] }))).toBe('Only your Admin (Anna Esempio) can change this.')
    expect(heldOf({ ...FREE, offline: true, saving: true })).toEqual({ key: 'held.offline' })
    expect(heldOf({ ...FREE, saving: true })).toEqual({ key: 'held.saving' })
  })

  it('every reason has its words in both languages', () => {
    for (const locale of ['en', 'it'] as const)
      for (const key of ['preview', 'notAdmin', 'notAdminNamed', 'offline', 'saving', 'nothing', 'unchanged']) expect(words(locale)(`held.${key}`, { names: 'A' }), `${locale} ${key}`).not.toBe(`held.${key}`)
  })
})

describe('the history', () => {
  it('who shared, when, and who stopped it', () => {
    expect(historyWords(SHARED.history[0]!, t, day)).toBe('Shared since 2026-12-17 by Anna Esempio')
    expect(historyWords(SHARED.history[2]!, t, day)).toBe('Shared since 2026-12-10 by Anna Esempio · stopped 2026-12-12 by Anna Esempio')
    expect(historyWords({ ...SHARED.history[2]!, sharedByName: null, endedByName: null }, t, day)).toBe('Shared since 2026-12-10 · stopped 2026-12-12')
  })

  it('where: always, the order by the brand’s own number, else its subject or reference', () => {
    expect(whereWords(null, t)).toBe('Always')
    expect(whereWords(ORDER_13, t)).toBe('Your order 13')
    expect(whereWords(REQUEST_1, t)).toBe('Rain covers')
    expect(whereWords({ ...REQUEST_1, subject: null, customerRef: 'PO-ALPHA-1' }, t)).toBe('PO-ALPHA-1')
    expect(whereWords({ ...REQUEST_1, subject: null }, t)).toBe('An order without a number')
  })

  it('draws one line per share; nothing shared yet says so', () => {
    const text = textOf(draw(createElement(HistoryBody, { rows: SHARED.history })))
    expect(text).toContain('Prices · Your order 13')
    expect(text).toContain('Delivery and billing addresses · Always')
    expect(text).toContain('stopped 12/12/2026 by Anna Esempio')
    expect(textOf(draw(createElement(HistoryBody, { rows: [] })))).toContain('Nothing was shared yet.')
  })
})

describe('one order: the fact and the window', () => {
  const onOrder = sharesOf({ onOrder: [share(2, { what: 'PRICE', order: ORDER_13 })] })
  const fact = (over: Partial<DesignersSeeModel> = {}): DesignersSeeModel => ({ items: [], mayManage: true, more: true, held: null, failed: null, said: null, ...over })

  it('what is seen: always (by the brand’s switch), or since when and by whom', () => {
    expect(seenItemsOf(sharesOf())).toEqual([])
    const [prices] = seenItemsOf(onOrder)
    expect(prices).toMatchObject({ what: 'PRICE', always: false })
    expect(seenWords(prices!, t, day)).toBe('shared since 2026-12-17 by Anna Esempio')
    const [addresses] = seenItemsOf(sharesOf({ always: [share(1)], onOrder: [share(4, { order: ORDER_13 })] }))
    expect(addresses).toMatchObject({ what: 'ADDRESS', always: true })
    expect(seenWords(addresses!, t, day)).toBe('always shared (Your people)')
  })

  it('"Nothing private" with Share on this order… for the Admin; a person who cannot change it reads the words alone', () => {
    const admin = textOf(draw(createElement(DesignersSeeFact, { model: fact() })))
    expect(admin).toContain('Designers see')
    expect(admin).toContain('Nothing private')
    expect(admin).toContain('Share on this order…')
    const reader = draw(createElement(DesignersSeeFact, { model: fact({ mayManage: false, items: seenItemsOf(onOrder) }) }))
    expect(textOf(reader)).toContain('Prices shared since 17/12/2026 by Anna Esempio')
    expect(reader).not.toContain('<button')
  })

  it('shared on the order: Stop sharing beside it, named for the thing; held, it keeps its place and says why', () => {
    const html = draw(createElement(DesignersSeeFact, { model: fact({ items: seenItemsOf(onOrder) }) }))
    expect(html).toContain('aria-label="Stop sharing: Prices"')
    expect(textOf(html)).toContain('Share on this order…')
    expect(draw(createElement(DesignersSeeFact, { model: fact({ items: seenItemsOf(onOrder), held: { key: 'held.offline' } }) }))).toContain('No connection')
    // everything shared always: nothing more to offer on one order
    expect(mayShareOnOrder(sharesOf({ always: [share(1), share(5, { what: 'PRICE' }), share(6, { what: 'END_CUSTOMER' })] }))).toBe(false)
  })

  it('the window opens with what is shared on the order ticked; its button shares the new and stops the unticked, never an always one', () => {
    expect(tickedOf(onOrder)).toEqual(['PRICE'])
    expect(planOf(onOrder, ['PRICE'])).toEqual({ share: [], stop: [] })
    const swap = planOf(onOrder, ['ADDRESS'])
    expect(swap.share).toEqual(['ADDRESS'])
    expect(swap.stop.map((one) => one.id)).toEqual([share(2).id])
    expect(saidOf(swap)).toBe('said.saved')
    expect(saidOf(planOf(onOrder, []))).toBe('said.stopped')
    expect(saidOf(planOf(sharesOf(), ['PRICE']))).toBe('said.shared')
    expect(planOf(sharesOf({ always: [share(1)] }), ['ADDRESS'])).toEqual({ share: [], stop: [] })
  })

  it('its button waits while nothing is ticked or changed, with the reason', () => {
    expect(planHeldOf(FREE, sharesOf(), [])).toEqual({ key: 'held.nothing' })
    expect(planHeldOf(FREE, onOrder, ['PRICE'])).toEqual({ key: 'held.unchanged' })
    expect(planHeldOf(FREE, sharesOf(), ['PRICE'])).toBeNull()
    expect(planHeldOf({ ...FREE, offline: true }, sharesOf(), ['PRICE'])).toEqual({ key: 'held.offline' })
  })

  it('draws the three boxes with what each holds; a thing shared always has no box', () => {
    const model: ShareOnOrderModel = { order: { name: 'Your order 13', customerRef: 'PO-ALPHA-13' }, names: { yours: ['Dario'], factory: ['Dina'] }, customer: 'Marco Milano', always: ['ADDRESS'], ticked: ['PRICE'], shared: false, held: null, saving: false, failed: 'failed.conflict' }
    const html = draw(createElement(ShareOnOrderBody, { model, onTick: () => undefined }))
    const text = textOf(html)
    expect(html.match(/type="checkbox"/g)).toHaveLength(2)
    expect(text).toContain('Always (Your people)')
    expect(text).toContain('Phone, e-mail and address of Marco Milano.')
    expect(text).toContain('You can stop it at any time.')
    expect(text).toContain('Someone changed this a moment ago.')
  })
})

describe('the card on Your people', () => {
  const card = (id: string, locale: Locale = 'en') =>
    drawn(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(peopleScreen.view, { model: peopleScreen.cases.find((item) => item.id === id)!.model })))

  it('the Admin: three switches that work, above the people; the one shared always is on', () => {
    const html = card('designers-shared')
    const own = html.slice(html.indexOf('id="designers-see"'), html.indexOf('People of your company'))
    expect(own.length).toBeGreaterThan(0)
    expect(own.match(/role="switch"/g)).toHaveLength(3)
    expect(own.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(own).not.toContain('aria-disabled="true"')
    expect(textOf(own)).toContain('Always shared, also on papers like the packing list.')
    expect(textOf(own)).toContain('Only your Admin can change this. The factory cannot.')
  })

  it('a colleague: the same rows read only, each switch held with who can', () => {
    const html = card('designers-colleague')
    const own = html.slice(html.indexOf('id="designers-see"'), html.indexOf('People of your company'))
    expect(textOf(own)).toContain('Read only')
    expect(own.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(textOf(own)).toContain('Only your Admin (Anna Esempio) can change this. The factory cannot.')
  })

  it('before it is read: the three things are there by name, what is seen of them and the switch keep their place', () => {
    const model = { state: 'loading' as const, rows: [], names: NO_NAMES, admins: [], mayManage: false, held: null, failed: null, history: [] }
    const html = drawn(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'portal', 'portal-account', DESIGNERS_NS]) }, createElement(DesignerSharesCard, { model })))
    const read = drawn(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'portal', 'portal-account', DESIGNERS_NS]) }, createElement(DesignerSharesCard, { model: { ...model, state: 'ready' as const, rows: shareRowsOf(sharesOf()) } })))
    // The same rows with the same words: nothing under the card moves when they come.
    for (const words of ['Prices', t('card.onlyAdmin'), t('card.hidden.PRICE'), t('card.hidden.END_CUSTOMER')]) for (const one of [html, read]) expect(textOf(one), words).toContain(words)
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(html.match(/<span class="fw-dsee-switch"><span class="fw-kept-place" aria-hidden="true" inert="">/g)).toHaveLength(3)
    expect(html.match(/<span class="fw-pacc-muted" id="[^"]*"><span class="fw-kept-place" aria-hidden="true" inert="">/g)).toHaveLength(3)
    expect(read).not.toContain('fw-kept-place')
  })

  it('speaks Italian in the same place; without the read there is no card', () => {
    expect(textOf(card('designers', 'it'))).toContain(words('it')('card.title'))
    expect(card('admin')).not.toContain('designers-see')
  })
})

describe('the calls', () => {
  function recording(answer: unknown) {
    const calls: { method: string; path: string; options: Record<string, unknown> }[] = []
    const call = (method: string) => (path: string, options: Record<string, unknown>) => {
      calls.push({ method, path, options })
      return Promise.resolve((options.schema as { parse: (value: unknown) => unknown }).parse(answer))
    }
    return { calls, api: { get: call('GET'), post: call('POST') } as unknown as ApiClient }
  }

  it('reads of one order or of the brand; shares and stops with the version it saw', async () => {
    const { calls, api } = recording(SHARED)
    const order = { recordType: 'SalesOrder', recordId: ORDER_13.recordId } as const
    await fetchDesignerShares(api, null)
    await fetchDesignerShares(api, order)
    await shareWithDesigners(api, 'PRICE', order)
    await shareWithDesigners(api, 'ADDRESS', null)
    await stopSharing(api, { id: 'a/b', version: 3 })
    expect(calls.map((one) => `${one.method} ${one.path}`)).toEqual(['GET /portal/designer-shares', 'GET /portal/designer-shares', 'POST /portal/designer-shares', 'POST /portal/designer-shares', 'POST /portal/designer-shares/a%2Fb/end'])
    expect(calls[0]!.options.query).toBeUndefined()
    expect(calls[1]!.options.query).toEqual(order)
    expect(calls.slice(2).map((one) => one.options.body)).toEqual([{ what: 'PRICE', ...order }, { what: 'ADDRESS' }, { version: 3 }])
    for (const one of calls.slice(2)) expect(one.options.idempotencyKey).toEqual(expect.any(String))
  })

  it('a share of a kind this web does not know is left out, the others stay', () => {
    const read = designerSharesSchema.parse({ ...SHARED, history: [...SHARED.history, { ...share(9), what: 'LATER' }] })
    expect(read.history).toHaveLength(3)
  })

  it('a refusal in our words: a change by someone else is read again, a read that is not offered draws nothing', () => {
    expect(failedKeyOf(refusal('conflict'))).toBe('failed.conflict')
    expect(readsAgain(refusal('conflict'))).toBe(true)
    expect(failedKeyOf(refusal('forbidden'))).toBe('failed.forbidden')
    expect(readsAgain(refusal('forbidden'))).toBe(false)
    expect(notOffered(refusal('forbidden'))).toBe(true)
    expect(notOffered(new Error('x'))).toBe(false)
    expect(failedKeyOf(new Error('x'))).toBe('failed.network')
    for (const locale of ['en', 'it'] as const) for (const key of ['read', 'conflict', 'forbidden', 'gone', 'wait', 'signedOut', 'network']) expect(words(locale)(`failed.${key}`), `${locale} ${key}`).not.toBe(`failed.${key}`)
  })
})

describe('a value that is hidden', () => {
  it('draws the lock and the words, never an empty place', () => {
    const html = draw(createElement(HiddenWords, null, 'Hidden by your Admin'))
    expect(html).toContain('<svg')
    expect(textOf(html)).toContain('Hidden by your Admin')
  })
})
