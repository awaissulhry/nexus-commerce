/**
 * Phase S2 (RBAC engine) — field-level financial filter tests.
 * Proves the "absent, not hidden" contract: restricted money is deleted
 * for callers without the permission, operational fields survive, owners
 * and financials.view see everything, and nested blobs are covered.
 */

import { describe, it, expect } from 'vitest'
import { filterFinancialPayload, financialPayloadCopy, type MoneyKeys } from './field-filter.js'
import { moneyAt } from './answer-money.js'
import type { ResolvedPermissions } from './rbac.js'

const owner: ResolvedPermissions = { isOwner: true, permissions: new Set() }
const financeAll: ResolvedPermissions = { isOwner: false, permissions: new Set(['financials.view']) }
const adspendOnly: ResolvedPermissions = { isOwner: false, permissions: new Set(['financials.adspend.view']) }
const none: ResolvedPermissions = { isOwner: false, permissions: new Set() }

const sample = () => ({
  sku: 'ABC',
  basePrice: '19.99', // OPERATIONAL — must survive
  totalStock: 42, // not money
  totalRows: 100, // not money (false-positive name)
  costPrice: '8.50', // RESTRICTED (costs)
  weightedAvgCostCents: 850, // RESTRICTED (costs)
  estimatedFbaFee: '3.10', // RESTRICTED (fees)
  acos: 0.22, // RESTRICTED (adspend)
  spendCents: 1200, // RESTRICTED (adspend)
  variation: {
    price: '21.00', // OPERATIONAL
    costPrice: '9.00', // RESTRICTED nested
  },
  campaigns: [
    { name: 'x', dailyBudget: '15.00', acos7d: 0.3 }, // RESTRICTED in array
  ],
  auditBlob: { before: { costPrice: '7.00' }, after: { costPrice: '8.00' } }, // smuggled money
})

