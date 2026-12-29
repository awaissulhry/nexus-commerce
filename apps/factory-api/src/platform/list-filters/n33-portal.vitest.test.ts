import { describe, expect, it } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_AGREED_FILTERS, PORTAL_DOCUMENTS_FILTERS, PORTAL_ORDERS_FILTERS, PORTAL_PRICES_FILTERS, PORTAL_PRODUCTION_FILTERS, PORTAL_RETURNS_FILTERS, PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS, PORTAL_TO_PAY_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { portalAgreedSheet } from '@nexus/factory-domain/pricing/agreed'
import { mayFilter } from '@nexus/factory-domain/views/filters/spec'
import { holds } from '@nexus/factory-domain/core/permissions'
import { LIST_KEY } from '@nexus/factory-domain/views/state'
import { oneDay } from '../../core/today'
import { problemValueOf, productionAsks, productionKeeps, type ProductionBarRow } from '../../modules/production/brand-portal/bar'
import { barKeeps, complaintBarCase, portalReturnsAsks, returnBarCase, returnChoiceFacts } from '../../modules/sales/portal-returns/bar'
import { keptByBar, orderKeeps, portalOrdersAsks, sheetBarRow, type OrderBarRow } from '../../modules/sales/portal-orders/bar'
import { listContract as ordersListContract, sheetDownloadContract } from '../../modules/sales/portal-orders/contract'
import { listContract as requestsListContract } from '../../modules/sales/portal-requests/contract'
import { inquiryBarRow } from '../../modules/sales/portal-requests/views'
import { documentChoicesOf, documentsAsks, entryKeeps, orderLabelOf } from '../../modules/sales/portal-documents/bar'
import type { LibraryEntry, OrderRef } from '../../modules/sales/portal-documents/library'
import { listContract as documentsListContract } from '../../modules/sales/portal-documents/contract'
import { invoiceKindOf, toPayAsks, toPayKeeps, type ToPayBarRow } from '../../modules/payments/online/bar'
import { portalOpenItemsContract } from '../../modules/payments/online/contract'
import { sampleRoundsAsks, sampleStylesAsks } from '../../modules/sales/portal-samples/bar'
import { portalPriceChoiceFacts, portalPricesAsks, portalPricesScope, priceOrderChoice, readPriceOrders } from '../../modules/pricing/prices'
import { agreedChoicesOf, portalAgreedAsks } from '../../modules/pricing/portal-agreed'
import { portalAgreedQuery, portalPricesQuery } from '@nexus/factory-domain/pricing/contracts'
import { portalChoicesContract } from './contract'
import { listedChoices, NO_MATERIAL, noneFirst, portalFilterSourceOf, portalFilterSources } from './portal'
import { askOnlyClient, everyAsk } from './testing/ask-only'
import { PORTAL_CUSTOMERS_FILTERS, PORTAL_PAYMENTS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal' // N33 F2
import { bookChoicesOf, bookOrderLabel, bookShown, cityIndex, customersAsks, customersKeeps, paymentsAsks, paymentsKeeps, type BookBarRow } from '../../modules/brand-book/bar'
import { bookContract, exportContract } from '../../modules/brand-book/contract'

/**
 * N33 — the filter bars of the customer's portal, without a database: what each bar keeps of a row, the brand wall of their values and
 * choices, and that the choices door never takes a party. What the reads find, a second brand's session and the route: the *.pg tests
 * (portal-returns/portal-bar.pg, brand-portal/production-bar.pg).
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
// The orders and products of the rows (an id in a term is a real id).
const [O1, O9, S1, S2, S3] = ['a1', 'a9', 'b1', 'b2', 'b3'].map((end) => `0190f0e2-6666-7000-8000-0000000000${end}`) as [string, string, string, string, string]
const today = '2026-12-15' as never
const personOf = (permissions: readonly string[]) => ({ audience: 'partner', tenantId: ID, actorId: ID, partyId: ID, grants: [{ permissions, companies: [ID], sites: 'all', parties: [ID] }] }) as unknown as Actor
// N33 F5: the person holds the price grain (`money.price`), so every field of the price pages is asked too.
const partner = personOf(['portal.returns.view', 'portal.production.view', 'portal.salesOrders.view', 'money.price'])
// A second person of the same customer WITHOUT the price grain (a Designer, a Viewer): the price pages' bars are refused to it.
const noPrices = personOf(['portal.returns.view', 'portal.production.view', 'portal.salesOrders.view'])
/**
 * N33 F5 (plan § 2 item 5): the price pages, every field behind exactly the price grain; PR-9 (N33 F2): the brand's book — Payments every
 * field, Your customers only `owes` (its kind, open order and city are no money).
 */
const MONEY_LISTS: Readonly<Record<string, 'every' | readonly string[]>> = { 'portal.prices': 'every', 'portal.agreed': 'every', 'portal.customers.2': 'every', 'portal.customers': ['owes'] }
const isMoneyField = (list: string, key: string): boolean => {
  const money = MONEY_LISTS[list]
  return money === 'every' || (money ?? []).includes(key)
}

describe('N33 — the portal bars', () => {
  it('one source per list, a known list key, a right of its own, and no field the customer does not read on its row', () => {
    const sources = portalFilterSources()
    expect(sources.map((source) => source.spec.list).sort()).toEqual(['portal.accounting', 'portal.agreed', 'portal.customers', 'portal.customers.2', 'portal.documents', 'portal.documents.2', 'portal.jobs', 'portal.orders', 'portal.prices', 'portal.production', 'portal.purchase-orders', 'portal.returns', 'portal.samples', 'portal.samples.2', 'portal.ship-notices'])
    for (const { spec, permission } of sources) {
      expect(LIST_KEY.test(spec.list), spec.list).toBe(true)
      expect(permission, spec.list).toMatch(/^portal\./)
      const keys = spec.fields.map((field) => field.key)
      expect(new Set(keys).size, spec.list).toBe(keys.length)
      // Never an office person, site, team or department, never the customer (it is the session's), never a price — but the price
      // pages' own `price` (the tabs' question: equal, not equal, not priced yet), on Prices only.
      expect(keys.filter((key) => ['customer', 'owner', 'person', 'madeBy', 'department', 'site', 'team', 'line', 'decision', 'price', 'amount', 'value'].includes(key)), spec.list).toEqual(spec.list === 'portal.prices' ? ['price'] : [])
      // Never an amount (a range on an amount tells it by trial). The deliberate exception (N33 F5): a field of a money list asks EXACTLY
      // the price grain; every other field asks nothing beyond its page's right.
      expect(spec.fields.filter((field) => field.kind === 'amount'), spec.list).toEqual([])
      for (const field of spec.fields) expect(field.needs ?? [], `${spec.list} › ${field.key}`).toEqual(isMoneyField(spec.list, field.key) ? ['money.price'] : [])
    }
  })

  it('the choices door takes no party: it is always the session’s', () => {
    expect(portalChoicesContract.querystring.safeParse({ party: ID }).success).toBe(false)
    expect(portalChoicesContract.querystring.safeParse({ q: 'jack', picked: `${ID},X` }).success).toBe(true)
  })

  for (const [spec, asks] of [
    [PORTAL_RETURNS_FILTERS, portalReturnsAsks],
    [PORTAL_PRODUCTION_FILTERS, productionAsks],
    [PORTAL_ORDERS_FILTERS, portalOrdersAsks],
    [PORTAL_DOCUMENTS_FILTERS, documentsAsks],
    [PORTAL_TO_PAY_FILTERS, toPayAsks],
    [PORTAL_SAMPLE_STYLES_FILTERS, sampleStylesAsks],
    [PORTAL_SAMPLE_ROUNDS_FILTERS, sampleRoundsAsks],
    [PORTAL_PRICES_FILTERS, portalPricesAsks],
    [PORTAL_AGREED_FILTERS, portalAgreedAsks],
    [PORTAL_CUSTOMERS_FILTERS, customersAsks],
    [PORTAL_PAYMENTS_FILTERS, paymentsAsks],
  ] as const) {
    it(`${spec.list} reads every field and refuses an unknown one in words`, () => {
      for (const term of everyAsk(spec)) expect(asks(partner, term).size, term).toBeGreaterThan(0)
      expect(() => asks(partner, 'customer:X')).toThrow(/does not know one of these filters/)
    })
  }
})

describe('N33 — the customer’s Returns & claims', () => {
  const sold = new Map([
    ['ol1|-', { orderLine: { orderId: O1 }, style: { id: S1 } }],
    ['ol2|-', { orderLine: { orderId: O9 }, style: { id: S2 } }],
  ]) as never
  type Rma = Parameters<typeof returnBarCase>[0]
  const rma: Rma = { id: 'r1', status: 'REQUESTED', outcomeWanted: null, requestedAt: new Date('2026-12-15T09:00:00.000Z') }
  const lines = [
    { salesOrderLineId: 'ol1', invoiceLineId: null, reasonCode: 'SIZE', outcomeWanted: 'REPLACE' },
    { salesOrderLineId: 'ol2', invoiceLineId: null, reasonCode: 'DEFECT', outcomeWanted: null },
  ]
  // o9 is not among the party's own orders: it is never a value of the bar.
  const ret = returnBarCase(rma, lines, sold, new Set([O1]), 'Europe/Rome')
  const claim = complaintBarCase({ id: 'c1', status: 'NEW', styleId: S3, receivedAt: new Date('2026-12-01T09:00:00.000Z') }, 'Europe/Rome')
  const keeps = (term: string) => [ret, claim].filter(barKeeps(portalReturnsAsks(partner, term), today)).map((entry) => entry.id)

  it('a return reads its own state, its live rows and its own orders only', () => {
    expect(ret).toEqual({ id: 'r1', status: 'REQUESTED', kind: 'RETURN', wish: ['REPLACE', 'NONE'], reason: ['SIZE', 'DEFECT'], order: [O1], product: [S1, S2], opened: '2026-12-15' })
    expect(claim).toMatchObject({ kind: 'COMPLAINT', wish: [], reason: [], order: [], product: [S3], opened: '2026-12-01' })
  })

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['r1', 'c1'])
    expect(keeps('kind:COMPLAINT')).toEqual(['c1'])
    expect(keeps('status:REQUESTED,RECEIVED')).toEqual(['r1', 'c1'])
    expect(keeps('reason:SIZE')).toEqual(['r1'])
    expect(keeps(`order:${O9}`)).toEqual([])
    expect(keeps('wish:NONE')).toEqual(['r1'])
    expect(keeps(`product:${S3}`)).toEqual(['c1'])
    expect(keeps('opened:today')).toEqual(['r1'])
    expect(keeps('opened>=2026-11-30;opened<=2026-12-02')).toEqual(['c1'])
  })

  it('the case’s own wish stands for its rows that say none', () => {
    const own = returnBarCase({ ...rma, outcomeWanted: 'REPAIR' } satisfies Rma, [lines[1]!], sold, new Set([O1]), 'Europe/Rome')
    expect(own.wish).toEqual(['REPAIR'])
  })

  it('its choices ask the database about this party’s rows only', async () => {
    const { client, asked } = askOnlyClient()
    await expect(returnChoiceFacts(client as never, { companyId: ID, partyId: ID }, 'en')).resolves.toEqual({ reasons: [], orders: [], products: [] })
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((sql) => !/"(ReturnAuthorisation|Complaint)"/.test(sql) || sql.includes('"partyId"'))).toBe(true)
  })
})

