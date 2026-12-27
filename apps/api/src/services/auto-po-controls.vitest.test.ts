/**
 * ISR v2 RP-3c / RP-3d — the auto-PO dry run explains itself per supplier, the switch stays off, and the status read
 * names the switch and the ceilings.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - NEXUS_ENABLE_AUTO_PO_CRON=0 → a real run refuses (AUTO_PO_OFF) before it writes anything, run log included.
 *     A dry run still previews.
 *   - The dry run returns per supplier: the PO it would make, every line's decision and skip reason; the old
 *     counters stay as they were.
 *   - The status controls report the flag as the scheduler and this process read it, and the ceilings; read only.
 *
 * Prisma is mocked. Every id is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  runLogCreates: 0,
  poCreates: 0,
  poData: [] as Array<Record<string, any>>,
  recs: [] as Array<Record<string, unknown>>,
  rules: [] as Array<{ productId: string; autoTriggerEnabled: boolean }>,
  suppliers: [] as Array<Record<string, unknown>>,
  draftLines: [] as Array<{ productId: string | null; sku: string; quantityOrdered: number; purchaseOrder: { id: string; poNumber: string; status: string; supplierId: string | null } }>,
  offers: [] as Array<{ productId: string; supplierId: string; moq: number | null; casePack: number | null }>,
  pooled: new Set<string>(),
}))

vi.mock('../db.js', () => ({
  default: {
    autoPoRunLog: {
      create: vi.fn(async () => { state.runLogCreates++; return { id: 'run-1' } }),
      update: vi.fn(async () => ({})),
      findFirst: vi.fn(async () => null),
    },
    replenishmentRecommendation: { findMany: vi.fn(async () => state.recs) },
    replenishmentRule: { findMany: vi.fn(async () => state.rules) },
    supplier: {
      findMany: vi.fn(async (args: { where: { id?: { in: string[] }; autoTriggerEnabled?: boolean } }) =>
        state.suppliers.filter((s) => (args.where.id ? args.where.id.in.includes(s.id as string) : true)
          && (args.where.autoTriggerEnabled === undefined || s.autoTriggerEnabled === args.where.autoTriggerEnabled))),
    },
    purchaseOrderItem: { findMany: vi.fn(async () => state.draftLines) },
    supplierProduct: { findMany: vi.fn(async () => state.offers) },
    // No purchaseOrder here: a sweep that changed an existing PO would throw.
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({ replenishmentRecommendation: { updateMany: vi.fn(async (a: { where: { id: { in: string[] } } }) => ({ count: a.where.id.in.length })) } })),
  },
}))
vi.mock('./buying/make-order.js', () => ({
  // The one way to make an order has its own tests (buying/make-order.vitest.test.ts); here: what the robot asks of it.
  makeOrder: vi.fn(async (input: { lines: Array<{ sku: string; quantity: number; unitCostCents: number }> }) => {
    state.poCreates++; state.poData.push(input)
    return { order: { id: 'po-1', poNumber: 'PO-1', totalCents: input.lines.reduce((n, l) => n + l.quantity * l.unitCostCents, 0) }, made: true }
  }),
  announceOrder: vi.fn(),
}))
vi.mock('./replenishment/suggestions.service.js', () => ({
  recomputeStoredRecommendations: vi.fn(async () => ({ products: 4, stored: 4 })),
}))
vi.mock('./stock-pool/pool-demand.js', () => ({
  pooledProductIds: vi.fn(async (_db: unknown, ids: string[]) => ({ ids: new Set(ids.filter((id) => state.pooled.has(id))), lenders: ['Lender'] })),
}))
vi.mock('./replenishment-recommendation.service.js', () => ({ attachPoToRecommendation: vi.fn(async () => ({})) }))

import {
  AutoPoSwitchOffError, DEFAULT_COST_CEILING_CENTS_PER_PO, DEFAULT_QTY_CEILING_PER_PO, readAutoPoControls, runAutoPoSweep,
} from './auto-po.service.js'

const rec = (id: string, supplier: string, qty: number, cost: number) => ({
  id: `rec-${id}`, productId: `p-${id}`, sku: `SKU-${id}`, reorderQuantity: qty, unitCostCents: cost,
  unitCostCurrency: 'EUR', fxRateUsed: null, preferredSupplierId: supplier, isManufactured: false,
})
const supplier = (id: string, optedIn: boolean, maxQty: number | null = null, maxCost: number | null = null) => ({
  id, name: `Supplier ${id}`, autoTriggerEnabled: optedIn, autoTriggerMaxQtyPerPo: maxQty,
  autoTriggerMaxCostCentsPerPo: maxCost, autoTriggerEventPrep: false, defaultCurrency: 'EUR',
})

const draftLine = (id: string, quantityOrdered: number, supplierId: string | null) => ({
  productId: `p-${id}`, sku: `SKU-${id}`, quantityOrdered, purchaseOrder: { id: `draft-${id}`, poNumber: `PO-${id}`, status: 'DRAFT', supplierId },
})

const savedFlag = process.env.NEXUS_ENABLE_AUTO_PO_CRON
beforeEach(() => {
  state.runLogCreates = 0
  state.poCreates = 0
  state.poData = []
  state.offers = []
  state.recs = []
  state.rules = []
  state.suppliers = []
  state.draftLines = []
  state.pooled = new Set()
})
afterEach(() => {
  // Restore exactly what the test process had; this file never sets the flag for anything but itself.
  if (savedFlag === undefined) delete process.env.NEXUS_ENABLE_AUTO_PO_CRON
  else process.env.NEXUS_ENABLE_AUTO_PO_CRON = savedFlag
})

describe('RP-3 — switch off: the run refuses', () => {
  it('🔴 NEXUS_ENABLE_AUTO_PO_CRON=0 → a real run (cron or manual) throws AUTO_PO_OFF and writes nothing', async () => {
    process.env.NEXUS_ENABLE_AUTO_PO_CRON = '0'
    state.recs = [rec('a', 'sup-on', 10, 100)]
    state.suppliers = [supplier('sup-on', true)]
    for (const triggeredBy of ['manual', 'cron'] as const) {
      const err = await runAutoPoSweep({ triggeredBy, dryRun: false }).catch((e) => e)
      expect(err).toBeInstanceOf(AutoPoSwitchOffError)
      expect(err).toMatchObject({ code: 'AUTO_PO_OFF', statusCode: 409 })
    }
    expect(state.runLogCreates).toBe(0)
    expect(state.poCreates).toBe(0)
  })

  it('with the switch off a dry run still previews, and makes no PO', async () => {
    process.env.NEXUS_ENABLE_AUTO_PO_CRON = '0'
    state.recs = [rec('a', 'sup-on', 10, 100)]
    state.suppliers = [supplier('sup-on', true)]
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: true })
    expect(r.dryRun).toBe(true)
    expect(r.posCreated).toBe(1)
    expect(state.poCreates).toBe(0)
  })
})

describe('RP-3c — the dry run, per supplier', () => {
  it('🔴 names the PO it would make, each line decision and each skip reason; old counters unchanged', async () => {
    state.recs = [
      rec('a', 'sup-on', 10, 100), // ordered
      rec('b', 'sup-on', 5, 200), // ordered
      rec('c', 'sup-on', 3, 100), // per-product opt-out
      rec('d', 'sup-on', 2, 100), // draft PO exists
      rec('e', 'sup-on', 1, 100), // shared stock
      rec('f', 'sup-off', 4, 100), // supplier not opted in
      rec('g', 'sup-cap', 50, 100), // over the supplier's own qty ceiling
    ]
    state.rules = [{ productId: 'p-c', autoTriggerEnabled: false }]
    state.draftLines = [draftLine('d', 2, 'sup-on')]
    state.pooled = new Set(['p-e'])
    state.suppliers = [supplier('sup-on', true), supplier('sup-off', false), supplier('sup-cap', true, 20, null)]

    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: true })

    // Old fields, as before.
    expect(r).toMatchObject({
      runLogId: 'run-1', triggeredBy: 'manual', dryRun: true, eligibleCount: 7, posCreated: 1, totalUnitsCreated: 15,
      totalCostCentsCreated: 2000, declinedNoOptIn: 1, declinedQtyCeiling: 1, declinedCostCeiling: 0,
      declinedPerProductOptOut: 1, errorCount: 0, createdPoIds: [],
    })
    expect(state.poCreates).toBe(0)
    expect(r.notes.some((n) => n.includes('would create PO'))).toBe(true)

    const by = Object.fromEntries(r.suppliers.map((s) => [s.supplierId, s]))
    expect(Object.keys(by).sort()).toEqual(['sup-cap', 'sup-off', 'sup-on'])

    expect(by['sup-on']).toMatchObject({
      supplierName: 'Supplier sup-on', optedIn: true, decision: 'WOULD_CREATE', declineReason: null,
      ceilings: { maxQtyPerPo: DEFAULT_QTY_CEILING_PER_PO, maxQtySource: 'default', maxCostCentsEurPerPo: DEFAULT_COST_CEILING_CENTS_PER_PO, maxCostSource: 'default' },
      po: { id: null, status: 'DRAFT', lines: 2, totalQty: 15, totalCostCents: 2000, currencyCode: 'EUR', totalCostCentsEur: 2000 },
    })
    const lines = Object.fromEntries(by['sup-on'].lines.map((l) => [l.sku, [l.decision, l.skipReason]]))
    expect(lines).toEqual({
      'SKU-a': ['ORDER', null], 'SKU-b': ['ORDER', null],
      'SKU-c': ['SKIP', 'PER_PRODUCT_OPT_OUT'], 'SKU-d': ['SKIP', 'DRAFT_PO_EXISTS'], 'SKU-e': ['SKIP', 'SHARED_STOCK'],
    })
    expect(by['sup-on'].lines.find((l) => l.sku === 'SKU-a')).toEqual({
      recommendationId: 'rec-a', productId: 'p-a', sku: 'SKU-a', quantity: 10, unitCostCents: 100, currency: 'EUR', decision: 'ORDER', skipReason: null,
    })

    expect(by['sup-off']).toMatchObject({ optedIn: false, decision: 'DECLINED', declineReason: 'NO_SUPPLIER_OPT_IN', po: null })
    expect(by['sup-off'].lines).toMatchObject([{ sku: 'SKU-f', decision: 'SKIP', skipReason: 'NO_SUPPLIER_OPT_IN' }])

    expect(by['sup-cap']).toMatchObject({
      optedIn: true, decision: 'DECLINED', declineReason: 'QTY_CEILING_EXCEEDED', po: null,
      ceilings: { maxQtyPerPo: 20, maxQtySource: 'supplier' },
    })
    expect(by['sup-cap'].lines).toMatchObject([{ sku: 'SKU-g', decision: 'SKIP', skipReason: 'QTY_CEILING_EXCEEDED' }])
  })

  it('🔴 a draft too small for the need: only the rest is ordered, on a new draft; the draft itself is never changed', async () => {
    process.env.NEXUS_ENABLE_AUTO_PO_CRON = '1'
    state.recs = [rec('small', 'sup-on', 22, 100), rec('nosup', 'sup-on', 22, 100), rec('full', 'sup-on', 22, 100), rec('case', 'sup-on', 24, 100)]
    state.suppliers = [supplier('sup-on', true)]
    // One line of 1 unit; the live case (1 unit on a draft without a supplier); a covering draft; a case pack of 12.
    state.draftLines = [draftLine('small', 1, 'sup-on'), draftLine('nosup', 1, null), draftLine('full', 20, 'sup-on'), draftLine('case', 1, 'sup-on')]
    state.offers = [{ productId: 'p-case', supplierId: 'sup-on', moq: 1, casePack: 12 }]

    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: false })

    expect(state.poData).toHaveLength(1)
    expect(state.poData[0]!.lines.map((i: { sku: string; quantity: number }) => [i.sku, i.quantity])).toEqual([['SKU-small', 21], ['SKU-nosup', 22], ['SKU-case', 24]])
    expect(state.poData[0]).toMatchObject({ source: 'ROBOT', supplierId: 'sup-on', currencyCode: 'EUR' })
    expect(r.suppliers[0]!.po).toMatchObject({ totalCostCents: 6700 })
    expect(r.totalUnitsCreated).toBe(67)
    expect(r.suppliers[0]!.lines.filter((l) => l.decision === 'SKIP').map((l) => [l.sku, l.skipReason])).toEqual([['SKU-full', 'DRAFT_PO_EXISTS']])
    expect(r.notes.some((n) => n.includes('SKU-small: 21 of 22'))).toBe(true)
  })

  it('a supplier whose every line was skipped early is still listed, with nothing to order', async () => {
    state.recs = [rec('c', 'sup-on', 3, 100)]
    state.rules = [{ productId: 'p-c', autoTriggerEnabled: false }]
    state.suppliers = [supplier('sup-on', true)]
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: true })
    expect(r.suppliers).toMatchObject([{ supplierId: 'sup-on', decision: 'NOTHING_TO_ORDER', po: null, lines: [{ skipReason: 'PER_PRODUCT_OPT_OUT' }] }])
  })

  it('no eligible recommendation → empty detail, the shape still there', async () => {
    const r = await runAutoPoSweep({ triggeredBy: 'manual', dryRun: true })
    expect(r).toMatchObject({ eligibleCount: 0, suppliers: [], notes: [expect.stringContaining('recomputed')] })
  })
})

describe('RP-3d — the status read names the switch and the ceilings', () => {
  const live = (flags: Record<string, string> | null) => ({
    redisUnavailable: null,
    snapshots: flags ? [{ role: 'scheduler', publishedAt: '2026-12-14T08:00:00.000Z', sections: { flags } }] : [],
  }) as never

  it('🔴 scheduler publishes 0 → cronOn false; read only (writable false); opted-in suppliers with their ceilings', async () => {
    process.env.NEXUS_ENABLE_AUTO_PO_CRON = '0'
    state.suppliers = [supplier('sup-on', true, 30, null), supplier('sup-off', false)]
    const c = await readAutoPoControls(live({ NEXUS_ENABLE_AUTO_PO_CRON: '0' }))
    expect(c.env).toMatchObject({
      flag: 'NEXUS_ENABLE_AUTO_PO_CRON', cronOn: false, scheduler: { value: '0', on: false },
      apiProcess: { value: '0', on: false }, writable: false,
    })
    expect(c.ceilings).toMatchObject({
      defaultQtyPerPo: DEFAULT_QTY_CEILING_PER_PO, defaultCostCentsEurPerPo: DEFAULT_COST_CEILING_CENTS_PER_PO,
      optedInSuppliers: [{ supplierId: 'sup-on', maxQtyPerPo: 30, maxQtySource: 'supplier', maxCostCentsEurPerPo: DEFAULT_COST_CEILING_CENTS_PER_PO, maxCostSource: 'default', eventPrep: false }],
    })
  })

  it('no scheduler snapshot → cronOn null, with the reason it is unknown', async () => {
    const c = await readAutoPoControls(live(null))
    expect(c.env.cronOn).toBeNull()
    expect(c.env.scheduler).toMatchObject({ value: null, on: null })
    expect((c.env.scheduler as { unknown?: unknown }).unknown).toBeTruthy()
  })
})
