import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { orderTitleWith } from '../../../lib/order-cells/order-title'
import { reviewDraftOf } from '../../../lib/order-draft/review-send'
import { ReviewSendBody, reviewReadingOf, type ReviewSendModel } from '../../../lib/order-draft/view/ReviewSendWindow'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../neworder/design-data'
import { orderRowSchema, type OrderRow } from './api'
import { orderWords } from './design-data'
import { orderTitleOf } from './model'
import { invoicePayOf, moneySchema } from './money'
import { sentLineOf, takeBackOutcomeOf, takeBackRefusalOf } from './sheet/model'
import { SentLine } from './sheet/view/SheetParts'

/**
 * PR-22 (video helper, 2026-12-21) — the customer portal's orders sheet and order page say only what is true:
 *  1. a partly refused Take it back shows BOTH what went back and what was refused, with the API's reason in the reader's language;
 *     "Take them back" is never offered for a set that holds an order that cannot go back ("Take back 1 of 2");
 *  2. Review and send never says "0 orders" while it reads the drafts;
 *  3. the payment plan sentence is plain sentence case ("One plan: …", "Un piano: …");
 *  4. an order with no subject is titled by its number alone ("Your order 1"), never "Your order 1 · New order" (both doors);
 *  5. an ISSUED deposit invoice (TD02) — the Files tab's "Deposit invoice" — is on the Money tab too, never "No invoice yet" beside it.
 */

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const json = (file: string) => JSON.parse(source(file)) as Record<string, unknown>
const yourOrder = (seq: number) => ({ seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })

function sent(id: string, seq: number, takeBack: boolean): OrderRow {
  return orderRowSchema.parse({
    kind: 'REQUEST',
    id,
    customerRef: null,
    subject: `Race suits ${seq}`,
    number: null,
    yourNumber: yourOrder(seq),
    orderedOn: null,
    status: 'REQUESTED',
    words: { it: 'Inviato', en: 'Sent' },
    promiseDate: null,
    originalPromiseDate: null,
    promiseMoved: false,
    movedLately: false,
    requestedDate: null,
    pieces: { ordered: 4, shipped: 0, open: 4 },
    netAmount: null,
    currency: 'EUR',
    nextShipment: null,
    progressPercent: null,
    page: { kind: 'request', id },
    life: 'SENT',
    lines: [],
    ownColumnIds: [],
    waits: [],
    may: { edit: false, send: false, delete: false, takeBack, picture: true },
  })
}

const answered = (locale: 'en' | 'it' = 'en') =>
  new ApiError('conflict', 409, 'conflict', locale === 'it' ? 'La fabbrica ha già risposto a questo ordine.' : 'The factory has already answered this order.', null, [{ path: 'refusal/ANSWERED', message: '…' }])

