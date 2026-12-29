import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import {
  acceptAgreement,
  addPayment,
  bookSchema,
  customerSchema,
  deleteCustomers,
  exportBook,
  fetchAgreement,
  fetchBook,
  linkOrder,
  newCustomer,
  patchContact,
  refusalOf,
  refusalWordsOf,
  setSaleAmount,
} from './api'
import { ALFA, BOOK, COUNTS, FREE, MARCO, RITA, TORINO, withoutMoney } from './fixtures'
import {
  AMOUNT_MAX,
  BOOK_NS,
  aboveOpen,
  addressLine,
  customerHref,
  customerLetters,
  CUSTOMERS_BAR,
  customersAddressOf,
  customersQueryOf,
  customersShown,
  deleteOutcome,
  deliveryAddress,
  firstName,
  isPhoneRoom,
  isWebLink,
  kindChipCounts,
  lastPayment,
  mailLink,
  mailMany,
  mailsOf,
  minorToTyped,
  orderHref,
  paidPercent,
  parseAmount,
  PAY_CHIP_STATES,
  PAYMENTS_BAR,
  payChipCounts,
  payDayProblem,
  paymentsAddressOf,
  paymentsQueryOf,
  payStateOf,
  payStateWordKey,
  payTotalsOf,
  roomWithout,
  sentTerm,
  telLink,
  waLink,
} from './model'
import { payRowsOf } from './view/PaymentsGrid'
import { PORTAL_CUSTOMERS_FILTERS as CUSTOMERS_BAR_SPEC } from '@nexus/factory-domain/views/filters/lists/portal'
import { AcceptView } from './view/AcceptView'
import { CustomersGrid } from './view/CustomersGrid' // L1 row 8