describe('financial field filter', () => {
  it('owner sees everything', () => {
    const out = filterFinancialPayload(sample(), owner) as any
    expect(out.costPrice).toBe('8.50')
    expect(out.acos).toBe(0.22)
    expect(out.auditBlob.before.costPrice).toBe('7.00')
  })

  it('financials.view sees everything', () => {
    const out = filterFinancialPayload(sample(), financeAll) as any
    expect(out.costPrice).toBe('8.50')
    expect(out.estimatedFbaFee).toBe('3.10')
  })

  it('no financial perms → all restricted stripped, operational kept', () => {
    const out = filterFinancialPayload(sample(), none) as any
    // stripped
    expect(out.costPrice).toBeUndefined()
    expect(out.weightedAvgCostCents).toBeUndefined()
    expect(out.estimatedFbaFee).toBeUndefined()
    expect(out.acos).toBeUndefined()
    expect(out.spendCents).toBeUndefined()
    expect(out.variation.costPrice).toBeUndefined()
    expect(out.campaigns[0].dailyBudget).toBeUndefined()
    expect(out.campaigns[0].acos7d).toBeUndefined()
    expect(out.auditBlob.before.costPrice).toBeUndefined() // nested blob covered
    expect(out.auditBlob.after.costPrice).toBeUndefined()
    // kept
    expect(out.basePrice).toBe('19.99')
    expect(out.totalStock).toBe(42)
    expect(out.totalRows).toBe(100)
    expect(out.variation.price).toBe('21.00')
    expect(out.campaigns[0].name).toBe('x')
  })

  it('sub-grain: adspend-only sees ad money but not costs/fees', () => {
    const out = filterFinancialPayload(sample(), adspendOnly) as any
    expect(out.acos).toBe(0.22) // adspend — visible
    expect(out.spendCents).toBe(1200)
    expect(out.campaigns[0].dailyBudget).toBe('15.00')
    expect(out.costPrice).toBeUndefined() // costs — hidden
    expect(out.estimatedFbaFee).toBeUndefined() // fees — hidden
  })

  it('🔴 works on a copy: a kept answer stays whole for the next person, a frozen table does not throw', () => {
    const kept = sample()
    filterFinancialPayload(kept, none)
    expect(kept).toEqual(sample())
    const frozen = Object.freeze({ kinds: Object.freeze([Object.freeze({ type: 'TEXT', costPrice: 1 })]), most: Object.freeze({ STANDARD: 7 }) })
    expect(filterFinancialPayload(frozen, none)).toEqual({ kinds: [{ type: 'TEXT' }], most: { STANDARD: 7 } })
  })

  it('a deep answer comes whole; a day, a decimal and a list keep their form', () => {
    const deep = Array.from({ length: 40 }).reduce<unknown>((inner) => ({ inner }), { name: 'end', costPrice: 1 })
    expect(JSON.stringify(filterFinancialPayload(deep, none))).toContain('{"name":"end"}')
    const day = new Date('2026-12-25T00:00:00Z'), decimal = { d: [71], toJSON: () => '71' }
    expect(JSON.stringify(filterFinancialPayload({ day, decimal, list: [1, null, { a: 1 }] }, none))).toBe(JSON.stringify({ day, decimal, list: [1, null, { a: 1 }] }))
  })

  it('🔴 a general name is money at one address and a price at another', () => {
    const order = { totalCents: 21411, lines: [{ cents: 7137, quantity: 3 }] }
    expect(filterFinancialPayload(order, none, '/api/fulfillment/purchase-orders/:id')).toEqual({ lines: [{ quantity: 3 }] })
    expect(filterFinancialPayload(order, none, '/api/fulfillment/inbound/:id?x=1')).toEqual({ lines: [{ quantity: 3 }] })
    expect(filterFinancialPayload(order, none, '/api/orders/:id')).toEqual(order)
    expect(moneyAt('/api/orders/:id')).toBeUndefined()
  })

  it('🔴 a field named in a value: the history of a cost keeps its day and loses its number', () => {
    const rows = [
      { id: 1, before: { field: 'costPrice', value: 60 }, after: { field: 'costPrice', value: 71.37 } },
      { id: 2, before: { field: 'basePrice', value: 100 }, after: { field: 'basePrice', value: 199.9 } },
      { id: 3, changes: [{ fieldName: 'weightedAvgCostCents', from: 1, to: 2 }] },
      { id: 4, reasonCode: 'COST_VARIANCE', expectedValue: '60', actualValue: '71.37' }, { id: 5, reasonCode: 'SHORT_SHIP', expectedValue: '3', actualValue: '2' },
    ]
    expect(filterFinancialPayload(rows, none)).toEqual([
      { id: 1, before: { field: 'costPrice' }, after: { field: 'costPrice' } }, rows[1], { id: 3, changes: [{ fieldName: 'weightedAvgCostCents' }] }, { id: 4, reasonCode: 'COST_VARIANCE' }, rows[4],
    ])
    expect(filterFinancialPayload(rows, { isOwner: false, permissions: new Set(['financials.costs.view']) })).toEqual(rows)
  })

  it('a key that needs two rights: ads cost out of all sales gives the sales away to whoever sees the cost', () => {
    const keys: MoneyKeys = { tacos: ['financials.adspend.view', 'financials.revenue.view'], budgetsCents: 'financials.adspend.view' }, answer = { tacos: 8.1, budgetsCents: 900 }
    const seen = (...p: string[]) => financialPayloadCopy(answer, { isOwner: false, permissions: new Set(p) }, keys)
    expect([seen(), seen('financials.adspend.view'), seen('financials.revenue.view'), seen('financials.adspend.view', 'financials.revenue.view')]).toEqual([{}, { budgetsCents: 900 }, {}, answer])
  })

  it('an empty list of rights shows the key to nobody', () => {
    const all = { isOwner: false, permissions: new Set(['financials.adspend.view', 'financials.revenue.view']) }
    expect(financialPayloadCopy({ tacos: 8.1, name: 'x' }, all, { tacos: [] as never })).toEqual({ name: 'x' })
  })

  it('passes through non-objects untouched', () => {
    expect(filterFinancialPayload(null, none)).toBeNull()
    expect(filterFinancialPayload('hello', none)).toBe('hello')
    expect(filterFinancialPayload(42, none)).toBe(42)
  })
})