describe('N33 — My production', () => {
  const row = (id: string, values: Partial<ProductionBarRow>): ProductionBarRow & { id: string } => ({
    id,
    stage: 'SEWING',
    health: 'ON_TRACK',
    waitingOn: 'US',
    problem: 'NONE',
    product: [S1],
    promised: '2026-12-20',
    ordered: '2026-12-01',
    ...values,
  })
  const rows = [row('a', {}), row('b', { stage: 'READY', health: 'LATE', waitingOn: 'YOU', problem: 'WAITING_ON_US', product: [S2], promised: '2026-12-10' }), row('c', { stage: null, health: null, promised: null })]
  const keeps = (term: string) => rows.filter(productionKeeps(productionAsks(partner, term), today)).map((entry) => entry.id)

  it('one term keeps the same rows for the List and the Board (both read listRows)', () => {
    expect(keeps('')).toEqual(['a', 'b', 'c'])
    expect(keeps('stage:READY')).toEqual(['b'])
    expect(keeps('health:LATE,ON_TRACK')).toEqual(['a', 'b'])
    expect(keeps('waitingOn:YOU')).toEqual(['b'])
    expect(keeps('problem:NONE')).toEqual(['a', 'c'])
    expect(keeps(`product:${S2}`)).toEqual(['b'])
    expect(keeps('promised:late')).toEqual(['b'])
    expect(keeps('promised:none')).toEqual(['c'])
    expect(keeps('ordered:this-month')).toEqual(['a', 'b', 'c'])
  })

  it('a problem answered in another order of its batch reads as answered', () => {
    expect([problemValueOf(undefined), problemValueOf(null), problemValueOf('WAITING_ON_US'), problemValueOf('ANSWERED'), problemValueOf('ANSWERED_IN')]).toEqual(['NONE', 'NONE', 'WAITING_ON_US', 'ANSWERED', 'ANSWERED'])
  })
})

