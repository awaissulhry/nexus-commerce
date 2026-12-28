/** Purchase orders — the address, the old links, the window's words and the import. All names are invented. */
import { describe, expect, it } from 'vitest'
import { typedCents } from '@/lib/typed-money'
import type { OrderWindow } from '../_buying/types'
import { readCsv } from '../_buying/sheetFile'
import { canMake, problemWords, toServerCsv } from './importModel'
import { boardUrl, clearFilters, filterCount, ordersQuery, parseOrders, poHref, START, windowOf, withPo } from './ordersParams'
import { changeBody, changeWords, draftOf, heroOf, isChanged, stepsOf } from './poWindowModel'
import { oldViewsToConvert } from './oldViews'
import { everyWords } from './repeatWords'

describe('the address', () => {
  it('🔴 M8: every old link shows what it promised', () => {
    const view = (q: string) => parseOrders(q).view
    expect([view(''), view('status=DRAFT'), view('status=REVIEW'), view('status=SUBMITTED'), view('status=PARTIAL'), view('status=RECEIVED'), view('status=CANCELLED'), view('lateOnly=true'), view('deleted=true'), view('status=DRAFT,REVIEW'), view('status=DRAFT,RECEIVED')])
      .toEqual(['to-send', 'to-send', 'to-send', 'with-supplier', 'on-the-way', 'received', 'all', 'late', 'trash', 'to-send', 'all'])
    expect(parseOrders('supplierId=s1&search=PO-1')).toMatchObject({ view: 'all', suppliers: ['s1'], q: 'PO-1' })
    expect(parseOrders('supplierIds=a,b&currencyCode=usd&minValueCents=500&expectedFrom=2027-01-01')).toMatchObject({ suppliers: ['a', 'b'], currency: 'USD', minCents: '500', dueFrom: '2027-01-01' })
    expect(windowOf('create=1')).toMatchObject({ fresh: true, freshSupplier: null })
    expect(windowOf('new=s1')).toMatchObject({ fresh: true, freshSupplier: 's1' })
    expect(windowOf('po=x&tab=costs')).toEqual({ po: 'x', tab: 'costs', fresh: false, freshSupplier: null })
  })
  it('state → address → state; a wrong value does not get in; the window stays', () => {
    const s = { ...START, view: 'late' as const, q: 'glove', suppliers: ['a'], currency: 'USD', mail: 'failed' as const, sort: 'value' as const, page: 3, pageSize: 100 }
    expect(parseOrders(ordersQuery(s))).toEqual(s)
    expect(parseOrders('view=nope&sort=x&page=-2&pageSize=7&mail=zzz')).toMatchObject({ view: 'to-send', sort: 'due', page: 1, pageSize: 50, mail: '' })
    expect(ordersQuery(s, 'po=1&tab=costs&view=all')).toContain('po=1&tab=costs')
    expect(withPo('view=late&po=1&tab=costs', '2')).toBe('view=late&po=2')
    expect(poHref('a b')).toBe('/fulfillment/replenishment/purchase-orders?view=all&po=a+b')
    expect(boardUrl(s)).toContain('/board?view=late&q=glove&supplier=a&currency=USD&mail=failed&sort=value&page=3&pageSize=100')
    expect([filterCount(s), filterCount(clearFilters(s))]).toEqual([4, 0])
  })
})

describe('the saved views of the old page', () => {
  it('each own view comes once, with its filters and the star; a name that stands here already does not', () => {
    const made = oldViewsToConvert([
      { name: ' Late ones ', filters: { qs: 'lateOnly=true&supplierIds=a,b' }, isDefault: true, owned: true }, { name: 'late ones', filters: {} }, { name: 'Mine', filters: { qs: '' } }, { name: 'Here', filters: {} }, { name: 'Shared', legacyShared: true }, { name: 'Foreign', owned: false },
    ], [{ name: 'here' }])
    expect(made.map((v) => [v.name, v.isDefault, v.payload.page.view, v.payload.page.suppliers])).toEqual([['Late ones', true, 'late', ['a', 'b']], ['Mine', false, 'all', []]])
    expect(oldViewsToConvert([{ name: 'A', isDefault: true }], [{ name: 'B', isDefault: true }])[0].isDefault).toBe(false)
  })
})

