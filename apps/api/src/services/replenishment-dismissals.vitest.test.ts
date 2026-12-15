/**
 * ISR v2 R: who reads a dismissed suggestion as held (heldDismissals: the one rule, decisionStillHolds) and the way back
 * (restoreRecommendations). The Prisma client is a small in-memory table.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown> & { id: string; productId: string; status: string }
const t = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, pos: [] as Array<Record<string, unknown>> }))

vi.mock('../db.js', () => {
  const fits = (row: Record<string, unknown>, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) =>
    v && typeof v === 'object' && 'in' in v ? (v as { in: unknown[] }).in.includes(row[k]) : row[k] === v)
  return {
    default: {
      replenishmentRecommendation: {
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => t.rows.filter((r) => fits(r, where))),
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => t.rows.find((r) => r.id === where.id) ?? null),
        updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: object }) => {
          const hit = t.rows.filter((r) => fits(r, where))
          for (const r of hit) Object.assign(r, data)
          return { count: hit.length }
        }),
      },
      purchaseOrder: { findMany: vi.fn(async () => t.pos) },
      workOrder: { findMany: vi.fn(async () => []) },
    },
  }
})

import { DISMISS_SNOOZE_DAYS, heldDismissals, holdingDecisions, restoreRecommendations } from './replenishment-recommendation.service.js'

const now = new Date('2026-12-15T12:00:00Z')
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000)
const rec = (productId: string, over: Partial<Row> = {}): Row => ({
  id: `rec-${productId}`, productId, status: 'DISMISSED', urgency: 'HIGH', dismissedAt: ago(1), actedAt: null, generatedAt: ago(2),
  resultingPoId: null, resultingWorkOrderId: null, ...over,
})
beforeEach(() => { t.rows = []; t.pos = [] })

describe('heldDismissals', () => {
  it('a dismissed suggestion is held, with the day it ends', async () => {
    t.rows = [rec('a')]
    const held = await heldDismissals([{ productId: 'a', urgency: 'HIGH' }], now)
    expect(held.get('a')).toEqual({ recommendationId: 'rec-a', dismissedAt: ago(1).toISOString(), until: ago(1 - DISMISS_SNOOZE_DAYS).toISOString() })
  })
  it('a SKU that turns more urgent shows again at once', async () => {
    t.rows = [rec('a')]
    expect((await heldDismissals([{ productId: 'a', urgency: 'CRITICAL' }], now)).size).toBe(0)
  })
  it('after the days it shows again', async () => {
    t.rows = [rec('a', { dismissedAt: ago(DISMISS_SNOOZE_DAYS) })]
    expect((await heldDismissals([{ productId: 'a', urgency: 'LOW' }], now)).size).toBe(0)
  })
  it('an open suggestion wins over an older dismissal', async () => {
    t.rows = [rec('a'), rec('a', { id: 'new', status: 'ACTIVE', dismissedAt: null })]
    expect((await heldDismissals([{ productId: 'a', urgency: 'LOW' }], now)).size).toBe(0)
  })
  it('an ordered suggestion (ACTED) is not a dismissal, and stays decided as before', async () => {
    t.rows = [rec('a', { status: 'ACTED', dismissedAt: null, actedAt: ago(1), resultingPoId: 'po' })]
    t.pos = [{ id: 'po', status: 'DRAFT', deletedAt: null }]
    expect((await heldDismissals([{ productId: 'a', urgency: 'HIGH' }], now)).size).toBe(0)
    expect((await holdingDecisions([{ productId: 'a', urgency: 'CRITICAL' }], now)).get('a')).toBe('rec-a')
  })
})

describe('restoreRecommendations', () => {
  it('brings a dismissed suggestion back and clears the dismissal; a second press changes nothing', async () => {
    t.rows = [rec('a', { dismissedReason: 'Seasonal' })]
    expect(await restoreRecommendations(['rec-a', 'rec-a'])).toEqual({ restored: 1, alreadyOpen: 0, failed: [] })
    expect(t.rows[0]).toMatchObject({ status: 'ACTIVE', dismissedAt: null, dismissedReason: null })
    expect(await restoreRecommendations(['rec-a'])).toEqual({ restored: 0, alreadyOpen: 1, failed: [] })
  })
  it('never makes a second open suggestion for a product', async () => {
    t.rows = [rec('a'), rec('a', { id: 'new', status: 'ACTIVE' })]
    expect(await restoreRecommendations(['rec-a'])).toEqual({ restored: 0, alreadyOpen: 1, failed: [] })
    expect(t.rows[0].status).toBe('DISMISSED')
  })
  it('an ordered or unknown one is refused by name, the rest still come back', async () => {
    t.rows = [rec('a'), rec('b', { status: 'ACTED' })]
    const r = await restoreRecommendations(['rec-b', 'nope', 'rec-a'])
    expect(r.restored).toBe(1)
    expect(r.failed.map((f) => f.id)).toEqual(['rec-b', 'nope'])
    expect(t.rows[1].status).toBe('ACTED')
  })
})
