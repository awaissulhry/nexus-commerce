import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import {
  acceptAgreement,
  addPayment,
  customerRecordSchema,
  customersSchema,
  deleteCustomers,
  exportBook,
  fetchAgreement,
  fetchCustomers,
  fetchLinkable,
  fetchPayments,
  isAgreementGate,
  linkOrder,
  newCustomer,
  patchCustomer,
  payRowSchema,
  refusalWordsOf,
  setKind,
  setSaleAmount,
} from './api'
import { FREE, MARCO_RECORD, PAY_ROWS, ROWS } from './fixtures'
import {
  AMOUNT_MAX,
  BOOK_NS,
  aboveOpen,
  chipStatusOf,
  customerHref,
  customerLetters,
  customersShown,
  deleteOutcome,
  firstName,
  isPhoneRoom,
  isWebLink,
  kindCounts,
  mailLink,
  mailMany,
  mailsOf,
  minorToTyped,
  orderHref,
  ordersLinked,
  paidPercent,
  parseAmount,
  payCounts,
  payDayProblem,
  payRowOfRecord,
  payStateOf,
  payTotals,
  paymentsShown,
  pictureOf,
  roomWithout,
  rowOfRecord,
  telLink,
  waLink,
} from './model'
import { payRowsOf } from './view/PaymentsGrid'
import { orderWords } from './view/pay-parts'
import { AcceptView } from './view/AcceptView'