describe('N33 — the customer’s Orders & requests', () => {
  const order = (id: string, values: Partial<Parameters<typeof sheetBarRow>[0]> = {}, styles: readonly string[] = [S1]) =>
    sheetBarRow({ kind: 'ORDER', id, status: 'IN_PRODUCTION', needsYou: false, promiseDate: '2026-12-20' as never, requestedDate: '2026-12-22' as never, orderedOn: '2026-12-01' as never, ...values }, styles)
  const inquiry = (id: string, state: 'SENT' | 'QUOTE_SENT', needsYou: boolean, styles: readonly (string | null)[]) =>
    inquiryBarRow({ id, wantedDate: null, receivedAt: new Date('2026-12-15T09:00:00.000Z') }, state, needsYou, styles.map((styleId) => ({ inquiryId: id, styleId })) as never, 'Europe/Rome')
  const rows: OrderBarRow[] = [
    order('a'),
    order('b', { status: 'SHIPPED', promiseDate: '2026-12-10' as never, needsYou: true }, [S2]),
    order('c', { status: 'CONFIRMED', promiseDate: '2026-12-10' as never }),
    order('s', { kind: 'REQUEST', status: 'REQUESTED', promiseDate: null, requestedDate: null }),
    order('d', { kind: 'DRAFT', status: null, promiseDate: null, requestedDate: null, orderedOn: null }, []),
    inquiry('i', 'QUOTE_SENT', true, [S3, null, S3]),
  ]
  const keeps = (term: string) => rows.filter(orderKeeps(portalOrdersAsks(partner, term), today, null)).map((entry) => entry.id)

  it('a row reads its kind, its status or state, its promise (open while pieces are to ship) and its products', () => {
    expect(rows[1]).toMatchObject({ kind: 'ORDER', status: 'SHIPPED', promised: { day: '2026-12-10', open: false }, product: [S2] })
    expect(rows[2]).toMatchObject({ promised: { day: '2026-12-10', open: true } })
    expect(rows[4]).toMatchObject({ kind: 'DRAFT', status: null, promised: { day: null, open: false } })
    expect(rows[5]).toEqual({ id: 'i', kind: 'INQUIRY', status: 'QUOTE_SENT', needsYou: true, promised: { day: null, open: false }, wanted: null, ordered: '2026-12-15', product: [S3] })
  })

  it('keeps what every ask keeps', () => {
    expect(keeps('')).toEqual(['a', 'b', 'c', 's', 'd', 'i'])
    expect(keeps('kind:DRAFT,INQUIRY')).toEqual(['d', 'i'])
    expect(keeps('status:SHIPPED,QUOTE_SENT')).toEqual(['b', 'i'])
    expect(keeps('needsYou:yes')).toEqual(['b', 'i'])
    // A past promise is late only while pieces are still to ship (b is shipped).
    expect(keeps('promised:late')).toEqual(['c'])
    expect(keeps('wanted:none')).toEqual(['s', 'd', 'i'])
    expect(keeps('ordered:today')).toEqual(['i'])
    expect(keeps(`product:${S3}`)).toEqual(['i'])
  })

  it('the windows and the news are read only when the term asks them, and only for the rows the other asks kept', async () => {
    const refusing = { session: { partyId: ID }, inTenant: () => Promise.reject(new Error('read')) } as never
    await expect(keptByBar(refusing, portalOrdersAsks(partner, ''), today, rows, (row) => row)).resolves.toHaveLength(6)
    await expect(keptByBar(refusing, portalOrdersAsks(partner, 'kind:ORDER'), today, rows, (row) => row)).resolves.toHaveLength(3)
    await expect(keptByBar(refusing, portalOrdersAsks(partner, 'kind:ORDER;status:DELIVERED;waits:you'), today, rows, (row) => row)).resolves.toEqual([])
    await expect(keptByBar(refusing, portalOrdersAsks(partner, 'unread:yes'), today, rows, (row) => row)).rejects.toThrow('read')
    // A request written to us has no window and no news: it is never asked about, and never kept by them.
    let asked = false
    const none = { session: { partyId: ID }, inTenant: () => ((asked = true), Promise.resolve()) } as never
    await expect(keptByBar(none, portalOrdersAsks(partner, 'waits:you'), today, [rows[5]!], (row) => row)).resolves.toEqual([])
    expect(asked).toBe(false)
  })

  it('the sheet, its file and the requests beside it take the term; and refuse a term too long', () => {
    for (const contract of [ordersListContract, sheetDownloadContract, requestsListContract]) {
      expect(contract.querystring.safeParse({ f: 'kind:ORDER;promised:late' }).success).toBe(true)
      expect(contract.querystring.safeParse({ f: 'x'.repeat(5000) }).success).toBe(false)
    }
  })
})

