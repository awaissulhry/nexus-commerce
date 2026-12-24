import { describe, expect, it } from 'vitest'
import { taxable } from '@nexus/factory-domain/tax/vat-treatment'
import { waitsForMeasures } from '../mtm/order-gate'
import { waitsOfOrders } from '../orders-depth/approval'
import { barWhere, whereOf } from './orders'
import { moneyWithLinesBack, priceLines, type LineDraft } from './pricing'
import type { LineRecord } from './store'
import { todayOfCompanies } from '../../../core/today'

/**
 * s2-lines-tabs (Owner round 2026-12-17, R6 "nothing is ever deleted"), pure: a line a change of the order took out stays on the order
 * and counts 0 in its money, as the line deleted before; put back, its money comes back to the cent. Every price is made up. The PG half
 * is daily.pg.vitest.test.ts.
 */

const VAT = taxable(22)
const draft = (id: string, seq: number, pieces: number, unitPrice: string, costAmount: number | null, extra: Partial<LineDraft> = {}): LineDraft => ({
  id, seq, kind: 'SIZE_GRID', styleId: `style-${id}`, styleRevisionId: null, colourwayId: `colour-${id}`, measurementProfileId: null, baseSize: null, description: `Jacket ${id}`, note: null,
  unitPrice, sizes: [{ size: '50', quantity: pieces, unitPrice: null }], unitCost: null, costAmount, changed: false, ...extra,
})
const FEE = { seq: 30, unitPrice: '15', quantity: 1, costAmount: null }

describe('a line taken out by a change counts in no total of the order', () => {
  it('net, VAT, gross and cost are those of the order without it; the line keeps its pieces and its unit price at 0', () => {
    const black = draft('black', 10, 4, '19.99', 3000)
    const red = draft('red', 20, 3, '33.33', 2500)
    const without = priceLines('NET', 'EUR', VAT, [black], [FEE])
    const taken = priceLines('NET', 'EUR', VAT, [{ ...red, takenOut: true, seq: 5 }, black], [FEE])
    expect([taken.netAmount, taken.vatAmount, taken.grossAmount, taken.costAmount]).toEqual([without.netAmount, without.vatAmount, without.grossAmount, without.costAmount])
    expect(taken.lines.map((line) => [line.id, line.quantity, line.netAmount, line.vatAmount, line.unitPrice])).toEqual([
      ['red', 3, 0, 0, '33.33'],
      ['black', 4, without.lines[0]!.netAmount, without.lines[0]!.vatAmount, '19.99'],
    ])
    // The charge lines keep their own money beside it.
    expect(taken.fixed).toEqual(without.fixed)
    // A line taken out without a cost never hides the cost of the rest.
    expect(priceLines('NET', 'EUR', VAT, [{ ...red, costAmount: null, takenOut: true }, black]).costAmount).toBe(3000)
  })

  it('a line whose sizes follow keeps its count', () => {
    const taken = priceLines('NET', 'EUR', VAT, [draft('a', 10, 2, '10', null), { ...draft('b', 20, 0, '10', null), sizes: [], pieces: 9, takenOut: true }])
    expect(taken.lines[1]).toMatchObject({ quantity: 9, netAmount: 0 })
    expect(taken.netAmount).toBe(2000)
  })
})

