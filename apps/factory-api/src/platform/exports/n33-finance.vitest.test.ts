import { CREDIT_LIMIT_FILTERS, CREDIT_LIMIT_VALUES, RECEIVABLES_FILTERS, RECEIVABLES_VALUES } from '@nexus/factory-domain/views/filters/lists/finance'
import { readTerm, rowTest } from '@nexus/factory-domain/views/filters/spec'
import { describe, expect, it } from 'vitest'
import { invoices } from './sources/invoices'
import { invoicesShipped } from './sources/invoices-shipped'
import { payments } from './sources/payments'

/** N33 — the files of Finance ask what their screen asks: the filter bar, the saved row and the older words of a link. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const ask = (source: { query(address: URLSearchParams): unknown }, address: string) => source.query(new URLSearchParams(address))
const WRONG = /one of its filters is not known/

describe('N33: the invoices files', () => {
  it('every invoice: the older words of a link and the bar, as one; a term it does not know is refused', () => {
    expect(ask(invoices, 'status=REJECTED')).toEqual({ f: 'status:REJECTED' })
    expect(ask(invoices, `docType=TD04&f=customer:${ID}&f2=type:TD24`)).toEqual({ f: `customer:${ID};type:TD04` })
    expect(() => ask(invoices, 'f=payment:LATER')).toThrow(WRONG)
  })
  it('shipped, not invoiced: the second bar of the page beside the saved rows', () => {
    expect(ask(invoicesShipped, `shipped=deferred&f=status:SENT&f2=customer:${ID};due:late`)).toEqual({ deferred: true, f: `customer:${ID};due:late` })
    expect(() => ask(invoicesShipped, 'f2=status:SENT')).toThrow(WRONG)
  })
})

describe('N33: the payments file', () => {
  it('the older rows words and the bar, as one; another list of the page is never written as "every payment"', () => {
    expect(ask(payments, 'rows=voided')).toEqual({ f: 'status:VOIDED' })
    expect(ask(payments, `rows=received&f=customer:${ID};amount>=1000`)).toEqual({ f: `customer:${ID};amount>=1000;status:RECEIVED` })
    expect(ask(payments, '')).toEqual({ f: undefined })
    expect(ask(payments, 'f=method:CASH,BY_HAND')).toEqual({ f: 'method:CASH,BY_HAND' })
    expect(() => ask(payments, 'f=method:CHEQUE')).toThrow(WRONG)
    for (const rows of ['refunds', 'notPlaced', 'ribaUnpaid']) expect(() => ask(payments, `rows=${rows}`), rows).toThrow(/no file yet/)
  })
})

describe('N33: what customers owe and their credit, worked out and then filtered', () => {
  const test = <Row>(spec: Parameters<typeof rowTest>[0], term: string, values: object, row: Row) => rowTest(spec, readTerm(spec, term, () => true).asks, values as never, '2026-11-10')(row as never)
  const owed = { partyId: ID, country: 'IT', open: 9000, overdue: 4000, buckets: { NOT_DUE: 5000, D1_30: 0, D31_60: 4000, D61_90: 0, OVER_90: 0 }, oldestDueDate: '2026-10-05', creditUsed: 85 }
  it('a customer is in every age it has money in; late counts from the oldest open due day', () => {
    for (const [term, shown] of [['ageing:D31_60', true], ['ageing:D1_30', false], ['ageing:D1_30,NOT_DUE', true], ['overdue:yes', true], ['overdue:no', false], ['oldest:late', true], ['oldest:none', false], ['country:IT;owed>=9000', true], ['creditUsed>=86', false]] as const) {
      expect(test(RECEIVABLES_FILTERS, term, RECEIVABLES_VALUES, owed), term).toBe(shown)
    }
    expect(test(RECEIVABLES_FILTERS, 'creditUsed>=0', RECEIVABLES_VALUES, { ...owed, creditUsed: null })).toBe(false)
  })
  it('what waits for credit: any of the three', () => {
    const row = { partyId: ID, held: { orders: 0, releases: 2, shipments: 0 }, over: true, usedPct: 120, available: -500 }
    for (const [term, shown] of [['held:RELEASES', true], ['held:ORDERS', false], ['held:ORDERS,RELEASES;over:yes', true], ['over:no', false], ['available<=-1', true]] as const) expect(test(CREDIT_LIMIT_FILTERS, term, CREDIT_LIMIT_VALUES, row), term).toBe(shown)
  })
  it('a person without the price right is refused the amounts, never shown every row', () => {
    for (const term of ['owed>=1', 'creditUsed>=1']) expect(readTerm(RECEIVABLES_FILTERS, term, (right) => right !== 'money.price').refused, term).toHaveLength(1)
  })
})