describe('PR-22 item 1 — Take it back: what went back AND what was refused, never one hiding the other', () => {
  it('the API\'s reason in the READER\'s language (its refusal code → the domain\'s words); none named: null (the page\'s own words)', () => {
    expect(takeBackRefusalOf(answered('en'), 'it')).toBe('La fabbrica ha già risposto a questo ordine.')
    expect(takeBackRefusalOf(answered('it'), 'en')).toBe('The factory has already answered this order.')
    expect(takeBackRefusalOf(new ApiError('conflict', 409, 'conflict', 'Version clash.'), 'en')).toBeNull()
    expect(takeBackRefusalOf(new Error('offline'), 'en')).toBeNull()
  })

  it('two sent, one refused: one went back, the refused one stays named with why (one: its words; several: each by its number)', () => {
    const rows = [sent('r-7', 7, true), sent('r-8', 8, true)]
    const why = 'The factory has already answered this order.'
    expect(takeBackOutcomeOf([{ id: 'r-7', refused: null }, { id: 'r-8', refused: why }], rows)).toEqual({ wentBack: ['r-7'], refused: 1, why })
    expect(takeBackOutcomeOf([{ id: 'r-7', refused: why }, { id: 'r-8', refused: why }], rows)).toEqual({ wentBack: [], refused: 2, why: `Your order 7: ${why} · Your order 8: ${why}` })
    expect(takeBackOutcomeOf([{ id: 'r-7', refused: null }], rows)).toEqual({ wentBack: ['r-7'], refused: 0, why: null })
  })

  it('the page keeps the line for the orders still sent (with why) and says how many are drafts again — never closed on a part', () => {
    const page = source('./OrdersPage.tsx')
    expect(page).toContain("answers.push({ id, refused: takeBackRefusalOf(error, locale === 'it' ? 'it' : 'en') ?? refusalWords(error) })")
    expect(page).toContain("setSentState({ busy: false, refused: outcome.why === null ? null : ts('ordersSheet.notTakenBack', { count: outcome.refused, why: outcome.why }) })")
    expect(page).toContain('setSentIds((now) => now.filter((id) => !outcome.wentBack.includes(id)))')
    expect(page).not.toMatch(/setSentIds\(\[\]\)\s*setNotice\(ts\('ordersSheet\.takenBack'/)
    const line = textOf(render(createElement(SentLine, { model: { titles: ['Race suits 8'], numbers: ['Your order 8'], takeBack: false, busy: false, refused: createTranslator('en', CATALOGUE.en['portal-ordering'] ?? {})('ordersSheet.notTakenBack', { count: 1, why: 'The factory has already answered this order.' }) } })))
    expect(line).toContain('Sent: Your order 8 · Race suits 8.')
    expect(line).toContain('Not taken back: The factory has already answered this order.')
  })

  it('two sent, only one may go back: "Take back 1 of 2" (en) / "Riprendetene 1 di 2" (it) — never "Take them back"', () => {
    const rows = [sent('r-7', 7, true), sent('r-8', 8, false)]
    const line = sentLineOf(rows, ['r-7', 'r-8'])!
    expect(line.takeBack).toEqual(['r-7'])
    const model = { titles: line.titles, numbers: line.numbers, takeBack: true, takeBackCount: line.takeBack.length, busy: false, refused: null }
    const en = textOf(render(createElement(SentLine, { model })))
    expect(en).toContain('Take back 1 of 2')
    expect(en).not.toContain('Take them back')
    expect(textOf(render(createElement(SentLine, { model }), 'it'))).toContain('Riprendetene 1 di 2')
    // all of them may: "Take them back", as before
    expect(textOf(render(createElement(SentLine, { model: { ...model, takeBackCount: 2 } })))).toContain('Take them back')
    expect(source('./OrdersPage.tsx')).toContain('takeBackCount: sentLine.takeBack.length,')
  })
})

describe('PR-22 item 2 — Review and send while it reads: a reading state, never "0 orders"', () => {
  const reading: ReviewSendModel = { open: true, drafts: [], currency: 'EUR', note: '', noteDoor: true, held: null, busy: true, results: null }
  it('no draft read yet: "Reading what you send…" (en / it), no count, no card', () => {
    expect(reviewReadingOf(reading)).toBe(true)
    const en = textOf(render(createElement(ReviewSendBody, { model: reading, actions: { onClose: () => undefined } })))
    expect(en).toContain('Reading what you send…')
    expect(en).not.toMatch(/\b0 orders\b/)
    expect(en).not.toContain('Nothing here stops you.')
    expect(textOf(render(createElement(ReviewSendBody, { model: reading, actions: { onClose: () => undefined } }), 'it'))).toContain('Stiamo leggendo cosa inviate…')
  })
  it('once read: the drafts, as before; an answer (results) is never "reading"', () => {
    const one = reviewDraftOf(kindsRecord({ request: { subject: 'Race team kit' } }), 'Race team kit')
    expect(reviewReadingOf({ drafts: [one], results: null })).toBe(false)
    expect(reviewReadingOf({ drafts: [], results: { sent: 0, refused: [] } })).toBe(false)
    expect(textOf(render(createElement(ReviewSendBody, { model: { ...reading, drafts: [one], busy: false }, actions: { onClose: () => undefined } })))).not.toContain('Reading what you send…')
  })
})

describe('PR-22 item 3 — the payment plan sentence in plain sentence case (en + it, portal and office)', () => {
  it('"One plan: …" / "Un piano: …"; never "ONE plan" or "UN piano"', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const file of ['portal-order-page', 'order-record-flow']) {
        const text = source(`../../../../messages/${locale}/${file}.json`)
        expect(text, `${locale}/${file}`).not.toMatch(/ONE plan|UN piano/)
      }
    }
    const portal = json('../../../../messages/en/portal-order-page.json') as { tabs?: unknown }
    expect(JSON.stringify(portal)).toContain('"steps":"One plan: {count} payment steps."')
    expect(JSON.stringify(json('../../../../messages/it/portal-order-page.json'))).toContain('"steps":"Un piano: {count} pagamenti."')
    expect(JSON.stringify(json('../../../../messages/en/order-record-flow.json'))).toContain('"split":"One plan: {pct} % with the order, the rest {when}."')
  })
})