describe('N33 — the choices of a short list read whole', () => {
  const rows = [
    { value: 'a', label: '#1 · PO-7' },
    { value: 'b', label: '#2' },
    { value: 'c', label: '#3 · PO-9' },
  ]
  it('those that match what is typed, the first ones, and the picked beside them', () => {
    expect(listedChoices(rows, { q: undefined, picked: [], take: 2 })).toEqual({ choices: rows.slice(0, 2), more: true })
    expect(listedChoices(rows, { q: 'po', picked: ['b'], take: 1 })).toEqual({ choices: [rows[0], rows[1]], more: true })
    expect(listedChoices(rows, { q: 'PO-9', picked: [], take: 5 })).toEqual({ choices: [rows[2]], more: false })
  })
})

describe('N33 — the customer’s Documents: the library', () => {
  const ref = (id: string, seq: number | null, customerRef: string | null): OrderRef => ({ id, number: 'SO-2026-0999', customerRef, yourNumber: seq === null ? null : { seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } } })
  const entry = (id: string, values: Partial<LibraryEntry>): LibraryEntry =>
    ({ id, kind: 'INVOICE', orderIds: [O1], style: { id: S1, code: 'JKT-1', name: 'Jacket' }, date: new Date('2026-12-14T09:00:00.000Z'), language: 'it', isNew: true, expiresOn: null, ...values }) as LibraryEntry
  const rows = [
    entry('inv', {}),
    entry('doc', { kind: 'DECLARATION_OF_CONFORMITY', orderIds: [], style: { id: S2, code: 'JKT-2', name: 'Vest' }, date: new Date('2026-11-02T09:00:00.000Z'), language: 'en', isNew: false, expiresOn: '2026-12-01' }),
    entry('ddt', { kind: 'DDT', orderIds: [O1, O9], style: null, language: null, isNew: false, expiresOn: '2027-01-05' }),
  ]
  const keeps = (term: string) => rows.filter(entryKeeps(documentsAsks(partner, term), today, 'Europe/Rome')).map((row) => row.id)

  it('keeps what every ask keeps, after the walls and before the chips', () => {
    expect(keeps('')).toEqual(['inv', 'doc', 'ddt'])
    expect(keeps('kind:DDT,INVOICE')).toEqual(['inv', 'ddt'])
    expect(keeps(`order:${O9}`)).toEqual(['ddt'])
    expect(keeps(`product:${S2}`)).toEqual(['doc'])
    expect(keeps('issued:this-week')).toEqual(['inv', 'ddt'])
    expect(keeps('language:en')).toEqual(['doc'])
    expect(keeps('new:yes')).toEqual(['inv'])
    expect(keeps('expires:late')).toEqual(['doc'])
    expect(keeps('expires:none')).toEqual(['inv'])
    expect(keeps('expires:next-30-days')).toEqual(['ddt'])
    expect(keeps('kind:INVOICE;language:en')).toEqual([])
  })

  it('the choices are the values of the entries shown; an order by the customer’s own number and PO, never the office’s', () => {
    const facts = documentChoicesOf(rows, new Map([[O1, ref(O1, 12, 'PO-77')], [O9, ref(O9, null, null)]]))
    expect(facts.kinds.map((choice) => choice.value)).toEqual(['DDT', 'DECLARATION_OF_CONFORMITY', 'INVOICE'])
    expect([...facts.orders].sort((a, b) => (a.value < b.value ? -1 : 1))).toEqual([{ value: O1, label: '#12 · PO-77' }, { value: O9, label: '—' }])
    expect(facts.products.map((choice) => choice.label)).toEqual(['JKT-1 · Jacket', 'JKT-2 · Vest'])
    expect(facts.languages.map((choice) => choice.value)).toEqual(['en', 'it'])
    expect(JSON.stringify(facts)).not.toMatch(/SO-\d/)
    // An order the party does not hold is never a value (the library's own orders only).
    expect(documentChoicesOf(rows, new Map([[O1, ref(O1, 12, null)]])).orders.map((choice) => choice.value)).toEqual([O1])
    expect(orderLabelOf({ yourNumber: null, customerRef: '  ' })).toBe('—')
  })

  it('the list takes the term; the other readers of the door send none and read as before', () => {
    expect(documentsListContract.querystring.safeParse({ f: 'kind:DDT' }).success).toBe(true)
    expect(documentsListContract.querystring.parse({}).f).toBeUndefined()
  })
})

