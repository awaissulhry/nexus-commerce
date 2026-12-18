import { describe, expect, it } from 'vitest'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { PORTAL_DOCUMENTS_FILTERS, PORTAL_ORDERS_FILTERS, PORTAL_PRODUCTION_FILTERS, PORTAL_RETURNS_FILTERS, PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS, PORTAL_TO_PAY_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { LIST_KEY } from '@nexus/factory-domain/views/state'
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
import { portalChoicesContract } from './contract'
import { listedChoices, portalFilterSources } from './portal'
import { askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — the filter bars of the customer's portal, without a database: what each bar keeps of a row, the brand wall of their values and
 * choices, and that the choices door never takes a party. What the reads find, a second brand's session and the route: the *.pg tests
 * (portal-returns/portal-bar.pg, brand-portal/production-bar.pg).
 */

const ID = '0190f0e2-6666-7000-8000-000000000001'
// The orders and products of the rows (an id in a term is a real id).
const [O1, O9, S1, S2, S3] = ['a1', 'a9', 'b1', 'b2', 'b3'].map((end) => `0190f0e2-6666-7000-8000-0000000000${end}`) as [string, string, string, string, string]
const today = '2026-12-15' as never
const partner = { audience: 'partner', tenantId: ID, actorId: ID, partyId: ID, grants: [{ permissions: ['portal.returns.view', 'portal.production.view', 'portal.salesOrders.view'], companies: [ID], sites: 'all', parties: [ID] }] } as unknown as Actor

describe('N33 — the portal bars', () => {
  it('one source per list, a known list key, a right of its own, and no field the customer does not read on its row', () => {
    const sources = portalFilterSources()
    expect(sources.map((source) => source.spec.list).sort()).toEqual(['portal.documents', 'portal.documents.2', 'portal.orders', 'portal.production', 'portal.returns', 'portal.samples', 'portal.samples.2'])
    for (const { spec, permission } of sources) {
      expect(LIST_KEY.test(spec.list), spec.list).toBe(true)
      expect(permission, spec.list).toMatch(/^portal\./)
      const keys = spec.fields.map((field) => field.key)
      expect(new Set(keys).size, spec.list).toBe(keys.length)
      // Never an office person, site, team or department, never the customer (it is the session's), never a price.
      expect(keys.filter((key) => ['customer', 'owner', 'person', 'madeBy', 'department', 'site', 'team', 'line', 'decision', 'price', 'amount', 'value'].includes(key)), spec.list).toEqual([])
      expect(spec.fields.filter((field) => field.kind === 'amount' || (field.needs ?? []).length > 0), spec.list).toEqual([])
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
  const ret = returnBarCase(rma, lines, sold, new Set([O1]))
  const claim = complaintBarCase({ id: 'c1', status: 'NEW', styleId: S3, receivedAt: new Date('2026-12-01T09:00:00.000Z') })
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
    const own = returnBarCase({ ...rma, outcomeWanted: 'REPAIR' } satisfies Rma, [lines[1]!], sold, new Set([O1]))
    expect(own.wish).toEqual(['REPAIR'])
  })

  it('its choices ask the database about this party’s rows only', async () => {
    const { client, asked } = askOnlyClient()
    await expect(returnChoiceFacts(client as never, { companyId: ID, partyId: ID })).resolves.toEqual({ reasons: [], orders: [], products: [] })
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
    inquiryBarRow({ id, wantedDate: null, receivedAt: new Date('2026-12-15T09:00:00.000Z') }, state, needsYou, styles.map((styleId) => ({ inquiryId: id, styleId })) as never)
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
  const keeps = (term: string) => rows.filter(entryKeeps(documentsAsks(partner, term), today)).map((row) => row.id)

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
