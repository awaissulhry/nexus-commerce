/**
 * Replenishment rules engine, PR 2 — the `create_po` rule action makes a DRAFT purchase order and nothing more.
 *
 * The database client is an in-memory fake (`../../db.js` mocked): one recommendation, its rule, the supplier offers,
 * the POs it makes. The real pieces run on it: `draftOrdersOf`, `draftLineCosts`, `rankSuppliers`,
 * `attachPoToRecommendation`, `generatePoNumber`. The PO workflow (the only place a PO is sent) is mocked to prove it
 * is never called. The race between two runs at once is covered by the claim's WHERE (status + resultingPoId null),
 * which the fake applies the way PostgreSQL re-checks it after the first commit.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Rec = { id: string; productId: string; sku: string; status: string; reorderQuantity: number; resultingPoId: string | null; actedByUserId: string | null }
type Po = { id: string; poNumber: string; status: string; supplierId: string | null; totalCents: number; currencyCode: string; createdBy: string; items: Array<{ productId: string; sku: string; quantityOrdered: number; unitCostCents: number }> }

const s = vi.hoisted(() => ({
  rec: null as unknown as Rec,
  rule: { preferredSupplierId: 'sup-pref', isManufactured: false } as { preferredSupplierId: string | null; isManufactured: boolean } | null,
  offers: [] as Array<{ supplierId: string; productId: string; costCents: number | null; currencyCode: string; moq: number; casePack: number | null; leadTimeDaysOverride: number | null; supplier: { id: string; name: string; leadTimeDays: number; leadTimeStdDevDays: null; leadTimeSampleCount: number; paymentTerms: null; isActive: boolean } }>,
  pos: [] as Po[],
  published: [] as Array<{ type: string; poId: string; poNumber: string }>,
  poUpdates: 0,
}))

vi.mock('../../db.js', () => {
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => row[k] === v)
  const db: Record<string, unknown> = {
    replenishmentRecommendation: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (s.rec.id === where.id ? { ...s.rec } : null)),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Rec> }) => {
        if (!matches(s.rec as unknown as Record<string, unknown>, where)) return { count: 0 }
        Object.assign(s.rec, data)
        return { count: 1 }
      }),
      update: vi.fn(async ({ data }: { data: Partial<Rec> }) => { Object.assign(s.rec, data); return s.rec }),
    },
    replenishmentRule: { findUnique: vi.fn(async () => s.rule) },
    purchaseOrderItem: {
      findMany: vi.fn(async () =>
        s.pos.filter((p) => ['DRAFT', 'REVIEW'].includes(p.status)).flatMap((p) => p.items.map((i) => ({
          productId: i.productId, sku: i.sku, quantityOrdered: i.quantityOrdered,
          purchaseOrder: { id: p.id, poNumber: p.poNumber, status: p.status, supplierId: p.supplierId },
        })))),
    },
    supplier: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Supplier', isActive: true, leadTimeDays: 14, defaultCurrency: 'EUR' })) },
    supplierProduct: {
      findMany: vi.fn(async ({ where }: { where: { supplierId?: string } }) =>
        where.supplierId ? s.offers.filter((o) => o.supplierId === where.supplierId) : s.offers),
    },
    product: { findMany: vi.fn(async () => [{ id: 'p1', sku: 'SKU-1', costPrice: 9.99 }]) },
    warehouse: { findFirst: vi.fn(async () => ({ id: 'wh-main' })) },
    purchaseOrder: {
      findFirst: vi.fn(async () => null), // the new order's number is free
      create: vi.fn(async ({ data }: { data: Omit<Po, 'id' | 'items'> & { items: { create: Po['items'] } } }) => {
        const po: Po = { ...data, id: `po-${s.pos.length + 1}`, items: data.items.create }
        s.pos.push(po)
        return { id: po.id, poNumber: po.poNumber }
      }),
      update: vi.fn(async () => { s.poUpdates++ }),
      updateMany: vi.fn(async () => { s.poUpdates++ }),
    },
  }
  // A failed transaction rolls back the PO it created.
  db.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const before = s.pos.length
    const recBefore = { ...s.rec }
    try { return await fn(db) } catch (e) { s.pos.length = before; s.rec = recBefore; throw e }
  })
  return { default: db }
})

vi.mock('../po-events.service.js', () => ({ publishPoEvent: vi.fn((e: { type: string; poId: string; poNumber: string }) => { s.published.push(e) }) }))
vi.mock('../po-workflow.service.js', () => ({ transitionPo: vi.fn(), nextStatus: vi.fn(), getPoAuditTrail: vi.fn() }))
vi.mock('./suggestions.service.js', () => ({ recomputeStoredRecommendations: vi.fn() }))

import { createPoAction } from './automation-create-po.service.js'
import { ACTION_HANDLERS } from '../automation-rule.service.js'
import { OPS_DOMAIN_SPECS } from '../automation/ops-rule-save.service.js'
import * as workflow from '../po-workflow.service.js'

const offer = (supplierId: string, leadTimeDays: number, costCents: number) => ({
  supplierId, productId: 'p1', costCents, currencyCode: 'EUR', moq: 1, casePack: null, leadTimeDaysOverride: null,
  supplier: { id: supplierId, name: supplierId, leadTimeDays, leadTimeStdDevDays: null, leadTimeSampleCount: 0, paymentTerms: null, isActive: true },
})
const ctx = { recommendation: { id: 'rec-1' } }
const live = { dryRun: false, ruleId: 'rule-1' }
const action = { type: 'create_po' }

beforeEach(() => {
  s.rec = { id: 'rec-1', productId: 'p1', sku: 'SKU-1', status: 'ACTIVE', reorderQuantity: 10, resultingPoId: null, actedByUserId: null }
  s.rule = { preferredSupplierId: 'sup-pref', isManufactured: false }
  s.offers = [offer('sup-pref', 30, 1200), offer('sup-fast', 5, 1500), offer('sup-mid', 12, 900)]
  s.pos = []
  s.published = []
  s.poUpdates = 0
  vi.clearAllMocks()
})

describe('create_po — registration', () => {
  it('is an action the engine knows and a replenishment rule may save', () => {
    expect(typeof ACTION_HANDLERS.create_po).toBe('function')
    expect(OPS_DOMAIN_SPECS.replenishment.actions).toContain('create_po')
  })

  it('the registered handler runs this action (dry run: no write)', async () => {
    const r = await ACTION_HANDLERS.create_po(action, ctx, { dryRun: true, ruleId: 'rule-1' })
    expect(r.ok).toBe(true)
    expect(s.pos).toHaveLength(0)
  })
})

describe('create_po — makes one DRAFT and never sends', () => {
  it('creates a DRAFT PO at the supplier unit cost, standard PO number, linked to the recommendation', async () => {
    const r = await createPoAction(action, ctx, live)
    expect(r.ok).toBe(true)
    expect(s.pos).toHaveLength(1)
    const po = s.pos[0]!
    expect(po.status).toBe('DRAFT')
    expect(po.poNumber).toMatch(/^PO-\d{6}-[A-Z0-9]{1,4}$/)
    expect(po.supplierId).toBe('sup-pref')
    expect(po.items).toEqual([expect.objectContaining({ productId: 'p1', sku: 'SKU-1', quantityOrdered: 10, unitCostCents: 1200 })])
    expect(po.totalCents).toBe(12_000)
    expect(po.createdBy).toBe('automation:rule-1')
    expect(r.estimatedValueCentsEur).toBe(12_000)
    expect(s.rec).toMatchObject({ status: 'ACTED', resultingPoId: po.id, actedByUserId: 'automation:rule-1' })
  })

  it('publishes po.created for the new PO', async () => {
    await createPoAction(action, ctx, live)
    expect(s.published).toEqual([expect.objectContaining({ type: 'po.created', poId: 'po-1', poNumber: s.pos[0]!.poNumber })])
  })

  it('never submits, approves or sends: no workflow transition, no PO update', async () => {
    await createPoAction(action, ctx, live)
    expect(workflow.transitionPo).not.toHaveBeenCalled()
    expect(s.poUpdates).toBe(0)
    expect(s.pos.every((p) => p.status === 'DRAFT')).toBe(true)
  })

  it('a dry run writes nothing and says what it would draft', async () => {
    const r = await createPoAction(action, ctx, { dryRun: true, ruleId: 'rule-1' })
    expect(r).toMatchObject({ ok: true, estimatedValueCentsEur: 12_000, output: { dryRun: true, wouldCreateDraftPo: { supplierId: 'sup-pref', quantity: 10, unitCostCents: 1200 } } })
    expect(s.pos).toHaveLength(0)
    expect(s.published).toHaveLength(0)
    expect(s.rec.status).toBe('ACTIVE')
  })

  it("supplierStrategy 'fastest' drafts with the shortest lead time", async () => {
    await createPoAction({ type: 'create_po', supplierStrategy: 'fastest' }, ctx, live)
    expect(s.pos[0]).toMatchObject({ supplierId: 'sup-fast', totalCents: 15_000 })
  })

  it("🔴 supplierStrategy 'cheapest' drafts at the lowest known price, not at the preferred supplier", async () => {
    s.offers.push(offer('sup-no-price', 1, 0), { ...offer('sup-same', 9, 900) })
    const dry = await createPoAction({ type: 'create_po', supplierStrategy: 'cheapest' }, ctx, { ...live, dryRun: true })
    // How many were compared, never the amount: the test of a rule shows it to people who may not see costs.
    expect(dry).toMatchObject({ output: { wouldCreateDraftPo: { supplierId: 'sup-same', supplierChoice: 'cheapest of 4 with a known price' } } })
    await createPoAction({ type: 'create_po', supplierStrategy: 'cheapest' }, ctx, live)
    expect(s.pos[0]).toMatchObject({ supplierId: 'sup-same', totalCents: 9_000 })
  })

  it("'cheapest' when nobody's price is known: the preferred supplier, and it says why", async () => {
    s.offers = [offer('sup-pref', 30, 0), offer('sup-fast', 5, 0)]
    expect(await createPoAction({ type: 'create_po', supplierStrategy: 'cheapest' }, ctx, { ...live, dryRun: true })).toMatchObject({ output: { wouldCreateDraftPo: { supplierId: 'sup-pref', supplierChoice: 'preferred supplier: no supplier has a known price' } } })
    s.rule = { preferredSupplierId: null, isManufactured: false }
    expect(await createPoAction({ type: 'create_po', supplierStrategy: 'cheapest' }, ctx, live)).toMatchObject({ ok: false, error: expect.stringContaining('No supplier') })
  })
})

describe('create_po — no second draft', () => {
  it('the same rule run twice makes one draft', async () => {
    const first = await createPoAction(action, ctx, live)
    const second = await createPoAction(action, ctx, live)
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: true, output: { skipped: true, reason: 'RECOMMENDATION_HAS_PO' } })
    expect(s.pos).toHaveLength(1)
    expect(s.published).toHaveLength(1)
  })

  const oldDraft = (units: number, supplierId: string | null, status = 'REVIEW'): Po =>
    ({ id: 'po-old', poNumber: 'PO-OLD', status, supplierId, totalCents: 0, currencyCode: 'EUR', createdBy: 'u', items: [{ productId: 'p1', sku: 'SKU-1', quantityOrdered: units, unitCostCents: 0 }] })

  it('skips a product whose draft PO (from anywhere) covers the need', async () => {
    s.pos.push(oldDraft(9, 'x'))
    const r = await createPoAction(action, ctx, live)
    expect(r).toMatchObject({ ok: true, output: { skipped: true, reason: 'PRODUCT_HAS_DRAFT_PO' } })
    expect(s.pos).toHaveLength(1)
    expect(s.rec.status).toBe('ACTIVE')
  })

  it("a person's draft of 1 for a need of 22 stays as it is; the rule drafts the other 21", async () => {
    s.rec.reorderQuantity = 22
    s.pos.push(oldDraft(1, 'sup-pref', 'DRAFT'))
    const r = await createPoAction(action, ctx, live)
    expect(r.ok).toBe(true)
    expect(s.pos).toHaveLength(2)
    expect(s.pos[0]).toEqual(oldDraft(1, 'sup-pref', 'DRAFT'))
    expect(s.pos[1]).toMatchObject({ supplierId: 'sup-pref', totalCents: 21 * 1200, items: [expect.objectContaining({ quantityOrdered: 21 })] })
    expect(s.poUpdates).toBe(0)
  })

  it("the rest keeps the supplier's minimum; a draft with no supplier holds nothing", async () => {
    s.rec.reorderQuantity = 22
    s.offers[0]!.moq = 30
    s.pos.push(oldDraft(1, 'sup-pref'))
    expect(await createPoAction(action, ctx, { dryRun: true, ruleId: 'rule-1' })).toMatchObject({ output: { wouldCreateDraftPo: { quantity: 30 } } })
    s.pos = [oldDraft(1, null)]
    expect(await createPoAction(action, ctx, { dryRun: true, ruleId: 'rule-1' })).toMatchObject({ output: { wouldCreateDraftPo: { quantity: 22 } } })
  })

  it('a run that loses the claim (another run took the recommendation) rolls its PO back', async () => {
    // The other run committed between our read and our claim.
    const db = (await import('../../db.js')).default as unknown as { replenishmentRecommendation: { findUnique: ReturnType<typeof vi.fn> } }
    db.replenishmentRecommendation.findUnique.mockImplementationOnce(async () => {
      const seen = { ...s.rec }
      Object.assign(s.rec, { status: 'ACTED', resultingPoId: 'po-other', actedByUserId: 'automation:rule-2' })
      return seen
    })
    const r = await createPoAction(action, ctx, live)
    expect(r).toMatchObject({ ok: true, output: { skipped: true, reason: 'RECOMMENDATION_CLAIMED' } })
    expect(s.pos).toHaveLength(0)
    expect(s.published).toHaveLength(0)
  })

  it('drafts for a recommendation another rule (Auto-approve) marked, keeping who approved it', async () => {
    Object.assign(s.rec, { status: 'ACTED', actedByUserId: 'automation:auto-approve' })
    const r = await createPoAction(action, ctx, live)
    expect(r.ok).toBe(true)
    expect(s.rec).toMatchObject({ resultingPoId: 'po-1', actedByUserId: 'automation:auto-approve' })
  })

  it('leaves a recommendation a person acted on alone', async () => {
    Object.assign(s.rec, { status: 'ACTED', actedByUserId: 'user-7' })
    const r = await createPoAction(action, ctx, live)
    expect(r.ok).toBe(false)
    expect(s.pos).toHaveLength(0)
  })
})

describe('create_po — the value cap checks the PO itself', () => {
  it('refuses a PO worth more than the cap left, before creating it', async () => {
    const r = await createPoAction(action, ctx, { ...live, valueCapRemainingCentsEur: 11_999 })
    expect(r).toMatchObject({ ok: false, error: 'VALUE_CAP_EXCEEDED' })
    expect(s.pos).toHaveLength(0)
    expect(s.rec.status).toBe('ACTIVE')
  })

  it('a dry run reports the refusal too', async () => {
    const r = await createPoAction(action, ctx, { dryRun: true, ruleId: 'rule-1', valueCapRemainingCentsEur: 100 })
    expect(r).toMatchObject({ ok: false, error: 'VALUE_CAP_EXCEEDED' })
  })

  it('a PO within the cap is drafted', async () => {
    const r = await createPoAction(action, ctx, { ...live, valueCapRemainingCentsEur: 12_000 })
    expect(r.ok).toBe(true)
    expect(s.pos).toHaveLength(1)
  })
})

describe('create_po — refusals', () => {
  it('a manufactured product is refused (work-order path)', async () => {
    s.rule = { preferredSupplierId: 'sup-pref', isManufactured: true }
    expect(await createPoAction(action, ctx, live)).toMatchObject({ ok: false })
    expect(s.pos).toHaveLength(0)
  })

  it('no preferred supplier is refused', async () => {
    s.rule = { preferredSupplierId: null, isManufactured: false }
    expect(await createPoAction(action, ctx, live)).toMatchObject({ ok: false, error: expect.stringContaining('No supplier') })
  })

  it('no recommendation in the context is refused', async () => {
    expect(await createPoAction(action, {}, live)).toMatchObject({ ok: false, error: 'No recommendation.id in context' })
  })
})