describe('N33 — the customer’s Documents: To pay', () => {
  const row = (values: Partial<ToPayBarRow>): ToPayBarRow => ({ kind: 'TD01', due: '2026-12-20', issued: '2026-11-20', sdi: 'DELIVERED', ...values })
  const rows = { inv: row({}), late: row({ due: '2026-12-01', sdi: 'SENT' }), note: row({ kind: invoiceKindOf('TD04'), issued: '2026-12-14' }), dep: row({ kind: 'DEPOSIT', due: '2026-12-10', issued: null, sdi: null }) }
  const keeps = (term: string) => Object.entries(rows).filter(([, value]) => toPayKeeps(toPayAsks(partner, term), today)(value)).map(([key]) => key)

  it('keeps what every ask keeps; every item is open, so a due day past is late', () => {
    expect(keeps('')).toEqual(['inv', 'late', 'note', 'dep'])
    expect(keeps('kind:DEPOSIT')).toEqual(['dep'])
    expect(keeps('kind:TD04')).toEqual(['note'])
    expect(keeps('due:late')).toEqual(['late', 'dep'])
    expect(keeps('issued:this-week')).toEqual(['note'])
    expect(keeps('sdi:SENT')).toEqual(['late'])
  })

  it('a fiscal type without words of its own reads OTHER; the door takes the term and no more', () => {
    expect([invoiceKindOf('TD01'), invoiceKindOf('TD24'), invoiceKindOf('TD06'), invoiceKindOf(null)]).toEqual(['TD01', 'TD24', 'OTHER', 'OTHER'])
    expect(portalOpenItemsContract.querystring.safeParse({ f: 'due:late' }).success).toBe(true)
    expect(portalOpenItemsContract.querystring.parse({}).f).toBeUndefined()
  })
})