describe('PR-22 item 4 — no subject: the number alone, never "· New order" (the ONE title rule, both doors)', () => {
  it('the portal: "Your order 1" (en) / "Il vostro ordine 1" (it); a subject still joins', () => {
    expect(orderTitleOf({ yourNumber: yourOrder(1), customerRef: 'SEED-PO-77', subject: null }, 'en', orderWords('en').t)).toBe('Your order 1')
    expect(orderTitleOf({ yourNumber: yourOrder(1), customerRef: 'SEED-PO-77', subject: '  ' }, 'it', orderWords('it').t)).toBe('Il vostro ordine 1')
    expect(orderTitleOf({ yourNumber: yourOrder(13), customerRef: null, subject: 'Team suit' }, 'en', orderWords('en').t)).toBe('Your order 13 · Team suit')
  })
  it('the office: the same helper — "SEED-SO-0002" alone', () => {
    expect(orderTitleWith('SEED-SO-0002', null)).toBe('SEED-SO-0002')
    expect(orderTitleWith('SEED-SO-0002', ' Spring kit ')).toBe('SEED-SO-0002 · Spring kit')
  })
})

describe('PR-22 item 5 — Money lists the issued deposit invoice the Files tab shows (seed: Your order 1, SEED-PO-77, FT-2026-00003)', () => {
  it('the read carries it as its own kind; it is paid through its deposit request (PAID / PART / OPEN as any invoice)', () => {
    const invoice = { id: 'i-1', kind: 'DEPOSIT_INVOICE', number: 'FT-2026-00003', date: '2026-11-02', amount: 32400, open: 0, documentId: null }
    expect(moneySchema.shape.invoices.parse([invoice])[0]?.kind).toBe('DEPOSIT_INVOICE')
    expect(invoicePayOf({ kind: 'DEPOSIT_INVOICE', amount: 32400, open: 0 })).toBe('PAID')
    expect(invoicePayOf({ kind: 'DEPOSIT_INVOICE', amount: 32400, open: 32400 })).toBe('OPEN')
  })
  it('the API reads the issued TD02s of the order\'s deposit requests (never a draft) and lists them first; Invoiced stays the goods\'', () => {
    const api = source('../../../../../factory-api/src/modules/sales/portal-orders/money.ts')
    expect(api).toContain("where: { docType: 'TD02', status: { not: 'DRAFT' }, depositRequestId: { in: requestIds } }")
    // FR-13 (R2 #9) moved the pin: a deposit invoice's open is also less its own credit notes (the row is built in a block now). Still
    // listed first: before the goods' invoices and the credit notes.
    const deposits = api.indexOf('...read.depositInvoices.map((row) => {')
    expect(deposits).toBeGreaterThan(-1)
    expect(api).toContain("return { id: row.id, kind: 'DEPOSIT_INVOICE' as const")
    expect(deposits).toBeLessThan(api.indexOf("...read.invoices.map((row) => ({ id: row.id, kind: 'INVOICE' as const"))
    expect(deposits).toBeLessThan(api.indexOf("...read.credits.map((row) => ({ id: row.id, kind: 'CREDIT_NOTE' as const"))
    expect(source('./view/MoneyTab.tsx')).toContain("depositInvoices > 0 ? page('money.tile.depositOnly') : page('money.tile.noInvoice')")
  })
  it('its words in en and it: the row and the tile', () => {
    const page = (locale: 'en' | 'it') => createTranslator(locale, CATALOGUE[locale]['portal-order-page'] ?? {})
    expect(page('en')('money.invoice.DEPOSIT_INVOICE')).toBe('Deposit invoice')
    expect(page('it')('money.invoice.DEPOSIT_INVOICE')).toBe('Fattura di acconto')
    expect(page('en')('money.tile.depositOnly')).toBe('Only the deposit invoice so far')
    expect(page('it')('money.tile.depositOnly')).toBe('Per ora solo la fattura di acconto')
  })
})