describe('put back, its money comes back to the cent', () => {
  const order = { taxMode: 'IT_B2B' as const, currency: 'EUR' }
  const stored = (line: LineDraft, extra: Partial<LineRecord> = {}): LineRecord =>
    ({ ...line, quantity: line.sizes.reduce((sum, size) => sum + size.quantity, 0), vatRatePct: { toFixed: () => '22' }, vatNature: null, takenOut: false, closedShortQuantity: null, ...extra }) as unknown as LineRecord
  const black = draft('black', 10, 4, '19.99', 3000)
  const red = draft('red', 20, 3, '33.33', 2500)
  const blue = draft('blue', 30, 1, '7.77', 100)

  it('the order is priced again with the line back; a line still out stays at 0; nothing back: no money moves', () => {
    const lines = [stored(black), stored(red, { takenOut: true, closedShortQuantity: 3 }), stored(blue, { takenOut: true, closedShortQuantity: 1 })]
    const money = moneyWithLinesBack(order, lines, new Set(['red']))!
    const whole = priceLines('NET', 'EUR', VAT, [black, red])
    expect([money.netAmount, money.vatAmount, money.grossAmount, money.costAmount]).toEqual([whole.netAmount, whole.vatAmount, whole.grossAmount, whole.costAmount])
    expect(money.lines.map((line) => [line.id, line.netAmount])).toEqual([['black', 7996], ['red', 9999], ['blue', 0]])
    // Closed by "Close line" (never marked): its money stayed, so reopening it writes none.
    expect(moneyWithLinesBack(order, [stored(black), stored(red, { closedShortQuantity: 3 })], new Set(['red']))).toBeNull()
  })
})

describe('a line taken out no longer finds nor holds its order', () => {
  const TODAY = todayOfCompanies([], new Date('2026-12-17T10:00:00Z'))
  const context = { audience: 'office', tenantId: 'tenant-1', actorId: 'person-1', requestId: 'r', grants: [{ permissions: ['orders.view'], companies: 'all', sites: 'all', parties: 'all' }] } as never
  const termsOf = (filters: Parameters<typeof whereOf>[1]) => (whereOf(context, filters, TODAY).AND as Record<string, unknown>[]).filter((term) => 'lines' in term)

  /** Every `lines: { some: … }` of a where, at any depth. */
  const lineTermsOf = (where: unknown): Record<string, unknown>[] =>
    where === null || typeof where !== 'object' ? [] : Object.entries(where).flatMap(([key, value]) => (key === 'lines' ? [(value as { some: Record<string, unknown> }).some] : lineTermsOf(value)))
  const ID = '0190f0e2-6666-7000-8000-000000000001'

  it('the filter bar by label, product and site asks the lines still on the order (a work order of a line taken out is no site of it)', () => {
    for (const [term, lines] of [[`brand:${ID}`, 2], ['brand:own', 1], [`product:${ID}`, 1], [`site:${ID}`, 1]] as const) {
      const asked = lineTermsOf(barWhere(context, term, TODAY))
      expect(asked.map((line) => line.takenOut), term).toEqual(Array.from({ length: lines }, () => false))
    }
  })

  it('the list by brand and by made to measure asks the lines still on the order', () => {
    expect(lineTermsOf(whereOf(context, { brand: ID } as never, TODAY)).map((line) => line.takenOut)).toEqual([false, false])
    expect(termsOf({ brand: 'own' } as never)).toEqual([{ lines: { some: { takenOut: false, style: { brandPartyId: null } } } }])
    expect(termsOf({ kind: 'mtm' } as never)).toEqual([{ lines: { some: { takenOut: false, kind: 'MADE_TO_MEASURE' } } }])
  })

  it('an order waiting for its yes does not wait for the measures of a unit taken out', async () => {
    const units = [{ orderId: 'order-1', measurementProfileId: 'profile-1', takenOut: true }, { orderId: 'order-2', measurementProfileId: 'profile-1', takenOut: false }]
    const none = { findMany: async () => [] }
    const db = {
      salesOrderLine: { findMany: async ({ where }: { where: { orderId: string | { in: string[] }; takenOut?: boolean } }) => units.filter((unit) => (typeof where.orderId === 'string' ? unit.orderId === where.orderId : where.orderId.in.includes(unit.orderId)) && (where.takenOut === undefined || unit.takenOut === where.takenOut)) },
      measurementProfile: { count: async () => 0, findMany: async () => [] },
      approvalTask: none,
      creditCheck: none,
    } as never
    expect([await waitsForMeasures(db, 'order-1'), await waitsForMeasures(db, 'order-2')]).toEqual([false, true])
    const waits = await waitsOfOrders(db, ['order-1', 'order-2'])
    expect([waits.get('order-1')?.includes('MEASUREMENTS'), waits.get('order-2')?.includes('MEASUREMENTS')]).toEqual([false, true])
  })
})