describe('N33 F1 + F5 — the customer’s Prices and Agreed prices (the money wall)', () => {
  const place = { companyId: ID, partyId: ID }
  const NO_PRICE = /not available to you/

  it('a person of the customer without the price grain: every field of both bars refused 403, its choices too (the same check), the page too', () => {
    for (const [spec, asks] of [
      [PORTAL_PRICES_FILTERS, portalPricesAsks],
      [PORTAL_AGREED_FILTERS, portalAgreedAsks],
    ] as const) {
      for (const term of everyAsk(spec)) expect(() => asks(noPrices, term), `${spec.list} ${term}`).toThrow(NO_PRICE)
      // The choices door asks the page's right AND the field's (readPortalChoices: `mayFilter`): no field passes without the grain.
      const source = portalFilterSourceOf(spec.list)!
      expect(source.permission).toBe('portal.salesOrders.view')
      for (const field of spec.fields) {
        expect(mayFilter(field, (permission) => holds(noPrices, permission)), `${spec.list} › ${field.key}`).toBe(false)
        expect(mayFilter(field, (permission) => holds(partner, permission)), `${spec.list} › ${field.key}`).toBe(true)
      }
    }
    // The page itself: no price grain, no read (403 in words).
    expect(() => portalPricesScope({ seesPrices: false, actor: noPrices, session: { person: { locale: 'en' } } } as never)).toThrow('Prices are not part of your access.')
  })

  it('both reads take the term (and no party: it is the session’s); a term too long is refused', () => {
    for (const contract of [portalPricesQuery, portalAgreedQuery]) {
      expect(contract.safeParse({ f: 'product:' + ID }).success).toBe(true)
      expect(contract.safeParse({ f: 'x'.repeat(5000) }).success).toBe(false)
      expect(contract.safeParse({ party: ID }).success).toBe(false)
      expect(contract.parse({}).f).toBeUndefined()
    }
  })

  // End check 1 (12-19): it went past vitest's 5 s on GitHub's runner with a new client per term. One ask-only client asks every term now (each
  // term's reads are the SQL it added), and the test may take 30 s; what it checks is the same.
  it('Prices: every field is a question the database knows, beside the party’s own where, before the newest are taken', async () => {
    const scope = { door: 'portal' as const, actor: partner, companyId: ID, partyId: ID, locale: 'en' as const }
    const ask = askOnlyClient()
    for (const term of [...everyAsk(PORTAL_PRICES_FILTERS), `material:${ID},NONE;state:DRAFT,CONFIRMED;ordered:last-30-days`]) {
      const before = ask.asked.length
      await expect(readPriceOrders(ask.client, scope, oneDay(today), term), term).resolves.toEqual({ orders: [], cut: false })
      const reads = ask.asked.slice(before).filter((sql) => /"(PortalOrderRequest|SalesOrder)"/.test(sql))
      expect(reads.length, term).toBeGreaterThan(0)
      expect(reads.every((sql) => sql.includes('"partyId"')), term).toBe(true)
    }
    // A field the list does not have: 400 in words, before anything is asked.
    const { client, asked } = askOnlyClient()
    await expect(readPriceOrders(client, scope, today, 'customer:' + ID)).rejects.toThrow(/does not know one of these filters/)
    expect(asked).toEqual([])
  }, 30_000)

  it('Prices: its choices ask about this party’s rows only; an order is named by the customer’s own number, never the office’s', async () => {
    const { client, asked } = askOnlyClient()
    await expect(portalPriceChoiceFacts(client, place, 'en')).resolves.toEqual({ orders: [], products: [], materials: [] })
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((sql) => !/"(PortalOrderRequest|PortalOrderRequestLine|SalesOrder|SalesOrderLine|SalesOrderLineOption)"/.test(sql) || sql.includes('"partyId"'))).toBe(true)
    const choice = priceOrderChoice({ id: O1, customerSeq: 12, customerRef: 'PO-77' })
    expect(choice).toEqual({ value: O1, label: '#12 · PO-77' })
    expect(priceOrderChoice({ id: O9, customerSeq: null, customerRef: null }).label).toBe('—')
    expect(JSON.stringify(choice)).not.toMatch(/SO-\d|RQ-\d/)
  })

  it('"No material" comes first and is found by its words in both languages', () => {
    const rows = [{ value: S1, label: 'Cowhide' }]
    expect(noneFirst(NO_MATERIAL, rows, { q: undefined, picked: [], take: 5 }).choices.map((choice) => choice.value)).toEqual(['NONE', S1])
    expect(noneFirst(NO_MATERIAL, rows, { q: 'nessun', picked: [], take: 5 }).choices.map((choice) => choice.value)).toEqual(['NONE'])
    expect(noneFirst(NO_MATERIAL, rows, { q: 'cow', picked: [], take: 5 }).choices.map((choice) => choice.value)).toEqual([S1])
  })

  describe('Agreed prices: the ONE rule of the read and the act answers (pricing/agreed portalAgreedSheet)', () => {
    const cell = (state: 'AGREED' | 'OFFER' | null, ask: unknown = null) => ({ state, ask })
    const row = (styleId: string, materialValueId: string | null, cells: ReturnType<typeof cell>[], name = 'Jacket') => ({ styleId, materialValueId, material: materialValueId === null ? null : 'Cowhide', product: { code: 'JKT', name, picture: null }, cells })
    const sheet = {
      rows: [row(S1, O1, [cell('AGREED'), cell('OFFER')]), row(S2, O1, [cell('AGREED'), cell(null, { id: 'a', wish: null, at: '' })], 'Vest'), row(S3, null, [cell(null), cell(null)], 'Hoodie')],
      counts: { agreed: 2, offers: 1, asks: 1 },
      choices: [
        { styleId: S1, materialValueId: O9 },
        { styleId: S2, materialValueId: O1 },
        { styleId: S3, materialValueId: null },
      ],
    }
    const shown = (term: string) => portalAgreedSheet(sheet, portalAgreedAsks(partner, term))

    it('no term: the sheet as it is', () => {
      expect(shown('')).toBe(sheet)
    })

    it('keeps the rows the term asks, and the counts and the new row’s choices follow them', () => {
      expect(shown(`product:${S1}`)).toMatchObject({ rows: [sheet.rows[0]], counts: { agreed: 1, offers: 1, asks: 0 }, choices: [sheet.choices[0]] })
      expect(shown('asked:yes')).toMatchObject({ rows: [sheet.rows[1]], counts: { agreed: 1, offers: 0, asks: 1 } })
      expect(shown('asked:no').rows).toEqual([sheet.rows[0], sheet.rows[2]])
      expect(shown(`material:${O1}`).rows).toEqual([sheet.rows[0], sheet.rows[1]])
      expect(shown('material:NONE')).toMatchObject({ rows: [sheet.rows[2]], counts: { agreed: 0, offers: 0, asks: 0 }, choices: [sheet.choices[2]] })
      // Another brand's product (an id not in the sheet) finds nothing.
      expect(shown(`product:${ID}`)).toMatchObject({ rows: [], counts: { agreed: 0, offers: 0, asks: 0 }, choices: [] })
    })

    it('a row the customer adds asks the factory for every price: its choices follow `asked` as that row would (it never leaves the bar)', () => {
      expect(shown('asked:yes').choices).toEqual(sheet.choices)
      expect(shown('asked:no').choices).toEqual([])
    })

    it('its choices are the products and leathers of the sheet’s own rows, by the grid’s names', () => {
      const facts = agreedChoicesOf(sheet as never)
      expect(facts.products.map((choice) => choice.value).sort()).toEqual([S1, S2, S3].sort())
      expect(facts.products.find((choice) => choice.value === S2)!.label).toBe('JKT · Vest')
      expect(facts.materials).toEqual([{ value: O1, label: 'Cowhide' }])
    })
  })
})


