import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { todayIn } from '../../../lib/order-draft/model'
import { ALFA, MARCO, RITA, TORINO } from '../book/fixtures'
import type { BookCustomer } from '../book/api'
import { bookChoicesOf, bookOrdersOf, deliverLineOf, fetchForOrder, forOrderReadOf, linkMany } from './book-doors'
import { designScreen as recordScreen } from './record/fixtures'
import { BookBulkSelect } from './view/BookBulk'

/**
 * owr-s2-7 (R3 § 1 A + C; prototype crm.js orderCustFact, rec.js:110-115 + :681, portal.js:98 + :128-133, sheet.js bulkcust) — the money
 * and book doors of the brand's own order, and their walls: the book is read only by the brand's own people (never in the office's
 * preview), a shut book draws nothing (no dead button), the price doors only for a price holder. Written, not run (Owner rule).
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const draw = (id: string, locale: 'en' | 'it' = 'en') => {
  const found = recordScreen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return textOf(render(createElement(recordScreen.view, { model: found.model }), locale))
}
const YEAR = todayIn().slice(0, 4)

/** A client that records each call and answers what the test gives it (a refusal for the ids in `refuse`). */
function recording(answer: unknown, refuse: readonly string[] = []) {
  const calls: { method: string; path: string; body?: unknown; query?: unknown }[] = []
  const reply = async (method: string, path: string, options?: { body?: unknown; query?: unknown; schema?: { parse(value: unknown): unknown } }) => {
    calls.push({ method, path, body: options?.body, query: options?.query })
    const body = options?.body as { recordId?: string } | undefined
    if (body?.recordId && refuse.includes(body.recordId)) throw new Error('refused')
    return (options?.schema ? options.schema.parse(answer) : answer) as never
  }
  const api: ApiClient = {
    request: (method, path, options) => reply(method, path, options),
    get: (path, options) => reply('GET', path, options),
    post: (path, options) => reply('POST', path, options),
    bytes: async () => new Uint8Array([1]),
  }
  return { api, calls }
}

const WITH_DELIVERY: BookCustomer = {
  ...MARCO,
  orders: [{ ...MARCO.orders[0]!, deliverTo: { name: 'Marco Milano', lines: 'Via Esempio 12', postcode: '20100', city: 'Milano', country: 'Italy', phone: null } }],
}

describe('owr-s2-7 step 1 — For your customer: the pure parts', () => {
  it('the "Deliver directly" line is the copy on THIS order link, in one line; none without it', () => {
    expect(deliverLineOf(WITH_DELIVERY, 'o-k1')).toEqual({ name: 'Marco Milano', line: 'Via Esempio 12, 20100 Milano, Italy' })
    expect(deliverLineOf(MARCO, 'o-k1')).toBeNull() // linked, Deliver directly off
    expect(deliverLineOf(WITH_DELIVERY, 'another-link')).toBeNull()
    expect(deliverLineOf(null, null)).toBeNull()
  })

  it('the select offers the book’s customers in use, by name (never an archived or an erased one)', () => {
    const archived: BookCustomer = { ...RITA, archivedAt: '2026-11-01T00:00:00.000Z' }
    const erased: BookCustomer = { ...TORINO, erased: true }
    expect(bookChoicesOf([MARCO, archived, ALFA, erased])).toEqual([
      { id: MARCO.id, name: 'Marco Milano' },
      { id: ALFA.id, name: 'Team Alfa Racing' },
    ])
  })

  it('the sheet’s bulk links a confirmed or a sent order, never a draft, and only the selected ones (prototype core.js:647)', () => {
    const rows = [
      { id: 'so-1', kind: 'ORDER' },
      { id: 'rq-1', kind: 'REQUEST' },
      { id: 'dr-1', kind: 'DRAFT' },
      { id: 'so-2', kind: 'ORDER' },
    ]
    expect(bookOrdersOf(rows, ['so-1', 'rq-1', 'dr-1'])).toEqual([
      { recordType: 'SalesOrder', recordId: 'so-1' },
      { recordType: 'PortalOrderRequest', recordId: 'rq-1' },
    ])
    expect(bookOrdersOf(rows, ['dr-1'])).toEqual([])
  })

  it('the ONE read names the order by its own kind; a link is S3’s POST, one per order; a refused one stays and is not counted', async () => {
    const forOrder = recording({ customer: null, linkId: null, may: { manage: true, money: false } })
    await fetchForOrder(forOrder.api, { recordType: 'SalesOrder', recordId: 'so-1' })
    await fetchForOrder(forOrder.api, { recordType: 'PortalOrderRequest', recordId: 'rq-1' })
    expect(forOrder.calls).toEqual([
      { method: 'GET', path: '/portal/brand-book/for-order', body: undefined, query: { salesOrderId: 'so-1' } },
      { method: 'GET', path: '/portal/brand-book/for-order', body: undefined, query: { requestId: 'rq-1' } },
    ])
    const links = recording({ customer: MARCO, movedFrom: null }, ['rq-1'])
    const linked = await linkMany(links.api, MARCO.id, [
      { recordType: 'SalesOrder', recordId: 'so-1' },
      { recordType: 'PortalOrderRequest', recordId: 'rq-1' },
    ])
    expect(linked).toBe(1)
    expect(links.calls.map((call) => [call.method, call.path, call.body])).toEqual([
      ['POST', `/portal/brand-book/customers/${MARCO.id}/orders`, { recordType: 'SalesOrder', recordId: 'so-1' }],
      ['POST', `/portal/brand-book/customers/${MARCO.id}/orders`, { recordType: 'PortalOrderRequest', recordId: 'rq-1' }],
    ])
  })
})

