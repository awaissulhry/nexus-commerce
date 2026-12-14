/**
 * The plan views' weight and cost (FbaPlanView.totalWeightKg / weightMissingLines / totalCostPrice / costMissingLines),
 * on a fake client: `planViews` takes the client and the plan rows, so no database is needed. What this proves: the
 * line quantity × the product's weight in kg (g and lb converted), quantity × costPrice, the lines without one are
 * counted and left out, and a plan whose lines all lack a weight or a cost answers null, not 0.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import { PLAN_VIEW_SELECT, planViews, type PlanViewRow } from './read.service.js'

const NOW = new Date('2026-12-10T10:00:00Z')

type Product = { sku: string; weightValue: unknown; weightUnit: string | null; costPrice: unknown }
const line = (quantity: number, product: Product) => ({
  productId: `p-${product.sku}`, msku: product.sku, quantity, caseCounts: [], looseUnits: quantity, prepOwner: null, labelOwner: null,
  shippedQuantity: 0, reservationId: null, createdAt: NOW, product,
})
const plan = (id: string, lines: ReturnType<typeof line>[]) => ({
  id, name: id, status: 'DRAFT', currentStep: null, source: 'matrix', planId: null, marketplaceId: null, sourceLocationId: null,
  readyToShipOn: null, mixedBox: null, options: null, choice: null, steps: [], lastError: null, nextCheckAt: null,
  createdAt: NOW, createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null, updatedAt: NOW, lines,
}) as unknown as PlanViewRow

const fakeDb = () => ({
  stockLocation: { findMany: vi.fn(async () => []) },
  marketplace: { findMany: vi.fn(async () => []) },
  fBAShipment: { findMany: vi.fn(async () => []) },
})
// A Prisma Decimal stands in as an object whose String() is the number.
const decimal = (value: string) => ({ toString: () => value })

describe('planViews — weight and cost of a plan', () => {
  it('the line select reads the product weight, unit and costPrice', () => {
    expect(PLAN_VIEW_SELECT.lines.select.product).toEqual({ select: { sku: true, weightValue: true, weightUnit: true, costPrice: true } })
  })

  it('mixed units (kg, g, lb): Σ quantity × kg to 3 decimals; Σ quantity × costPrice to 2; a line without either is counted', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('mixed', [
      line(3, { sku: 'VEST', weightValue: decimal('450'), weightUnit: 'g', costPrice: decimal('12.35') }),
      line(2, { sku: 'HELMET', weightValue: decimal('3.1'), weightUnit: 'lb', costPrice: decimal('80.10') }),
      line(4, { sku: 'GLOVES', weightValue: decimal('0.25'), weightUnit: 'kg', costPrice: null }),
      line(5, { sku: 'NOWEIGHT', weightValue: null, weightUnit: null, costPrice: decimal('1.1111') }),
    ])], NOW)
    // 3 × 0.45 + 2 × 3.1 × 0.45359237 + 4 × 0.25 = 1.35 + 2.812272694 + 1 = 5.162272694 → 5.162
    expect(view.totalWeightKg).toBe(5.162)
    expect(view.weightMissingLines).toBe(1)
    // 3 × 12.35 + 2 × 80.10 + 5 × 1.1111 = 37.05 + 160.2 + 5.5555 = 202.8055 → 202.81 (2 decimals)
    expect(view.totalCostPrice).toBe(202.81)
    expect(view.costMissingLines).toBe(1)
    expect(view.units).toBe(14)
  })

  it('every line without a weight or a cost (or with an unknown unit): null, not 0, and every line counted', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('none', [
      line(2, { sku: 'A', weightValue: null, weightUnit: 'kg', costPrice: null }),
      line(1, { sku: 'B', weightValue: decimal('2'), weightUnit: 'stone', costPrice: null }),
    ])], NOW)
    expect(view.totalWeightKg).toBeNull()
    expect(view.weightMissingLines).toBe(2)
    expect(view.totalCostPrice).toBeNull()
    expect(view.costMissingLines).toBe(2)
  })

  it('a plan with no lines: nulls and zero missing', async () => {
    const [view] = await planViews(fakeDb() as never, [plan('empty', [])], NOW)
    expect(view).toMatchObject({ totalWeightKg: null, weightMissingLines: 0, totalCostPrice: null, costMissingLines: 0 })
  })
})

describe('readPlanList — Outbound v2 visual pass (B2): raw status counts and needsYou', () => {
  it('all 18 statuses (0 when none), Σ person statuses = needsYou; the view counts unchanged; an old wizard word is left out', async () => {
    const { default: prisma } = await import('../../db.js')
    const groups = [
      { status: 'DRAFT', _count: { _all: 2 } }, { status: 'WAITING_FOR_CHOICE', _count: { _all: 1 } }, { status: 'FAILED', _count: { _all: 1 } },
      { status: 'PLACING', _count: { _all: 3 } }, { status: 'CLOSED', _count: { _all: 5 } }, { status: 'working', _count: { _all: 9 } },
    ]
    Object.assign(prisma as object, {
      ...fakeDb(),
      fbaInboundPlanV2: { findMany: vi.fn(async () => []), groupBy: vi.fn(async () => groups) },
    })
    const { readPlanList } = await import('./read.service.js')
    const { FBA_PLAN_STATUSES } = await import('@nexus/shared/fba-send')
    const answer = await readPlanList({} as never)
    expect(Object.keys(answer.statusCounts!)).toEqual([...FBA_PLAN_STATUSES])
    expect(answer.statusCounts).toMatchObject({ DRAFT: 2, WAITING_FOR_CHOICE: 1, FAILED: 1, PLACING: 3, CLOSED: 5, READY_TO_SHIP: 0, CANCELLED: 0 })
    expect(Object.values(answer.statusCounts!).reduce((a, b) => a + b, 0)).toBe(12)
    expect(answer.needsYou).toBe(4)
    expect(Object.values(answer.counts).reduce((a, b) => a + b, 0)).toBe(12)
  })
})