describe('N33 F2 + F5 — the brand’s own book: Your customers and Payments (kept over the views, after every wall)', () => {
  const [C1, C2, C3, C4, A1, A2, A3, R1, R2, R3] = ['c1', 'c2', 'c3', 'c4', 'd1', 'd2', 'd3', 'e1', 'e2', 'e3'].map((end) => `0190f0e2-6666-7000-8000-0000000000${end}`) as [string, string, string, string, string, string, string, string, string, string]
  const NO_PRICE = /not available to you/
  const ref = (recordId: string, life: string, yourNumber: number | null, number: string | null = null, subject: string | null = null) => ({ recordType: 'SalesOrder', recordId, yourNumber, number, subject, life, lifeNote: null, promisedOn: null, shipped: false })
  // The view's money (views.ts customerViewOf): the book's ONE state (moneyOf), `open` = sold − received (below 0 when paid too much).
  const money = (sold: number, received: number) => ({ sold, received, open: sold - received, over: Math.max(0, received - sold), state: sold === 0 ? 'NO_SALE' : received <= 0 ? 'NOT_PAID' : received < sold ? 'PART_PAID' : 'PAID' })
  const view = (id: string, name: string, kind: string, parts: { addresses?: [string, string][]; orders?: ReturnType<typeof ref>[]; money?: ReturnType<typeof money>; paidOn?: string[]; archived?: boolean }) =>
    ({
      id,
      name,
      kind,
      archivedAt: parts.archived ? '2026-12-01T09:00:00.000Z' : null,
      addresses: (parts.addresses ?? []).map(([addressId, city]) => ({ id: addressId, city })),
      orders: (parts.orders ?? []).map((order, at) => ({ id: `${id}-${at}`, version: 1, order, deliverTo: null })),
      money: parts.money,
      payments: parts.money ? (parts.paidOn ?? []).map((paidOn, at) => ({ id: `${id}-p${at}`, paidOn })) : undefined,
    }) as unknown as BookBarRow & { readonly name: string; readonly archivedAt: string | null }
  const MARCO = view(C1, 'Marco Milano', 'RIDER', { addresses: [[A1, 'Milano']], orders: [ref(R1, 'IN_PRODUCTION', 13, 'PO-77')], money: money(145_000, 50_000), paidOn: ['2026-12-10'] })
  const RITA = view(C2, 'Rita Roma', 'RIDER', { addresses: [[A2, ' milano ']], money: money(0, 0) })
  const TORINO = view(C3, 'Torino Moto Shop', 'SHOP', { addresses: [[A3, 'Torino']], orders: [ref(R2, 'DELIVERED', 14)], money: money(90_000, 0) })
  const ALFA = view(C4, 'Team Alfa Racing', 'TEAM', { orders: [ref(R3, 'WITHDRAWN', null, null, 'Team suits')], money: money(420_000, 420_000), paidOn: ['2026-11-02'] })
  const BOOK = [MARCO, RITA, TORINO, ALFA]
  const cities = cityIndex(BOOK as never, true)
  const ids = (rows: readonly BookBarRow[]) => rows.map((row) => row.id)
  const customers = (term: string, rows: readonly BookBarRow[] = BOOK, index = cities) => ids(rows.filter(customersKeeps(customersAsks(partner, term), today, index)))
  const payments = (term: string) => ids(BOOK.filter(paymentsKeeps(paymentsAsks(partner, term), today)))

  it('the keys: `endCustomer` for the brand’s own customers, never `customer` (the factory’s); both lists on the book’s own right', () => {
    expect(PORTAL_PAYMENTS_FILTERS.fields.map((field) => field.key)).toContain('endCustomer')
    for (const spec of [PORTAL_CUSTOMERS_FILTERS, PORTAL_PAYMENTS_FILTERS]) {
      expect(spec.fields.map((field) => field.key), spec.list).not.toContain('customer')
      expect(portalFilterSourceOf(spec.list)!.permission).toBe('portal.brandCustomers.view')
    }
  })

  it('Your customers keeps by kind, money still to come, an open order and a city (an address id stands for its city, any spelling)', () => {
    expect(customers('')).toEqual([C1, C2, C3, C4])
    expect(customers('kind:RIDER')).toEqual([C1, C2])
    expect(customers('owes:yes')).toEqual([C1, C3])
    // Delivered and withdrawn orders are not open.
    expect(customers('openOrder:yes')).toEqual([C1])
    expect(customers(`city:${A1}`)).toEqual([C1, C2])
    expect(customers(`city:${A3},${A1}`)).toEqual([C1, C2, C3])
    expect(customers(`kind:RIDER;owes:yes;city:${A1}`)).toEqual([C1])
    // Another brand's address (an id the book does not know) finds nothing.
    expect(customers(`city:${ID}`)).toEqual([])
  })

  it('the walls come first: no city without the contact details (N22), no `owes` without the money (and the term is refused besides)', () => {
    // A designer's views have no address and the index is empty: a city picked finds nothing.
    const hidden = BOOK.map((row) => ({ ...row, addresses: [] }))
    expect(customers(`city:${A1}`, hidden, cityIndex(BOOK as never, false))).toEqual([])
    expect(cityIndex(BOOK as never, false).size).toBe(0)
    // A view without money keeps no `owes` (the API refuses the field 403 before: below).
    expect(customers('owes:yes', BOOK.map((row) => ({ ...row, money: undefined })))).toEqual([])
  })

  it('Payments keeps by the paid state (the domain’s codes), the brand’s customer, its order and a payment’s day', () => {
    expect(payments('pay:PART_PAID')).toEqual([C1])
    expect(payments('pay:NOT_PAID,PAID')).toEqual([C3, C4])
    expect(() => payments('pay:PART')).toThrow(/does not know one of these filters/)
    expect(payments(`endCustomer:${C3}`)).toEqual([C3])
    expect(payments(`order:${R2}`)).toEqual([C3])
    expect(payments('paidOn>=2026-12-01')).toEqual([C1])
    expect(payments('paidOn:this-month')).toEqual([C1])
    expect(payments('paidOn<=2026-11-30')).toEqual([C4])
    // Another brand's customer or order (an id the book does not hold) finds nothing.
    expect(payments(`endCustomer:${ID}`)).toEqual([])
    expect(payments(`order:${ID}`)).toEqual([])
  })

  it('the chips, the tiles and the Totals row count under the bar WITHOUT the chip’s own field; Payments’ only with the price grain', () => {
    const terms = (f: string, f2: string) => ({ customers: customersAsks(partner, f), payments: paymentsAsks(partner, f2) })
    const riders = bookShown(BOOK, terms('kind:RIDER;owes:yes', ''), today, cities, true)
    expect(ids(riders.rows)).toEqual([C1])
    // The kind chips: every customer who owes, by kind (the picked kind is not asked of them).
    expect(riders.counts.kinds).toEqual({ RIDER: 1, TEAM: 0, SHOP: 1, COMPANY: 0 })
    const paid = bookShown(BOOK, terms('', 'pay:PAID'), today, cities, true)
    expect(ids(paid.rows)).toEqual([C4])
    expect(paid.counts.kinds).toEqual({ RIDER: 0, TEAM: 1, SHOP: 0, COMPANY: 0 })
    // Payments: every customer under the rest of the bar (no pay asked of them); one's overpayment never hides another's debt.
    expect(paid.counts.pay).toEqual({ customers: 4, NO_SALE: 1, NOT_PAID: 1, PART_PAID: 1, PAID: 1, sold: 655_000, received: 470_000, owed: 185_000, over: 0, owing: 2 })
    // Your customers' term counts on Payments too (one book): riders only, and Marco picked on Payments.
    expect(bookShown(BOOK, terms('kind:RIDER', `endCustomer:${C1}`), today, cities, true).counts.pay).toMatchObject({ customers: 1, PART_PAID: 1, owed: 95_000, owing: 1 })
    // No price grain: no money count at all.
    expect(bookShown(BOOK, terms('kind:RIDER', ''), today, cities, false).counts).toEqual({ kinds: { RIDER: 2, TEAM: 1, SHOP: 1, COMPANY: 0 } })
  })

  it('the money wall: without the price grain every Payments field and `owes` are refused 403, their choices too; kind, open order and city are not', () => {
    for (const term of everyAsk(PORTAL_PAYMENTS_FILTERS)) expect(() => paymentsAsks(noPrices, term), term).toThrow(NO_PRICE)
    expect(() => customersAsks(noPrices, 'owes:yes')).toThrow(NO_PRICE)
    for (const term of ['kind:RIDER', 'openOrder:yes', `city:${A1}`]) expect(customersAsks(noPrices, term).size, term).toBe(1)
    // The choices door asks the page's right AND the field's (readPortalChoices: `mayFilter`).
    for (const spec of [PORTAL_CUSTOMERS_FILTERS, PORTAL_PAYMENTS_FILTERS])
      for (const field of spec.fields) {
        expect(mayFilter(field, (permission) => holds(noPrices, permission)), `${spec.list} › ${field.key}`).toBe(!isMoneyField(spec.list, field.key))
        expect(mayFilter(field, (permission) => holds(partner, permission)), `${spec.list} › ${field.key}`).toBe(true)
      }
  })

  it('the book’s read and its Export take both terms (and no party: it is the session’s); a term too long is refused', () => {
    for (const contract of [bookContract.querystring, exportContract.querystring]) {
      expect(contract.safeParse({ f: `kind:RIDER;city:${A1}`, f2: 'pay:PAID' }).success).toBe(true)
      expect(contract.safeParse({ f: 'x'.repeat(5000) }).success).toBe(false)
      expect(contract.safeParse({ f2: 'x'.repeat(5000) }).success).toBe(false)
      expect(contract.safeParse({ party: ID }).success).toBe(false)
      expect(contract.parse({}).f).toBeUndefined()
    }
  })

  it('the choices: one per city (by one of its addresses), the customers and orders Payments shows; an order by the brand’s own number', () => {
    const archived = view(ID, 'Old Rider', 'RIDER', { addresses: [[S1, 'Bologna']], orders: [ref(O9, 'DELIVERED', 2)], money: money(0, 0), archived: true })
    const facts = bookChoicesOf([...BOOK, archived] as never)
    // The archive's city too (Your customers shows the archive); "Milano" once, by its first address.
    expect(facts.cities).toEqual([{ value: S1, label: 'Bologna' }, { value: A1, label: 'Milano' }, { value: A3, label: 'Torino' }])
    // Payments shows the customers in use: never the archived one, nor its order.
    expect(facts.customers.map((choice) => choice.value)).toEqual([C1, C2, C4, C3])
    expect(facts.orders).toEqual([{ value: R1, label: '#13 · PO-77' }, { value: R2, label: '#14' }, { value: R3, label: 'Team suits' }])
    expect(JSON.stringify(facts)).not.toMatch(/SO-\d|RQ-\d/)
    expect(bookOrderLabel({ yourNumber: null, number: null, subject: null })).toBe('—')
    // A designer's views carry no address: no city to choose.
    expect(bookChoicesOf(BOOK.map((row) => ({ ...row, addresses: [] })) as never).cities).toEqual([])
  })
})