/**
 * owr-s3-2 — Your customers + Payments (design prototype/js/crm.js; plan § 1 group 1, D10, D11 line 5; contract
 * LF2/plan/S3-book-contract.md). The book's rules, its API layer (the names of the contract; money absent without the price grain), the
 * route doors and the acceptance screen. Written, not run (Owner rule: checks at the end).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const PARTY = join(HERE, '../../../app/(portal)/p/[party]')
const kindWord = (kind: string) => ({ RIDER: 'Rider', TEAM: 'Team', SHOP: 'Shop', COMPANY: 'Company' })[kind] ?? kind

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
  it('Your customers and Payments draw the book (no stub); the customer page has its address (owr-s3-3)', () => {
    expect(readFileSync(join(PARTY, 'customers/page.tsx'), 'utf8')).toContain('<BookRoute page="customers" />')
    expect(readFileSync(join(PARTY, 'customers/payments/page.tsx'), 'utf8')).toContain('<BookRoute page="payments" />')
    expect(existsSync(join(PARTY, 'customers/[customerId]/page.tsx'))).toBe(true)
  })

  it('the route opens only a customer portal with portal.brandCustomers.view, Payments only with prices, after GET /portal/access', () => {
    const route = readFileSync(join(HERE, 'BookRoute.tsx'), 'utf8')
    expect(route).toContain("frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.brandCustomers.view')")
    expect(route).toContain("frame.access.role?.seesPrices === true")
    expect(route).toContain("if (page === 'payments') return money ? <PaymentsPage /> : <PaymentsClosed />")
  })

  it('nothing of the book goes to a shared pipe: no live channel, no search, no thread, no office path', () => {
    for (const file of ['api.ts', 'CustomersPage.tsx', 'PaymentsPage.tsx', 'use-book.ts']) {
      const text = readFileSync(join(HERE, file), 'utf8')
      // owr-s3-13: the code (every path, every call) — the imports are walked by their own rule below
      const code = text.replace(/^import [^\n]*$/gm, '')
      expect(code, file).not.toMatch(/usePortalLive|\/search|threads|\/sales\/|\/w\//)
      // owr-s3-13 (owr-s3-3 #2278 brought the order's life words to the book's orders): an import names no live channel, no search, no
      // thread, no office module; the ONE `/sales/` import allowed is the pure word list `@nexus/factory-domain/sales/order-life` (no call)
      const imports = text.match(/^import [^\n]*$/gm) ?? []
      for (const line of imports) {
        expect(line, file).toMatch(/'[^']+'$/) // one line each: no import hides its source on a next line
        expect(line, file).not.toMatch(/usePortalLive|search|thread|\/w\/|areas\//)
        if (/\/sales\//.test(line)) expect(line, file).toBe("import { LIFE_NOTE_KINDS, ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'")
      }
    }
  })
})

describe('owr-s3-2 — the API layer speaks the contract', () => {
  it('reads the agreement first, then the book (archive 0 | 1)', async () => {
    const one = recording({ accepted: false, textVersion: 'adviser-pending', acceptedAt: null, acceptedByName: null, mayAccept: true })
    expect((await fetchAgreement(one.api)).accepted).toBe(false)
    expect(one.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-book/agreement' })
    const two = recording(BOOK)
    await fetchBook(two.api, true)
    expect(two.calls[0]).toMatchObject({ method: 'GET', path: '/portal/brand-book', query: { archive: 1 } })
  })

  it('N33 F2: the read sends the page\'s bar (`f` Your customers, `f2` Payments) and Export the same term; no term, no key', async () => {
    const { api, calls } = recording(BOOK)
    await fetchBook(api, false, undefined, { f: 'kind:RIDER;owes:yes' })
    await fetchBook(api, false, undefined, { f2: 'pay:PART_PAID' })
    await fetchBook(api, false, undefined, { f: '' })
    await exportBook(api, [MARCO.id], false, 'en', { f: 'kind:RIDER' })
    await exportBook(api, [MARCO.id], true, 'it', { f2: 'pay:PAID' })
    expect(calls.map((call) => call.query)).toEqual([
      { archive: 0, f: 'kind:RIDER;owes:yes', f2: undefined },
      { archive: 0, f: undefined, f2: 'pay:PART_PAID' },
      { archive: 0, f: undefined, f2: undefined },
      { ids: MARCO.id, payments: 0, format: 'XLSX', locale: 'en', f: 'kind:RIDER', f2: undefined },
      { ids: MARCO.id, payments: 1, format: 'XLSX', locale: 'it', f: undefined, f2: 'pay:PAID' },
    ])
    // The chips' counts come with the book; an answer without them counts nothing (never a crash).
    expect(bookSchema.parse(BOOK).counts).toEqual(COUNTS)
    expect(bookSchema.parse({ ...BOOK, counts: undefined }).counts).toEqual({ kinds: { RIDER: 0, TEAM: 0, SHOP: 0, COMPANY: 0 } })
    expect(bookSchema.parse({ ...BOOK, counts: { kinds: COUNTS.kinds } }).counts.pay).toBeUndefined()
  })

  it('accepts once with the text version (idempotent)', async () => {
    const { api, calls } = recording({ accepted: true, textVersion: 'v1', acceptedAt: '2026-11-30T09:00:00Z', acceptedByName: 'Bianca Brand', mayAccept: true })
    await acceptAgreement(api, 'v1')
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/portal/brand-book/agreement', body: { textVersion: 'v1' } })
    expect(calls[0]!.key).toBeTruthy()
  })

  it('typed cells: a new customer, a contact field, an order link, a sale amount, a payment, delete, export', async () => {
    const { api, calls } = recording({ customer: MARCO, movedFrom: null, deleted: 1, archived: 1 })
    await newCustomer(api, 'Luca Lago')
    await patchContact(api, 'c-k1', 1, { phone: '+39 000 555 0199' })
    await linkOrder(api, MARCO.id, FREE[0]!)
    await setSaleAmount(api, 'o-k1', 1, 150_000)
    await addPayment(api, MARCO.id, { amount: { full: true, open: 95_000 }, paidOn: '2026-11-30', method: 'CASH', note: '' })
    await addPayment(api, MARCO.id, { amount: { minor: 20_000 }, paidOn: '2026-11-30', method: 'CASH', note: 'Deposit' })
    await deleteCustomers(api, [MARCO.id, RITA.id])
    await exportBook(api, [], true, 'it')
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /portal/brand-book/customers',
      'PATCH /portal/brand-book/contacts/c-k1',
      `POST /portal/brand-book/customers/${MARCO.id}/orders`,
      'PATCH /portal/brand-book/customer-orders/o-k1',
      `POST /portal/brand-book/customers/${MARCO.id}/payments`,
      `POST /portal/brand-book/customers/${MARCO.id}/payments`,
      'POST /portal/brand-book/customers/delete',
      'GET /portal/brand-book/export',
    ])
    expect(calls[1]!.body).toEqual({ version: 1, phone: '+39 000 555 0199' })
    expect(calls[2]!.body).toEqual({ recordType: 'SalesOrder', recordId: 'so-0107' })
    expect(calls[3]!.body).toEqual({ version: 1, saleAmount: 150_000 })
    expect(calls[4]!.body).toEqual({ full: true, amount: 95_000, paidOn: '2026-11-30', method: 'CASH', note: null })
    expect(calls[5]!.body).toEqual({ amount: 20_000, paidOn: '2026-11-30', method: 'CASH', note: 'Deposit' })
    expect(calls[7]!.query).toEqual({ ids: undefined, payments: 1, format: 'XLSX', locale: 'it' })
  })

  it('money is ABSENT for a role without prices: the schema keeps it absent, never 0', () => {
    const plain = customerSchema.parse(withoutMoney(MARCO))
    expect(plain.money).toBeUndefined()
    expect(plain.payments).toBeUndefined()
    expect(plain.orders[0]!.saleAmount).toBeUndefined()
    expect(payStateOf(plain.money)).toBe('NONE')
    expect(bookSchema.parse(BOOK).customers).toHaveLength(4)
  })

  it('reads a refusal code (refusal/<CODE>), else null', () => {
    expect(refusalOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/BOOK_NOT_ACCEPTED' }]))).toBe('BOOK_NOT_ACCEPTED')
    expect(refusalOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'version' }]))).toBeNull()
    expect(refusalOf(new Error('x'))).toBeNull()
    // the server says a refusal in the person's language: the page shows those words
    expect(refusalWordsOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/ARCHIVED', message: 'Questo cliente è in archivio.' }]))).toBe('Questo cliente è in archivio.')
    expect(refusalWordsOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'version', message: 'The current version is 4.' }]))).toBeNull()
  })
})

describe('owr-s3-2 — the book\'s rules (design crm.js)', () => {
  it('letters, main contact, delivery address, first name', () => {
    expect(customerLetters('Team Alfa Racing')).toBe('TA')
    expect(customerLetters('Torino Moto Shop')).toBe('TM')
    expect(customerLetters('  ')).toBe('?')
    expect(addressLine(deliveryAddress(MARCO))).toBe('Via Esempio 12, 20100 Milano, Italy')
    expect(deliveryAddress(ALFA)!.label).toBe('Workshop')
    expect(deliveryAddress(RITA)).toBeNull()
    expect(firstName(ALFA)).toBe('Anna')
  })

  it('the paid state: No sale yet · Not paid · Part paid · Paid in full; the bar', () => {
    expect([RITA, TORINO, MARCO, ALFA].map((customer) => payStateOf(customer.money))).toEqual(['NONE', 'NOT_PAID', 'PART', 'FULL'])
    expect(paidPercent(MARCO.money)).toBe(34)
    expect(paidPercent(RITA.money)).toBe(0)
  })

  it('the search box stays the grid\'s own (name, kind, contacts, cities); the kind chips count what the server says', () => {
    expect(customersShown(BOOK.customers, 'modena', kindWord).map((customer) => customer.name)).toEqual(['Team Alfa Racing'])
    expect(customersShown(BOOK.customers, '0103', kindWord).map((customer) => customer.name)).toEqual(['Torino Moto Shop'])
    expect(customersShown(BOOK.customers, 'shop', kindWord).map((customer) => customer.name)).toEqual(['Torino Moto Shop'])
    expect(customersShown(BOOK.customers, '', kindWord)).toHaveLength(4)
    expect(kindChipCounts(COUNTS.kinds)).toEqual({ ALL: 4, RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 })
  })

  it('Payments: the chips, the tiles and the Totals row are the server\'s counts (none without the price grain); the last payment', () => {
    expect(payChipCounts(COUNTS.pay)).toEqual({ ALL: 4, NOT_PAID: 1, PART: 1, FULL: 1 })
    expect(payTotalsOf(COUNTS.pay)).toEqual({ sold: 695_000, received: 470_000, owed: 225_000, over: 0, owing: 2 })
    expect(payChipCounts(undefined)).toEqual({ ALL: 0, NOT_PAID: 0, PART: 0, FULL: 0 })
    expect(payTotalsOf(undefined)).toEqual({ sold: 0, received: 0, owed: 0, over: 0, owing: 0 })
    expect(lastPayment(ALFA.payments)!.paidOn).toBe('2026-11-25')
    expect(lastPayment([])).toBeNull()
  })

  it('the grid rows: a customer, its orders, "Link an order…" (only with free orders and the right); shut hides the children', () => {
    const rows = payRowsOf([MARCO, RITA], new Set(), FREE, true)
    expect(rows.map((row) => row.kind)).toEqual(['P', 'C', 'N', 'P', 'N'])
    expect(payRowsOf([MARCO], new Set([MARCO.id]), FREE, true).map((row) => row.kind)).toEqual(['P'])
    expect(payRowsOf([MARCO], new Set(), [], true).map((row) => row.kind)).toEqual(['P', 'C'])
    expect(payRowsOf([MARCO], new Set(), FREE, false).map((row) => row.kind)).toEqual(['P', 'C'])
    expect(payRowsOf([], new Set(), FREE, true).map((row) => row.kind)).toEqual(['E'])
  })

  it('delete: no order and no payment = deleted; else the archive (R30 a)', () => {
    expect(deleteOutcome([MARCO, RITA, TORINO])).toEqual({ deleted: 1, archived: 2 })
  })

  it('talk links open the brand\'s own apps with the text ready; nothing is sent', () => {
    expect(waLink('+39 000 555 0101', 'Hello Marco,')).toBe('https://wa.me/390005550101?text=Hello%20Marco%2C')
    expect(waLink(null, '')).toBe('https://wa.me/')
    expect(mailLink('marco@example.com', 'Payment', 'Hi')).toBe('mailto:marco%40example.com?subject=Payment&body=Hi')
    expect(mailMany(['a@example.com', 'b@example.com'], '', '')).toBe('mailto:?bcc=a%40example.com,b%40example.com&subject=')
    expect(telLink('+39 000 555 0101')).toBe('tel:+390005550101')
    expect(mailsOf([MARCO, RITA, ALFA])).toEqual(['marco@example.com', 'anna@example.com'])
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
    expect(roomWithout(MARCO.money, 50_000)).toBe(145_000)
  })

  it('addresses: the customer page and an order in the portal; the phone room under 640 px', () => {
    expect(customerHref('/p/SR', MARCO.id)).toBe(`/p/SR/customers/${MARCO.id}`)
    expect(customerHref('/p/SR', MARCO.id, 'money')).toBe(`/p/SR/customers/${MARCO.id}?tab=money`)
    expect(orderHref('/p/SR', FREE[0]!)).toBe('/p/SR/orders/so-0107')
    expect(orderHref('/p/SR', FREE[1]!)).toBe('/p/SR/orders/requests/rq-0001')
    expect([isPhoneRoom(0), isPhoneRoom(390), isPhoneRoom(640), isPhoneRoom(1088)]).toEqual([false, true, false, false])
  })
})

describe('owr-s3-2 — words (en + it, voi) and the acceptance screen', () => {
  const draw = (locale: 'en' | 'it', mayAccept: boolean) =>
    renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale, messages: messagesFor(locale, [BOOK_NS]) },
        createElement(AcceptView, { agreement: { accepted: false, textVersion: 'adviser-pending', textKey: 'brandBook.agreement.placeholder', final: !mayAccept, acceptedAt: null, acceptedByName: null, mayAccept }, company: 'Seed Racing', admins: ['Bianca Brand'], busy: false, refused: null, onAccept: () => undefined }),
      ),
    )

  it('the area stays closed until the brand accepts: the agreement\'s text is a placeholder (the adviser writes it), the admin accepts', () => {
    const html = draw('en', true)
    expect(html).toContain('Before you open Your customers')
    expect(html).toContain('The text comes from the factory')
    expect(html).toContain('Accept for Seed Racing')
    expect(html).not.toContain('Version') // no version of a text that is not there yet
    const other = draw('en', false)
    expect(other).toContain('Version adviser-pending')
    expect(other).not.toContain('Accept for')
    expect(other).toContain('Ask Bianca Brand')
    expect(draw('it', true)).toContain('Accettate per Seed Racing')
  })

  it('the design\'s words are in both catalogues, the same keys, Italian in voi', () => {
    const en = JSON.parse(readFileSync(join(HERE, '../../../../messages/en/portal-book.json'), 'utf8'))
    const it_ = JSON.parse(readFileSync(join(HERE, '../../../../messages/it/portal-book.json'), 'utf8'))
    const keys = (value: unknown, at = ''): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => keys(inner, at ? `${at}.${key}` : key)) : [at])
    expect(keys(it_).sort()).toEqual(keys(en).sort())
    expect(en.grid.newRow).toBe('New customer: the name')
    expect(en.own.lead).toBe('This is your own book.')
    expect(en.pay.lock).toBe('Your own money. The factory does not see it. It is not the factory price.')
    expect(en.win.full).toBe('Full payment · {amount}')
    expect(en.win.warn).toBe('This is {more} more than the {open} that is open. Save it only if your customer really paid it.')
    expect(it_.grid.search).toMatch(/^Nome/)
  })
})

// ---- owr-s3-13 (owr-b-18 18.1, #2392; prototype `.modal.paymodal` css/v2.css:852: payModal, payOffModal, askModal) ----
describe('owr-s3-13: the book\'s three windows take the frame\'s 520, the book keeps no width rule of its own', () => {
  it('Payment, Pay off and Delete name `width={520}` beside their own class; book.css has no window width', () => {
    for (const file of ['view/PaymentWindow.tsx', 'view/PayOffWindow.tsx', 'view/DeleteWindow.tsx']) {
      const text = readFileSync(join(HERE, file), 'utf8')
      expect(text, file).toMatch(/\n {6}size="md"\n {6}className="fw-book-win"\n {6}width=\{520\} \/\/ owr-s3-13/)
    }
    const css = readFileSync(join(HERE, 'book.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/\.nds-modal\.fw-book-win \{/)
    expect(css).not.toMatch(/\.fw-book-win \{[^}]*width/)
  })
})

describe('N33 F2 — one filter per page: the chips ARE the bar\'s kind / paid state, both in the address', () => {
  it('Your customers: a kind chip IS one kind in the bar, and the other way round', () => {
    expect(customersAddressOf(new URLSearchParams('kind=RIDER&f=owes%3Ayes'))).toEqual({ kind: 'RIDER', f: 'owes:yes' })
    expect(customersAddressOf(new URLSearchParams('kind=NOPE'))).toEqual({ kind: 'ALL', f: '' })
    expect(customersAddressOf(null)).toEqual({ kind: 'ALL', f: '' })
    // The bar shows the chip's kind; the server gets it in the term.
    expect(CUSTOMERS_BAR.term({ kind: 'RIDER', f: 'owes:yes' })).toContain('kind:RIDER')
    expect(CUSTOMERS_BAR.term({ kind: 'ALL', f: '' })).toBe('')
    // One kind picked in the bar presses its chip; two press All (both stay in the bar); none: All.
    expect(CUSTOMERS_BAR.change({ kind: 'ALL', f: '' }, 'kind:TEAM')).toEqual({ kind: 'TEAM', f: '' })
    expect(CUSTOMERS_BAR.change({ kind: 'ALL', f: '' }, 'kind:TEAM,SHOP')).toEqual({ kind: 'ALL', f: 'kind:TEAM,SHOP' })
    expect(CUSTOMERS_BAR.change({ kind: 'TEAM', f: '' }, '')).toEqual({ kind: 'ALL', f: '' })
    // A chip pressed: its kind, the rest of the bar kept.
    expect(CUSTOMERS_BAR.view({ kind: 'RIDER', f: 'openOrder:yes' }, 'SHOP')).toEqual({ kind: 'SHOP', f: 'openOrder:yes' })
    expect(CUSTOMERS_BAR.view({ kind: 'ALL', f: 'kind:TEAM,SHOP;owes:yes' }, 'ALL')).toEqual({ kind: 'ALL', f: 'owes:yes' })
    expect(customersQueryOf({ kind: 'RIDER', f: 'owes:yes' })).toBe('?kind=RIDER&f=owes%3Ayes')
    expect(customersQueryOf({ kind: 'ALL', f: '' })).toBe('')
  })

  it('Payments: a paid chip IS one paid state of the book (the domain\'s codes), in the page\'s words', () => {
    expect(PAY_CHIP_STATES).toEqual({ NOT_PAID: 'NOT_PAID', PART: 'PART_PAID', FULL: 'PAID' })
    expect(paymentsAddressOf(new URLSearchParams('pay=PART'))).toEqual({ pay: 'PART', f: '' })
    expect(PAYMENTS_BAR.term({ pay: 'PART', f: '' })).toBe('pay:PART_PAID')
    expect(PAYMENTS_BAR.change({ pay: 'ALL', f: '' }, 'pay:PAID')).toEqual({ pay: 'FULL', f: '' })
    expect(PAYMENTS_BAR.view({ pay: 'FULL', f: 'paidOn:this-month' }, 'NOT_PAID')).toEqual({ pay: 'NOT_PAID', f: 'paidOn:this-month' })
    expect(paymentsQueryOf({ pay: 'NOT_PAID', f: '' })).toBe('?pay=NOT_PAID')
    expect(['NOT_PAID', 'PART_PAID', 'PAID'].map(payStateWordKey)).toEqual(['state.NOT_PAID', 'state.PART', 'state.FULL'])
  })

  it('a link\'s term this person cannot use is not sent (the page says so in place of the rows): a money field without the grain, an unknown field', () => {
    const grain = (permission: string) => permission === 'money.price'
    const none = () => false
    expect(sentTerm(CUSTOMERS_BAR_SPEC, 'kind:RIDER;owes:yes', grain)).toBe('kind:RIDER;owes:yes')
    expect(sentTerm(CUSTOMERS_BAR_SPEC, 'kind:RIDER;owes:yes', none)).toBe('')
    expect(sentTerm(CUSTOMERS_BAR_SPEC, 'kind:RIDER;openOrder:yes', none)).toBe('kind:RIDER;openOrder:yes')
    expect(sentTerm(CUSTOMERS_BAR_SPEC, 'customer:X', grain)).toBe('')
    // No bar host (a test, a design case): the server is the judge.
    expect(sentTerm(CUSTOMERS_BAR_SPEC, 'owes:yes', null)).toBe('owes:yes')
  })

  it('the pages read and export with their own term, and draw ONE bar whose chips are its values', () => {
    const customers = readFileSync(join(HERE, 'CustomersPage.tsx'), 'utf8')
    expect(customers).toContain('useBook(api, archive, { f: sent })')
    expect(customers).toContain("exportBook(api, selected, false, locale === 'it' ? 'it' : 'en', { f: sent })")
    expect(customers).toContain('filter={address.kind}')
    expect(customers).toContain('<ListFilterBar filter={bar} />')
    expect(customers).not.toMatch(/useState<KindFilter>/)
    const payments = readFileSync(join(HERE, 'PaymentsPage.tsx'), 'utf8')
    expect(payments).toContain('useBook(api, false, { f2: sent })')
    expect(payments).toContain("exportBook(api, selected, true, locale === 'it' ? 'it' : 'en', { f2: sent })")
    expect(payments).toContain('filter={address.pay}')
    expect(payments).toContain('<ListFilterBar filter={bar} />')
    expect(payments).not.toMatch(/useState<PayFilter>/)
  })
})

// L1 (the look of the next round 2026-12-18, row 8): the Italian hint "Cercate un nome, un telefono, una città…" (about 244 px of words)
// read "Cercate un nome, un telefono" at 1280 and 1440 (brand and designer): the field was a fixed 230 px. Now the DS search slot holds it
// (its field fills the slot) and the slot asks the DS's 340 px whenever the bar has room, as every list frame's search (gh-b-22).
describe('L1 row 8 — Your customers: the search is the DS search slot, with the room its Italian hint needs', () => {
  const SLOT = /<span class="nds-grid-search"><span class="nds-field[^"]*"><span class="lead"><svg[^]*?<\/svg><\/span><input [^>]*placeholder="([^"]+)"/
  const draw = (locale: 'en' | 'it') => {
    const t = createTranslator(locale, messagesFor(locale, [BOOK_NS])[BOOK_NS] ?? {})
    const customers = BOOK.customers
    return renderToStaticMarkup(
      createElement(I18nProvider, { locale, messages: messagesFor(locale, [BOOK_NS]) },
        createElement(CustomersGrid, {
          t, customers, shown: customers, counts: kindChipCounts(COUNTS.kinds), filter: 'ALL', onFilter: () => undefined, query: '', onQuery: () => undefined,
          archive: false, archivedCount: 0, onArchive: () => undefined, ordersLinked: 0, saveWords: null, bulk: null, selectedCount: 0, onSelected: () => undefined,
          context: { prefix: '/p/SEED-C1', mayManage: true, pictures: null, onNew: async () => true, onSet: async () => true, onKind: () => undefined, onBack: () => undefined },
        }),
      ),
    )
  }

  it('the toolbar’s search is the DS GridSearchSlot in Italian and English, its whole hint the placeholder; no fixed width of its own', () => {
    expect(draw('it').match(SLOT)?.[1]).toBe('Nome, telefono, città…')
    expect(draw('en').match(SLOT)?.[1]).toBe('Name, phone, city…')
    for (const locale of ['it', 'en'] as const) expect(draw(locale)).not.toContain('fw-bk-search')
    expect(readFileSync(join(HERE, 'view/CustomersGrid.tsx'), 'utf8')).not.toContain('fw-bk-search')
  })

  it('book.css: the slot asks the DS’s 340 px (no grow-share with the bar’s spacer), a hint too long ends in "…"; no 230 px box left', () => {
    const css = readFileSync(join(HERE, 'book.css'), 'utf8')
    expect(css).toMatch(/\.fw-book-card \.nds-grid-search \{\s*flex: 0 1 340px;\s*\}/)
    expect(css).toMatch(/\.fw-book-card \.nds-grid-search \.nds-field > input \{\s*text-overflow: ellipsis;\s*\}/)
    expect(css).not.toContain('.fw-bk-search')
    expect(css).not.toMatch(/width: 230px/)
    // 340 is the DS's own most (220 its least); under 400 px of card the DS's three-class rule gives the search its whole line (it wins)
    const grid = readFileSync(join(HERE, '../../../../../../packages/ui/src/grid/theme/grid.css'), 'utf8')
    expect(grid).toContain('.nds-grid-search { flex: 1; min-width: 220px; max-width: 340px; }')
    expect(grid).toContain('.nds-grid-search .nds-field { width: 100%;')
    expect(grid).toMatch(/@container \(max-width: 400px\) \{\s*\.nds-grid-card > \.nds-toolbar > \.nds-grid-search \{ flex: 1 0 100%; max-width: none; \}/)
    // the card the rule names is the grid card itself (GridCard's className)
    expect(readFileSync(join(HERE, 'view/CustomersGrid.tsx'), 'utf8')).toContain('className="fw-book-card"')
  })
})