describe('owr-s2-7 step 1 — For your customer on the order page (prototype crm.js orderCustFact, rec.js:110-113)', () => {
  it('linked: the fact names the customer and "The factory delivers directly: …"; Linked records For your customer · Deliver directly to', () => {
    const text = draw('s27-book-linked')
    expect(text).toContain('For your customer')
    expect(text).toContain('Marco Milano')
    expect(text).toContain('The factory delivers directly: Via Esempio 12, 20100 Milano, Italy')
    expect(text).toContain('Deliver directly to')
    const it = draw('s27-book-linked', 'it')
    for (const words of ['Per il vostro cliente', 'La fabbrica consegna direttamente: Via Esempio 12', 'Consegna diretta a']) expect(it, words).toContain(words)
  })

  it('not linked: who keeps the book picks from "Not linked yet…"; anyone else reads the words alone', () => {
    const pick = draw('s27-book-pick')
    expect(pick).toContain('Not linked yet…')
    expect(pick).toContain('Team Alfa Racing')
    const words = draw('s27-book-read')
    expect(words).toContain('Not linked yet')
    expect(words).not.toContain('Team Alfa Racing')
  })

  it('a shut book (the agreement, the office’s preview, no right) draws nothing of it: no fact, no row, no dead button', () => {
    const text = draw('s27-book-shut')
    expect(text).not.toContain('For your customer')
    expect(text).not.toContain('Deliver directly to')
    expect(text).not.toContain('Not linked yet')
  })

  it('WALL: the book is read only by the brand’s own people, never in the office’s preview (both pages and the sheet)', () => {
    expect(read('./OrderPage.tsx')).toContain("useOrderBook({ api, order: record ? { recordType: 'SalesOrder', recordId: id } : null, enabled: !preview && can('portal.brandCustomers.view') })")
    expect(read('../neworder/NewOrderPage.tsx')).toContain("enabled: allowed && !preview && can('portal.brandCustomers.view'),")
    expect(read('./OrdersPage.tsx')).toContain("useBookChoices({ api, enabled: !frame.me.preview && frame.me.permissions.includes('portal.brandCustomers.view') })")
    // Only the brand's own book routes: no office route, nothing the factory reads.
    const doors = read('./book-doors.ts')
    expect(doors).toContain("'/portal/brand-book/for-order'")
    expect(doors).not.toMatch(/['`]\/(sales|shipping|parties|audit)\//)
  })
})

describe('owr-s2-7 step 1 — the New order window and the sheet’s bulk band', () => {
  it('?forCustomer=<id> pre-fills the field (shared-asks 03:13); it links once the draft exists; a link the draft has wins', () => {
    expect(read('../neworder/NewOrderPage.tsx')).toContain("preset: search?.get('forCustomer') ?? null")
    const doors = read('./book-doors.ts')
    // the preset is dropped when the book does not offer it or the person may not keep the book
    expect(doors).toContain("if (book.state !== 'ready' || !book.manage || !book.choices.some((choice) => choice.id === pending)) {")
    // never by opening the window: only after the draft's own customer was read
    expect(doors).toContain('if (!requestId || readFor !== requestId || busy) return')
    expect(doors).toContain("if (value !== '') {")
  })

  it('the window keeps Ship to when the book is off (no right, the preview, a shut book): forCustomer only while the book is ready', () => {
    expect(read('../neworder/NewOrderPage.tsx')).toContain("forCustomer: draftBook.model.state === 'ready' ?")
    expect(read('../../../lib/order-draft/view/DraftWindow.tsx')).toMatch(/\{model\.forCustomer \? \([\s\S]*?<Field label=\{t\('row\.shipTo'\)\}/)
  })

  it('the bulk band "For your customer…": held with no sent or confirmed order picked; says how many went', () => {
    const none = textOf(render(createElement(BookBulkSelect, { choices: [{ id: 'c1', name: 'Marco Milano' }], count: 0, busy: false, said: null, onPick: () => undefined })))
    expect(none).toContain('For your customer…')
    const html = render(createElement(BookBulkSelect, { choices: [{ id: 'c1', name: 'Marco Milano' }], count: 0, busy: false, said: null, onPick: () => undefined }))
    expect(html).toContain('disabled')
    expect(html).toContain('Pick a sent or confirmed order: a draft is linked once it is sent.')
    expect(textOf(render(createElement(BookBulkSelect, { choices: [], count: 2, busy: false, said: { linked: 2 }, onPick: () => undefined })))).toContain('2 orders linked to your customer.')
    expect(textOf(render(createElement(BookBulkSelect, { choices: [], count: 1, busy: false, said: { linked: 0 }, onPick: () => undefined })))).toContain('No selected order could be linked.')
  })
})

describe('owr-s2-7 step 2 — the price doors of the portal order (price holders only)', () => {
  it('Linked records "Agreed prices <year>" and the What you pay chip "Not equal to your price"', () => {
    const text = draw('s27-book-linked')
    expect(text).toContain(`Agreed prices ${YEAR}`)
    expect(text).toContain('Not equal to your price')
    expect(draw('s27-book-linked', 'it')).toContain(`Prezzi concordati ${YEAR}`)
    const equal = draw('s27-equal')
    expect(equal).toContain('Equal to your price')
    expect(equal).not.toContain('Not equal to your price')
  })

  it('MONEY WALL: a colleague without prices reads no chip, no Agreed prices row, no Open Prices', () => {
    const text = draw('overview-no-prices')
    expect(text).not.toMatch(/Not equal to your price|Equal to your price|Agreed prices|Open Prices/)
    // the page gives the doors only with the price grain AND the orders' right; My access decides the sent line's door
    const page = read('./OrderPage.tsx')
    expect(page).toContain("const moneyPages = record?.seesPrices === true && can('portal.salesOrders.view')")
    expect(page).toContain('agreedHref: moneyPages ?')
    expect(page).toContain('pricesHref: moneyPages ?')
    expect(read('./OrdersPage.tsx')).toContain('const sentPrices = frame.access?.role?.seesPrices === true && seesRequests ?')
    expect(read('./view/OverviewTab.tsx')).toContain('agreed={record.seesPrices && model.agreedHref ?')
  })

  it('ONE price source: the chip reads the order’s own price check (the page’s read), never a price of its own', () => {
    const tab = read('./view/OverviewTab.tsx')
    expect(tab).toContain("const check = model.priceCheck?.state === 'ready' ? model.priceCheck.check : null")
    expect(tab).not.toMatch(/agreedOrListPrice|unitPrice\s*[*+-]/)
  })
})

describe('owr-s2-7 — every word key of the doors in en AND it, no "⋯" (U+22EF)', () => {
  const NEED: Record<string, readonly string[]> = {
    'portal-orders': ['look.facts.forCustomer', 'look.facts.forCustomerAria', 'look.facts.notLinked', 'look.facts.notLinkedPick', 'look.facts.deliverDirectly', 'look.linked.forCustomer', 'look.linked.deliverTo', 'look.linked.agreed', 'look.pay.notEqual', 'look.pay.equal', 'book.linked', 'book.linkFailed', 'priceCheck.openPrices'],
    'portal-ordering': ['ordersSheet.openPrices', 'ordersSheet.sentPrices', 'ordersSheet.sentPricesMany', 'ordersSheet.bulkCustomer', 'ordersSheet.bulkCustomerAria', 'ordersSheet.bulkCustomerNone', 'ordersSheet.bulkLinked_one', 'ordersSheet.bulkLinked_other', 'ordersSheet.bulkNoneLinked'],
    'order-draft': ['window.forCustomer', 'window.forCustomerAria', 'window.forCustomerRead', 'book.linked', 'book.linkFailed'],
    'order-lines': ['price.agreedTip'],
  }
  const valueOf = (locale: string, ns: string, key: string): unknown =>
    key.split('.').reduce<unknown>((at, part) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[part] : undefined), JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/${ns}.json`, import.meta.url), 'utf8')))
  it('each key is words in both languages', () => {
    for (const locale of ['en', 'it']) {
      for (const [ns, keys] of Object.entries(NEED)) {
        for (const key of keys) {
          const value = valueOf(locale, ns, key)
          expect(typeof value, `${locale} ${ns} ${key}`).toBe('string')
          expect(value as string).not.toContain('⋯')
        }
      }
    }
    expect(valueOf('en', 'portal-orders', 'look.facts.deliverDirectly')).toBe('The factory delivers directly: {line}')
    expect(valueOf('en', 'order-lines', 'price.agreedTip')).toBe('The price agreed for {year}. It goes on the prices grid by itself.')
    // the portal speaks "voi" in Italian
    expect(valueOf('it', 'portal-ordering', 'ordersSheet.bulkCustomer')).toBe('Per il vostro cliente…')
  })
})

describe('owr-s2-7 step 2 — "Prices ›" in the orders sheet\'s toolbar (prototype sheet.js:165), both doors, price holders only', () => {
  it('the portal: before the autosave words, only with My access\'s price grain (the same door as the sent line)', () => {
    const page = read('./OrdersPage.tsx')
    expect(page).toMatch(/toolbarAside=\{\s*sentPrices \? \(\s*<Button asChild size="sm" variant="ghost">\s*<a href=\{sentPrices\}>/)
    expect(page).toContain("{ts('ordersSheet.prices')} <ChevronRight size={14} aria-hidden />")
  })
  it('the office: Prices › first, then the Withdrawn chip; pricelists.view WITH the grain → Finance › Prices by customer', () => {
    const page = read('../../../areas/sales/orders/list/office-sheet/OfficeSheetPage.tsx')
    expect(page).toContain("session.permissions.includes('money.price') && session.permissions.includes('pricelists.view') ? `${model.prefix}/finance/prices-by-customer` : null")
    expect(page.indexOf("{t('office.prices')}")).toBeGreaterThan(page.indexOf('toolbarAside={'))
    expect(page.indexOf("{t('office.prices')}")).toBeLessThan(page.indexOf("{t('office.withdrawn')}"))
    for (const locale of ['en', 'it']) {
      const office = JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/orders-sheet.json`, import.meta.url), 'utf8')) as { office: Record<string, string> }
      const portal = JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/portal-ordering.json`, import.meta.url), 'utf8')) as { ordersSheet: Record<string, string> }
      expect(office.office.prices).toBe(locale === 'en' ? 'Prices' : 'Prezzi')
      expect(portal.ordersSheet.prices).toBe(locale === 'en' ? 'Prices' : 'Prezzi')
    }
  })
})

// owr-b-84 (the lead, 12-05): the order page's read answers the state — a brand that has not accepted the agreement gets `open: false`
// (no 409 on every load); the page keeps the book shut: no door, nothing kept.
describe('the order page reads the book state, not a refusal', () => {
  it('open: false is closed and keeps nothing; open (or an older answer without it) is ready', () => {
    const may = { manage: true, money: false }
    expect(forOrderReadOf({ open: false, customer: null, linkId: null, may })).toEqual({ state: 'closed', value: null })
    expect(forOrderReadOf({ open: true, customer: null, linkId: null, may })).toEqual({ state: 'ready', value: { open: true, customer: null, linkId: null, may } })
    expect(forOrderReadOf({ customer: null, linkId: null, may }).state).toBe('ready')
  })
})
