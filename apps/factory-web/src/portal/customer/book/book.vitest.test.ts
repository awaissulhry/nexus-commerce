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
import { ALFA, BOOK, FREE, MARCO, RITA, TORINO, withoutMoney } from './fixtures'
import {
  AMOUNT_MAX,
  BOOK_NS,
  aboveOpen,
  addressLine,
  customerHref,
  customerLetters,
  customersShown,
  deleteOutcome,
  deliveryAddress,
  firstName,
  isPhoneRoom,
  isWebLink,
  kindCounts,
  lastPayment,
  mailLink,
  mailMany,
  mailsOf,
  minorToTyped,
  orderHref,
  paidPercent,
  parseAmount,
  payCounts,
  payDayProblem,
  payStateOf,
  payTotals,
  paymentsShown,
  roomWithout,
  telLink,
  waLink,
} from './model'
import { payRowsOf } from './view/PaymentsGrid'
import { AcceptView } from './view/AcceptView'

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

  it('filters: kind chips with counts and the search (name, kind, contacts, cities)', () => {
    expect(kindCounts(BOOK.customers)).toEqual({ ALL: 4, RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 })
    expect(customersShown(BOOK.customers, 'RIDER', '', kindWord).map((customer) => customer.name)).toEqual(['Marco Milano', 'Rita Roma'])
    expect(customersShown(BOOK.customers, 'ALL', 'modena', kindWord).map((customer) => customer.name)).toEqual(['Team Alfa Racing'])
    expect(customersShown(BOOK.customers, 'ALL', '0103', kindWord).map((customer) => customer.name)).toEqual(['Torino Moto Shop'])
    expect(customersShown(BOOK.customers, 'ALL', 'shop', kindWord).map((customer) => customer.name)).toEqual(['Torino Moto Shop'])
  })

  it('Payments: chips with counts, the totals (one customer\'s overpayment never hides another\'s debt), the last payment', () => {
    expect(payCounts(BOOK.customers)).toEqual({ ALL: 4, NOT_PAID: 1, PART: 1, FULL: 1 })
    expect(paymentsShown(BOOK.customers, 'PART').map((customer) => customer.name)).toEqual(['Marco Milano'])
    const over = { ...ALFA, money: { sold: 420_000, received: 450_000, open: -30_000, over: 30_000 } }
    expect(payTotals([MARCO, over, TORINO])).toEqual({ sold: 695_000, received: 500_000, owed: 225_000, over: 30_000, owing: 2 })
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
    expect(html).toContain('Version adviser-pending')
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
    expect(it_.grid.search).toMatch(/Cercate/)
  })
})

// ---- owr-s3-13 (owr-b-18 18.1, #2392; prototype `.modal.paymodal` css/v2.css:852: payModal, payOffModal, askModal) ----
describe('owr-s3-13: the book\'s three windows take the frame\'s 520, the book keeps no width rule of its own', () => {
  it('Payment, Pay off and Delete name `width={520}` beside their own class; book.css has no window width', () => {
    for (const file of ['view/PaymentWindow.tsx', 'view/PayOffWindow.tsx', 'view/DeleteWindow.tsx']) {
      const text = readFileSync(join(HERE, file), 'utf8')
      expect(text, file).toMatch(/\n {6}size="md"\n {6}className="fw-bk-win"\n {6}width=\{520\} \/\/ owr-s3-13/)
    }
    const css = readFileSync(join(HERE, 'book.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/\.nds-modal\.fw-bk-win \{/)
    expect(css).not.toMatch(/\.fw-bk-win \{[^}]*width/)
  })
})
