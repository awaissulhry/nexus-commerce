/**
 * Replenishment rules engine, PR 1: Auto-approve no longer blocks Auto-generate PO.
 * `create_po_from_recommendation` accepts a recommendation an automation rule marked
 * ACTED (no PO yet), refuses one a person acted on or that already has a PO, and sets
 * resultingPoId in the same transaction, so a second run cannot draft a second PO.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  rec: null as Record<string, unknown> | null,
  rule: { productId: 'p1', preferredSupplierId: 's1', isManufactured: false } as Record<string, unknown> | null,
  earlierPos: 0,
  claimCount: 1,
  currency: 'EUR',
  claims: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
  created: [] as Array<Record<string, unknown>>,
}))

vi.mock('../db.js', () => {
  const tx = {
    replenishmentRecommendation: {
      updateMany: vi.fn(async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { db.claims.push(args); return { count: db.claimCount } }),
    },
  }
  return {
    default: {
      replenishmentRecommendation: { findUnique: vi.fn(async () => db.rec) },
      replenishmentRule: { findMany: vi.fn(async () => (db.rule ? [db.rule] : [])) },
      supplier: { findUnique: vi.fn(async () => ({ id: 's1', name: 'Supplier 1', defaultCurrency: 'EUR' })) },
      purchaseOrder: { count: vi.fn(async () => db.earlierPos) },
      $transaction: vi.fn(async (work: (t: typeof tx) => Promise<unknown>) => work(tx)),
    },
  }
})

const published = vi.hoisted(() => [] as Array<{ type: string; poId: string; poNumber: string }>)
vi.mock('./po-events.service.js', () => ({ publishPoEvent: vi.fn((e: { type: string; poId: string; poNumber: string }) => { published.push(e) }) }))

vi.mock('./buying/make-order.js', async () => {
  const { publishPoEvent } = await import('./po-events.service.js')
  return {
    // The one way to make an order has its own tests (buying/make-order.vitest.test.ts); here: what the rule asks of it.
    makeOrder: vi.fn(async (input: Record<string, unknown>) => { db.created.push(input); return { order: { id: 'po-1', poNumber: 'PO-261224-TEST' }, made: true } }),
    announceOrder: (o: { id: string; poNumber: string }) => publishPoEvent({ type: 'po.created', poId: o.id, poNumber: o.poNumber, ts: Date.now() }),
  }
})
vi.mock('./supply/draft-line-costs.service.js', () => ({ draftLineCosts: vi.fn(async () => ({ currencyCode: db.currency, costOf: () => 1000 })) }))
vi.mock('./buying/approval-limit.js', () => ({ euroCentsOf: vi.fn(async (_db: unknown, cents: number, currency: string) => (currency === 'EUR' ? cents : currency === 'USD' ? cents / 1.25 : null)) }))

import { ACTION_HANDLERS } from './automation-rule.service.js'

const run = (dryRun = false) =>
  ACTION_HANDLERS.create_po_from_recommendation({ type: 'create_po_from_recommendation' }, { recommendation: { id: 'rec-1' } }, { dryRun, ruleId: 'rule-po' })

const baseRec = {
  id: 'rec-1', productId: 'p1', sku: 'SKU-1', reorderQuantity: 5, unitCostCents: 1000, landedCostPerUnitCents: null,
}

beforeEach(() => {
  db.rec = null
  db.rule = { productId: 'p1', preferredSupplierId: 's1', isManufactured: false }
  db.earlierPos = 0
  db.claimCount = 1
  db.currency = 'EUR'
  db.claims.length = 0
  db.created.length = 0
  published.length = 0
})

describe('create_po_from_recommendation after Auto-approve', () => {
  it('drafts a PO for a rec Auto-approve marked ACTED, and only attaches the PO', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: null }
    const r = await run()
    expect(r.ok).toBe(true)
    expect(db.created[0]).toMatchObject({ source: 'RULE', supplierId: 's1', lines: [{ productId: 'p1', quantity: 5, unitCostCents: 1000 }] })
    expect(db.claims[0]).toEqual({
      where: { id: 'rec-1', status: 'ACTED', actedByUserId: { startsWith: 'automation:' }, resultingPoId: null },
      data: { resultingPoId: 'po-1' },
    })
  })

  it('an ACTIVE rec becomes ACTED with resultingPoId in the same transaction', async () => {
    db.rec = { ...baseRec, status: 'ACTIVE', actedByUserId: null, resultingPoId: null }
    const r = await run()
    expect(r.ok).toBe(true)
    expect(db.claims[0].where).toEqual({ id: 'rec-1', status: 'ACTIVE' })
    expect(db.claims[0].data).toMatchObject({ status: 'ACTED', actedByUserId: 'automation:rule-po', resultingPoId: 'po-1' })
  })

  it('RP-5e: the PO gets the standard PO-YYMMDD-XXXX number and po.created is published after the commit', async () => {
    db.rec = { ...baseRec, status: 'ACTIVE', actedByUserId: null, resultingPoId: null }
    const r = await run()
    expect(r.ok).toBe(true)
    const poNumber = 'PO-261224-TEST'
    expect(r.output).toMatchObject({ purchaseOrderId: 'po-1', purchaseOrderNumber: poNumber })
    expect(published).toEqual([expect.objectContaining({ type: 'po.created', poId: 'po-1', poNumber })])
  })

  it('RP-5e: no po.created when the transaction rolls back or in a dry run', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: null }
    db.claimCount = 0
    await expect(run()).rejects.toThrow(/changed during action/)
    db.claimCount = 1
    await run(true)
    expect(published).toHaveLength(0)
  })

  it('the price is what the supplier gets, never the landed cost; its worth is in euro', async () => {
    db.currency = 'USD'
    db.rec = { ...baseRec, landedCostPerUnitCents: 1900, status: 'ACTIVE', actedByUserId: null, resultingPoId: null }
    const r = await run()
    expect(db.created[0]).toMatchObject({ currencyCode: 'USD', lines: [{ unitCostCents: 1000 }] })
    expect(r).toMatchObject({ ok: true, estimatedValueCentsEur: 4000 })
  })

  it('no rate for the currency: the worth is not known, so the rule makes no order', async () => {
    db.currency = 'CNY'
    db.rec = { ...baseRec, status: 'ACTIVE', actedByUserId: null, resultingPoId: null }
    expect(await run()).toMatchObject({ ok: false, error: expect.stringContaining('CNY') })
    expect(db.created).toHaveLength(0)
  })

  it('refuses a rec a person acted on', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'user-42', resultingPoId: null }
    const r = await run()
    expect(r.ok).toBe(false)
    expect(db.created).toHaveLength(0)
  })

  it('refuses a rec that already has a PO', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: 'po-0' }
    const r = await run()
    expect(r.ok).toBe(false)
    expect(r.error).toContain('po-0')
    expect(db.created).toHaveLength(0)
  })

  it('refuses when an earlier automation PO already names the rec', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: null }
    db.earlierPos = 1
    const r = await run()
    expect(r.ok).toBe(false)
    expect(db.created).toHaveLength(0)
  })

  it('a concurrent run that claimed first rolls this one back', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: null }
    db.claimCount = 0
    await expect(run()).rejects.toThrow(/changed during action/)
  })

  it('a dry run writes nothing', async () => {
    db.rec = { ...baseRec, status: 'ACTED', actedByUserId: 'automation:rule-approve', resultingPoId: null }
    const r = await run(true)
    expect(r.ok).toBe(true)
    expect(db.created).toHaveLength(0)
    expect(db.claims).toHaveLength(0)
  })

  it('still refuses without a preferred supplier on the ReplenishmentRule', async () => {
    db.rec = { ...baseRec, status: 'ACTIVE', actedByUserId: null, resultingPoId: null }
    db.rule = null
    const r = await run()
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/preferredSupplierId/)
  })
})