/**
 * owr-s3-2 — Your customers + Payments (design prototype/js/crm.js; plan § 1 group 1, D10, D11 line 5). The book's rules, its API layer
 * (the routes builder S built in owr-s3-1: `/portal/brand-book/agreement`, `/portal/brand-customers…`; money absent without the price
 * grain; the 403 `agreement` gate), the route doors and the acceptance screen. Written, not run (Owner rule: checks at the end).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const PARTY = join(HERE, '../../../app/(portal)/p/[party]')
const kindWord = (kind: string) => ({ RIDER: 'Rider', TEAM: 'Team', SHOP: 'Shop', COMPANY: 'Company' })[kind] ?? kind
const say = (key: string, params?: Readonly<Record<string, string | number>>) => (key === 'talk.subjectOrder' ? 'Your order' : `${key}${params ? JSON.stringify(params) : ''}`)

/** A client that records each call and answers what the test gives it. */
function recording(answer: unknown) {
  const calls: { method: string; path: string; body?: unknown; query?: unknown; key?: string }[] = []
  const api: ApiClient = {
    request: async (method, path, options) => {
      calls.push({ method, path, body: options?.body, query: options?.query, key: options?.idempotencyKey })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    get: async (path, options) => {
      calls.push({ method: 'GET', path, query: options?.query })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    post: async (path, options) => {
      calls.push({ method: 'POST', path, body: options?.body, key: options?.idempotencyKey })
      return (options?.schema ? options.schema.parse(answer) : answer) as never
    },
    bytes: async (path, options) => {
      calls.push({ method: 'GET', path, query: options?.query })
      return new Uint8Array([1])
    },
  }
  return { api, calls }
}

describe('owr-s3-2 — the routes', () => {
  it('Your customers and Payments draw the book (no stub); the customer page stays owr-s3-3\'s stub in this PR', () => {
    expect(readFileSync(join(PARTY, 'customers/page.tsx'), 'utf8')).toContain('<BookRoute page="customers" />')
    expect(readFileSync(join(PARTY, 'customers/payments/page.tsx'), 'utf8')).toContain('<BookRoute page="payments" />')
    expect(existsSync(join(PARTY, 'customers/[customerId]/page.tsx'))).toBe(true)
  })

  it('the route opens only a customer portal with portal.brandCustomers.view, Payments only with prices, after GET /portal/access', () => {
    const route = readFileSync(join(HERE, 'BookRoute.tsx'), 'utf8')
    expect(route).toContain("frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.brandCustomers.view')")
    expect(route).toContain('frame.access.role?.seesPrices === true')
    expect(route).toContain("if (page === 'payments') return money ? <PaymentsPage /> : <PaymentsClosed />")
  })

  it('nothing of the book goes to a shared pipe: no live channel, no search, no thread, no office path', () => {
    for (const file of ['api.ts', 'CustomersPage.tsx', 'PaymentsPage.tsx', 'use-book.ts']) {
      const text = readFileSync(join(HERE, file), 'utf8')
      expect(text, file).not.toMatch(/usePortalLive|\/search|threads|\/sales\/|\/w\//)
    }
  })
})

describe('owr-s3-2 — the API layer speaks builder S\'s routes', () => {
  it('reads the agreement first (not gated), then the list (archived false | true), Payments and the free orders', async () => {
    const one = recording({ textVersion: 'placeholder-2026-11-30', textKey: 'brandBook.agreement.placeholder', final: false, accepted: false, acceptedAt: null, acceptedBy: null, mayAccept: true })
    expect((await fetchAgreement(one.api)).accepted).toBe(false)
    expect(one.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-book/agreement' })
    const two = recording({ customers: ROWS, counts: { ALL: 4, RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0, archived: 0 }, linkedOrders: 3, may: { manage: true, money: true } })
    await fetchCustomers(two.api, true)
    expect(two.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-customers', query: { kind: 'ALL', archived: 'true' } })
    const three = recording({ counts: { ALL: 4, NOT_PAID: 1, PART_PAID: 1, PAID: 1 }, rows: PAY_ROWS, may: { manage: true, money: true } })
    await fetchPayments(three.api)
    expect(three.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-customers/payments', query: { state: 'ALL' } })
    const four = recording({ orders: FREE })
    expect(await fetchLinkable(four.api)).toHaveLength(2)
    expect(four.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-customers/orders/linkable' })
  })

  it('accepts once with the text version (idempotent)', async () => {
    const { api, calls } = recording({ textVersion: 'v1', textKey: 'k', final: false, accepted: true, acceptedAt: '2026-11-30T09:00:00Z', acceptedBy: { id: 'u-b', name: 'Bianca Brand' }, mayAccept: true })
    await acceptAgreement(api, 'v1')
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/portal/brand-book/agreement', body: { textVersion: 'v1' } })
    expect(calls[0]!.key).toBeTruthy()
  })

  it('writes: a new customer, a main-contact cell, the kind of many, an order link, a sale amount, a payment, delete, export', async () => {
    const { api, calls } = recording({ ...MARCO_RECORD, customer: MARCO_RECORD, changed: 2, deleted: 1, archived: 1 })
    await newCustomer(api, 'Luca Lago')
    await patchCustomer(api, MARCO_RECORD.id, 3, { mainContact: { phone: '+39 000 555 0199' } })
    await setKind(api, [ROWS[0]!.id, ROWS[3]!.id], 'TEAM')
    await linkOrder(api, MARCO_RECORD.id, FREE[0]!)
    await setSaleAmount(api, MARCO_RECORD.id, 'l-k1', 1, 150_000)
    await addPayment(api, MARCO_RECORD.id, { amount: { full: true, open: 95_000 }, paidOn: '2026-11-30', method: 'CASH', note: '' })
    await addPayment(api, MARCO_RECORD.id, { amount: { minor: 20_000 }, paidOn: '2026-11-30', method: 'CASH', note: 'Deposit' })
    await deleteCustomers(api, [ROWS[0]!.id, ROWS[3]!.id])
    await exportBook(api, [], 'it')
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /portal/brand-customers',
      `PATCH /portal/brand-customers/${MARCO_RECORD.id}`,
      'POST /portal/brand-customers/kind',
      `POST /portal/brand-customers/${MARCO_RECORD.id}/orders`,
      `PATCH /portal/brand-customers/${MARCO_RECORD.id}/orders/l-k1`,
      `POST /portal/brand-customers/${MARCO_RECORD.id}/payments`,
      `POST /portal/brand-customers/${MARCO_RECORD.id}/payments`,
      'POST /portal/brand-customers/delete',
      'GET /portal/brand-customers/export',
    ])
    expect(calls[1]!.body).toEqual({ version: 3, mainContact: { phone: '+39 000 555 0199' } })
    expect(calls[3]!.body).toEqual({ recordType: 'SalesOrder', recordId: 'so-0107' })
    expect(calls[4]!.body).toEqual({ version: 1, saleAmount: 150_000 })
    expect(calls[5]!.body).toEqual({ full: true, amount: 95_000, paidOn: '2026-11-30', method: 'CASH', note: '' })
    expect(calls[6]!.body).toEqual({ full: false, amount: 20_000, paidOn: '2026-11-30', method: 'CASH', note: 'Deposit' })
    expect(calls[8]!.query).toEqual({ format: 'XLSX', locale: 'it', ids: undefined })
  })

  it('money is ABSENT for a role without prices: the schemas keep it absent, never 0', () => {
    const { money: _money, lastPayment: _last, ...plainRow } = PAY_ROWS[0]!
    const row = payRowSchema.parse({ ...plainRow, orders: plainRow.orders.map(({ saleAmount: _sale, ...link }) => link) })
    expect(row.money).toBeUndefined()
    expect(row.orders[0]!.saleAmount).toBeUndefined()
    expect(payStateOf(row.money)).toBe('NO_SALE')
    const { money: _m, payments: _p, ...plainRecord } = MARCO_RECORD
    const record = customerRecordSchema.parse(plainRecord)
    expect(record.money).toBeUndefined()
    expect(record.payments).toBeUndefined()
    expect(customersSchema.parse({ customers: ROWS, counts: { ALL: 4, RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0, archived: 0 }, linkedOrders: 3, may: { manage: false, money: false } }).customers).toHaveLength(4)
  })

  it('the gate: 403 with the issue path `agreement`; a refusal\'s own words (400 issue, 409 domain), never a stale version\'s', () => {
    expect(isAgreementGate(new ApiError('forbidden', 403, 'forbidden', 'Accept the agreement first.', null, [{ path: 'agreement', message: 'placeholder-2026-11-30' }]))).toBe(true)
    expect(isAgreementGate(new ApiError('forbidden', 403, 'forbidden', 'No.', null, []))).toBe(false)
    expect(refusalWordsOf(new ApiError('invalid', 400, 'invalid', 'x', null, [{ path: 'body/paidOn', message: 'A payment came in today or before.' }]))).toBe('A payment came in today or before.')
    expect(refusalWordsOf(new ApiError('conflict', 409, 'invalid_state', 'This customer is in the archive.', null, []))).toBe('This customer is in the archive.')
    expect(refusalWordsOf(new ApiError('conflict', 409, 'conflict', 'This BrandCustomer changed since it was read', null, [{ path: 'version', message: 'The current version is 4.' }]))).toBeNull()
    expect(refusalWordsOf(new Error('x'))).toBeNull()
  })
})

describe('owr-s3-2 — the book\'s rules (design crm.js)', () => {
  it('letters, first name', () => {
    expect(customerLetters('Team Alfa Racing')).toBe('TA')
    expect(customerLetters('Torino Moto Shop')).toBe('TM')
    expect(customerLetters('  ')).toBe('?')
    expect(firstName(ROWS[1]!)).toBe('Anna')
    expect(firstName({ name: 'Rita Roma', contact: null })).toBe('Rita')
  })

  it('the paid state comes from the server (No sale yet · Not paid · Part paid · Paid in full); the bar', () => {
    expect([PAY_ROWS[3], PAY_ROWS[2], PAY_ROWS[0], PAY_ROWS[1]].map((row) => payStateOf(row!.money))).toEqual(['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID'])
    expect(paidPercent(PAY_ROWS[0]!.money)).toBe(34)
    expect(paidPercent(PAY_ROWS[3]!.money)).toBe(0)
  })

  it('Your customers: kind chips with counts, the search (name, kind, contact, delivery address), orders linked', () => {
    expect(kindCounts(ROWS)).toEqual({ ALL: 4, RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 })
    expect(customersShown(ROWS, 'RIDER', '', kindWord).map((row) => row.name)).toEqual(['Marco Milano', 'Rita Roma'])
    expect(customersShown(ROWS, 'ALL', 'modena', kindWord).map((row) => row.name)).toEqual(['Team Alfa Racing'])
    expect(customersShown(ROWS, 'ALL', '0103', kindWord).map((row) => row.name)).toEqual(['Torino Moto Shop'])
    expect(customersShown(ROWS, 'ALL', 'shop', kindWord).map((row) => row.name)).toEqual(['Torino Moto Shop'])
    expect(ordersLinked(ROWS)).toBe(3)
  })

  it('Payments: chips with counts, the totals (one customer\'s overpayment never hides another\'s debt)', () => {
    expect(payCounts(PAY_ROWS)).toEqual({ ALL: 4, NOT_PAID: 1, PART_PAID: 1, PAID: 1 })
    expect(paymentsShown(PAY_ROWS, 'PART_PAID').map((row) => row.name)).toEqual(['Marco Milano'])
    const over = { ...PAY_ROWS[1]!, money: { sold: 420_000, received: 450_000, open: -30_000, over: 30_000, state: 'PAID' as const } }
    expect(payTotals([PAY_ROWS[0]!, over, PAY_ROWS[2]!])).toEqual({ sold: 695_000, received: 500_000, owed: 225_000, over: 30_000, owing: 2 })
  })

  it('the grid rows: a customer, its orders, "Link an order…" (only with free orders and the right); shut hides the children', () => {
    expect(payRowsOf([PAY_ROWS[0]!, PAY_ROWS[3]!], new Set(), FREE, true).map((row) => row.kind)).toEqual(['P', 'C', 'N', 'P', 'N'])
    expect(payRowsOf([PAY_ROWS[0]!], new Set([PAY_ROWS[0]!.id]), FREE, true).map((row) => row.kind)).toEqual(['P'])
    expect(payRowsOf([PAY_ROWS[0]!], new Set(), [], true).map((row) => row.kind)).toEqual(['P', 'C'])
    expect(payRowsOf([PAY_ROWS[0]!], new Set(), FREE, false).map((row) => row.kind)).toEqual(['P', 'C'])
    expect(payRowsOf([], new Set(), FREE, true).map((row) => row.kind)).toEqual(['E'])
  })

  it('a write\'s answer (the record) becomes a row of each grid', () => {
    const row = rowOfRecord(MARCO_RECORD)
    expect(row).toMatchObject({ id: MARCO_RECORD.id, version: 4, contact: { phone: '+39 000 555 0199' }, delivery: { city: 'Milano' }, orders: { count: 1 } })
    const pay = payRowOfRecord(MARCO_RECORD)
    expect(pay.lastPayment).toEqual({ paidOn: '2026-11-30', amount: 20_000 })
    expect(pay.money!.state).toBe('PART_PAID')
  })

  it('delete: a customer with an order goes to the archive, else it is deleted (R30 a; the server has the last word)', () => {
    expect(deleteOutcome([ROWS[0]!, ROWS[3]!, ROWS[2]!])).toEqual({ deleted: 1, archived: 2 })
  })

  it('an order of the book: its address, its picture, its chip, its name ("Your order 13"; a Sent order: "Your order")', () => {
    expect(orderHref('/p/SR', FREE[0]!.order)).toBe('/p/SR/orders/so-0107')
    expect(orderHref('/p/SR', FREE[1]!.order)).toBe('/p/SR/orders/requests/rq-0001')
    expect(pictureOf(FREE[0]!.order)).toEqual({ source: 'customerOrder', id: 'so-0107' })
    expect(pictureOf(FREE[1]!.order)).toEqual({ source: 'customerRequest', id: 'rq-0001' })
    expect(chipStatusOf(FREE[1]!.order)).toBe('SENT')
    expect(chipStatusOf({ status: 'SOMETHING_NEW' })).toBeNull()
    expect(orderWords(say, FREE[0]!.order)).toBe('Your order 15')
    expect(orderWords(say, FREE[1]!.order)).toBe('Your order')
    expect(orderWords(say, null)).toBe('Your order')
  })

  it('talk links open the brand\'s own apps with the text ready; nothing is sent', () => {
    expect(waLink('+39 000 555 0101', 'Hello Marco,')).toBe('https://wa.me/390005550101?text=Hello%20Marco%2C')
    expect(waLink(null, '')).toBe('https://wa.me/')
    expect(mailLink('marco@example.com', 'Payment', 'Hi')).toBe('mailto:marco%40example.com?subject=Payment&body=Hi')
    expect(mailMany(['a@example.com', 'b@example.com'], '', '')).toBe('mailto:?bcc=a%40example.com,b%40example.com&subject=')
    expect(telLink('+39 000 555 0101')).toBe('tel:+390005550101')
    expect(mailsOf([ROWS[0]!, ROWS[3]!, ROWS[1]!])).toEqual(['marco@example.com', 'anna@example.com'])
    expect(isWebLink('https://example.com/marco')).toBe(true)
    expect(isWebLink('javascript:alert(1)')).toBe(false)
  })

  it('a typed amount: a number or a sum, exact to the cent (never a float), empty = null, nonsense = undefined', () => {
    expect(parseAmount('1450')).toBe(145_000)
    expect(parseAmount('=1200+250')).toBe(145_000)
    expect(parseAmount('3*150')).toBe(45_000)
    expect(parseAmount('=(100+50)/3')).toBe(5_000)
    expect(parseAmount('0.1+0.2')).toBe(30)
    expect(parseAmount('1.450,50')).toBe(145_050)
    expect(parseAmount('1,450.50')).toBe(145_050)
    expect(parseAmount('12,5')).toBe(1_250)
    expect(parseAmount('€ 99')).toBe(9_900)
    expect(parseAmount('10/3')).toBe(333)
    expect(parseAmount('2/3')).toBe(67)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('=')).toBeNull()
    expect(parseAmount('abc')).toBeUndefined()
    expect(parseAmount('5/0')).toBeUndefined()
    expect(parseAmount('=1+')).toBeUndefined()
    expect(minorToTyped(145_000)).toBe('1450')
    expect(minorToTyped(145_050)).toBe('1450.50')
    expect(minorToTyped(null)).toBe('')
    expect(AMOUNT_MAX).toBe(999_999_900)
  })

  it('the payment window: a day today or before, never before 2000; the warning above what is open; the room of a change', () => {
    expect(payDayProblem('2026-11-30', '2026-11-30')).toBeNull()
    expect(payDayProblem('2999-12-31', '2026-11-30')).toBe('future')
    expect(payDayProblem('1900-01-01', '2026-11-30')).toBe('early')
    expect(payDayProblem('', '2026-11-30')).toBe('missing')
    expect(aboveOpen(200_000, 95_000)).toBe(105_000)
    expect(aboveOpen(20_000, 95_000)).toBe(0)
    expect(aboveOpen(10_000, -5_000)).toBe(10_000)
    expect(roomWithout(PAY_ROWS[0]!.money, 50_000)).toBe(145_000)
  })

  it('addresses: the customer page; the phone room under 640 px', () => {
    expect(customerHref('/p/SR', ROWS[0]!.id)).toBe(`/p/SR/customers/${ROWS[0]!.id}`)
    expect(customerHref('/p/SR', ROWS[0]!.id, 'money')).toBe(`/p/SR/customers/${ROWS[0]!.id}?tab=money`)
    expect([isPhoneRoom(0), isPhoneRoom(390), isPhoneRoom(640), isPhoneRoom(1088)]).toEqual([false, true, false, false])
  })
})

describe('owr-s3-2 — words (en + it, voi) and the acceptance screen', () => {
  const draw = (locale: 'en' | 'it', mayAccept: boolean) =>
    renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale, messages: messagesFor(locale, [BOOK_NS]) },
        createElement(AcceptView, {
          agreement: { textVersion: 'placeholder-2026-11-30', textKey: 'brandBook.agreement.placeholder', final: false, accepted: false, acceptedAt: null, acceptedBy: null, mayAccept },
          company: 'Seed Racing',
          admins: ['Bianca Brand'],
          busy: false,
          refused: null,
          onAccept: () => undefined,
        }),
      ),
    )

  it('the area stays closed until the brand accepts: the agreement\'s text is a placeholder (the adviser writes it), the admin accepts', () => {
    const html = draw('en', true)
    expect(html).toContain('Before you open Your customers')
    expect(html).toContain('The text comes from the factory')
    expect(html).toContain('Accept for Seed Racing')
    expect(html).toContain('Version placeholder-2026-11-30')
    const other = draw('en', false)
    expect(other).not.toContain('Accept for')
    expect(other).toContain('Ask Bianca Brand')
    expect(draw('it', true)).toContain('Accettate per Seed Racing')
  })

  it('the design\'s words are in both catalogues, the same keys, Italian in voi', () => {
    const en = JSON.parse(readFileSync(join(HERE, '../../../../messages/en/portal-book.json'), 'utf8'))
    const it_ = JSON.parse(readFileSync(join(HERE, '../../../../messages/it/portal-book.json'), 'utf8'))
    const keys = (value: unknown, at = ''): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => keys(inner, at ? `${at}.${key}` : key)) : [at])
    expect(keys(it_).sort()).toEqual(keys(en).sort())
    expect(en.grid.newRow).toBe('Type a name to add a customer')
    expect(en.own.lead).toBe('This is your own book.')
    expect(en.pay.lock).toBe('Your own money. The factory does not see it. It is not the factory price.')
    expect(en.win.full).toBe('Full payment · {amount}')
    expect(en.win.warn).toBe('This is {more} more than the {open} that is open. Save it only if your customer really paid it.')
    expect(Object.keys(en.state)).toEqual(['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID', 'ALL'])
    expect(it_.grid.search).toMatch(/Cercate/)
  })
})