const NOW = new Date('2027-01-07T08:00:00Z')
const win = (over: Record<string, unknown>) => ({
  id: 'x', number: 'PO-1', version: 4, kind: 'STANDARD', supplier: { name: 'Test factory' }, supplierCard: { contact: 'Lea' }, state: 'draft', group: 'to-send', next: 'send', sentAt: null, pieces: 40, received: 0, totalCents: 40_000, currency: 'EUR', deleted: null, sentBackReason: null, newLinkAsked: null,
  made: { at: '2027-01-06T10:00:00Z', by: null, source: null }, mail: { word: 'ready', at: null, days: null, reason: null }, answer: { word: 'not_asked', at: null, date: null, reason: null, by: null }, due: { date: '2027-02-01', lateDays: 0, cameLateDays: null, cameAt: null }, invoice: null,
  details: { emailTo: 'a@factory.test', date: '2027-02-01', warehouseId: 'w', language: 'en', paymentTerms: '30 days', notes: null, minOrderCents: null }, yes: { needed: false, reason: null, limitCents: null, mayApprove: true, askedPerson: null },
  rows: [{ key: 'r', name: 'Test jacket', colour: 'Black', sku: 'T', photoUrl: null, unitCostCents: 1000, cells: [{ productId: 'p', sku: 'T-M', label: 'M', quantity: 40, unitCostCents: 1000 }, { productId: 'q', sku: 'T-L', label: 'L', quantity: 0, unitCostCents: 1000 }] }], ...over,
}) as unknown as OrderWindow

describe('the window of one order', () => {
  it('says what is so now, for every next step', () => {
    const title = (over: Record<string, unknown>) => heroOf(win(over), NOW).title
    expect(title({})).toBe('Ready to send')
    expect(title({ next: 'add_price', rows: [{ ...win({}).rows[0], cells: [{ productId: 'p', sku: 'T-M', label: 'M', quantity: 40, unitCostCents: 0 }] }] })).toBe('A price is missing')
    expect(title({ state: 'waits_for_yes' })).toBe('Your yes is missing')
    expect(title({ state: 'waits_for_yes', yes: { reason: 'LIMIT', limitCents: 800_000, mayApprove: false, askedPerson: 'Test person' } })).toBe('Waits for Test person')
    expect(title({ next: 'send_again', mail: { word: 'failed' } })).toBe('The mail did not arrive')
    expect(title({ next: 'send_again', mail: { word: 'not_opened', days: 10 } })).toBe('Lea did not open the order')
    expect(title({ next: 'send_again', newLinkAsked: '2027-01-07T07:00:00Z' })).toBe('Lea asked for a new link')
    expect(title({ next: 'accept_date', answer: { word: 'other_date', date: '2027-02-12' } })).toBe('Lea says yes, but for 12 Feb')
    expect(heroOf(win({ next: 'accept_date', answer: { word: 'other_date', date: '2027-02-12' } }), NOW).why).toContain('11 days later')
    expect(title({ next: 'receive', due: { date: '2026-12-28', lateDays: 10 } })).toBe('10 days late')
    expect(title({ next: 'receive', state: 'partly_received', received: 30, pieces: 60 })).toBe('30 of 60 pieces are here')
    expect(title({ next: 'check_invoice', currency: 'USD', invoiceForm: { differenceCents: 12_000, expectedCents: 297_000, cents: 309_000 } })).toBe('The invoice is $120.00 more than the order')
    expect(title({ next: 'order_again', state: 'received', group: 'received' })).toBe('Finished')
  })
  it('six steps; a late one says so', () => {
    const steps = stepsOf(win({ state: 'on_the_way', group: 'on-the-way', sentAt: '2026-11-18T10:00:00Z', answer: { word: 'yes', at: '2026-11-19' }, due: { date: '2026-12-28', lateDays: 10 } }), NOW)
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current', 'todo', 'todo'])
    expect(steps[3].late).toBe('10 days late')
    expect(stepsOf(win({ state: 'received', group: 'received', invoice: { state: 'matches' } }), NOW).every((s) => s.state === 'done')).toBe(true)
  })
  it('a cancelled order is not a draft again: no step is now', () => {
    const steps = stepsOf(win({ state: 'cancelled', group: 'cancelled', next: 'order_again', received: 0, sentAt: '2026-11-18T10:00:00Z', answer: { word: 'none' } }), NOW)
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'skipped', 'skipped', 'skipped', 'skipped'])
    expect(steps.some((s) => s.current)).toBe(false)
    expect(stepsOf(win({ state: 'cancelled', group: 'cancelled', received: 0, sentAt: null, answer: { word: 'none' } }), NOW).map((s) => s.state)[1]).toBe('skipped')
  })
  it('a change to a sent order: every line, and only the fields of the head that changed', () => {
    const w = win({ group: 'with-supplier' }); const before = draftOf(w)
    const now = { ...before, date: '2027-02-10', rows: [{ ...before.rows[0], cells: before.rows[0].cells.map((c) => ({ ...c, quantity: 5 })) }] }
    expect([isChanged(before, draftOf(w)), isChanged(now, before)]).toEqual([false, true])
    expect(changeBody(w, before, now, '')).toMatchObject({ version: 4, head: { expectedDeliveryDate: '2027-02-10' }, items: [{ sku: 'T-M', quantityOrdered: 5, unitCostCents: 1000 }, { sku: 'T-L', quantityOrdered: 5 }] })
    expect(changeWords({ id: 'c', version: 2, at: '', by: null, reason: null, lines: [{ sku: 'T-M', piecesFrom: 35, piecesTo: 40 }, { sku: 'T-L', piecesFrom: 5, piecesTo: 0 }], head: { from: { expectedDeliveryDate: '2027-02-01' }, to: { expectedDeliveryDate: '2027-02-10' } }, supplier: { state: 'yes', at: null } }, w.rows, 'EUR', NOW))
      .toEqual(['Test jacket, Black, M: 35 → 40 pieces', 'Test jacket, Black, L: taken out', 'Day: 1 Feb → 10 Feb'])
  })
})

describe('import and repeat', () => {
  it('plain heads become the server\'s; without an order number, one order for each supplier', () => {
    const { csv } = toServerCsv(readCsv('Supplier;SKU;Quantity;Cost\nTest factory;A-1;50;"12,50"\nOther, Ltd;A-2;3;'), typedCents)
    expect(csv).toBe('groupKey,supplierName,sku,quantityOrdered,unitCostCents\nTest factory,Test factory,A-1,50,1250\n"Other, Ltd","Other, Ltd",A-2,3,0')
    expect(toServerCsv(readCsv('groupKey,sku,quantityOrdered,unitCostCents\nP1,A,2,1200'), typedCents).csv).toBe('groupKey,sku,quantityOrdered,unitCostCents\nP1,A,2,1200')
    expect(toServerCsv(readCsv('x,y\n1,2'), typedCents).problem).toMatch(/SKU/)
    expect(canMake({ totalRows: 2, rejectedRows: 0, groups: [{ groupKey: 'a', supplierName: null, supplierId: null, expectedDeliveryDate: null, currencyCode: 'EUR', groupErrors: [], lines: [{ sku: '', quantityOrdered: 0, unitCostCents: 0, error: 'sku required' }] }] })).toEqual([])
    expect(problemWords('Unknown supplier "X"; PO will be created without a supplier.')).toBe('Supplier not known: "X"; the order is made without a supplier.')
  })
  it('how often', () => {
    expect([everyWords({ cadence: 'WEEKLY', interval: 6, isActive: true }), everyWords({ cadence: 'MONTHLY', interval: 1, isActive: true }), everyWords({ cadence: 'QUARTERLY', interval: 1, isActive: true }), everyWords({ cadence: 'WEEKLY', interval: 1, isActive: false })])
      .toEqual(['Every 6 weeks', 'Every month', 'Every 3 months', 'No schedule: a saved list'])
  })
})
