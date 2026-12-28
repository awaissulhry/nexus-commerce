/**
 * ISR v2 RP-1 — the replenishment drafts (`draftPurchaseOrders`, `createWorkOrder`) and the paged product read.
 *
 * The database client is an in-memory fake (`../../db.js` mocked) whose `$transaction` rolls back what the callback
 * wrote when it throws. The real pieces run on it: `draftLineCosts`, `attachPoToRecommendation`, `generatePoNumber`.
 * The race of two requests at once (the per-supplier lock) is proved on a real PostgreSQL in
 * draft-po-postgres.vitest.test.ts; the Idempotency-Key replay by lib/command-idempotency.ts (pinned below).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Item = { id?: string; productId: string | null; sku: string; quantityOrdered: number; unitCostCents: number; lineOrder: number }
type Po = { id: string; poNumber: string; status: string; supplierId: string | null; totalCents: number; currencyCode: string; createdBy: string | null; deletedAt: Date | null; createdAt: Date; version?: number; items: Item[] }
type Rec = { id: string; status: string; resultingPoId: string | null; resultingWorkOrderId: string | null; actedByUserId: string | null }

const s = vi.hoisted(() => ({
  products: [] as Array<{ id: string; sku: string; costPrice: number | null }>,
  rules: [] as Array<{ productId: string; preferredSupplierId: string | null; isManufactured: boolean }>,
  suppliers: [] as Array<{ id: string; name: string; email: string | null; defaultCurrency: string }>,
  pos: [] as Po[],
  workOrders: [] as Array<{ id: string; productId: string; quantity: number }>,
  recs: [] as Rec[],
  published: [] as Array<{ type: string; poId: string }>,
  locks: [] as string[],
  rowLocks: [] as string[],
  failAttach: false,
}))

vi.mock('../../db.js', () => {
  const sel = (po: Po) => ({ id: po.id, poNumber: po.poNumber, supplierId: po.supplierId, _count: { items: po.items.length } })
  const db: Record<string, unknown> = {
    product: {
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] }; OR?: [{ id: { in: string[] } }] } }) => s.products.filter((p) => (where.id ?? where.OR![0].id).in.includes(p.id))),
    },
    replenishmentRule: {
      findMany: vi.fn(async ({ where }: { where: { productId: { in: string[] } } }) => s.rules.filter((r) => where.productId.in.includes(r.productId))),
    },
    supplier: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => s.suppliers.filter((x) => where.id.in.includes(x.id))),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => s.suppliers.find((x) => x.id === where.id) ?? null),
    },
    supplierProduct: { findMany: vi.fn(async () => []) },
    warehouse: { findFirst: vi.fn(async () => ({ id: 'wh-main' })) },
    replenishmentRecommendation: {
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => s.recs.filter((r) => where.id.in.includes(r.id)).map((r) => ({ id: r.id }))),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => s.recs.find((r) => r.id === where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Rec> }) => {
        if (s.failAttach) throw new Error('attach failed')
        const r = s.recs.find((x) => x.id === where.id)
        if (!r) throw Object.assign(new Error('not found'), { code: 'P2025' })
        Object.assign(r, data)
        return r
      }),
    },
    purchaseOrder: {
      findMany: vi.fn(async ({ where }: { where: { supplierId: string; status: string } }) =>
        s.pos.filter((p) => p.supplierId === where.supplierId && p.status === where.status && p.deletedAt == null)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => s.pos.find((p) => p.id === where.id) ?? null),
      findFirst: vi.fn(async () => null), // the new order's number is free
      create: vi.fn(async ({ data }: { data: Omit<Po, 'id' | 'items' | 'deletedAt' | 'createdAt'> & { items: { create: Item[] } } }) => {
        const id = `po-${s.pos.length + 1}`
        const po: Po = { ...data, id, deletedAt: null, createdAt: new Date(), version: 1, items: data.items.create.map((i, n) => ({ ...i, id: `${id}-line-${n}` })) }
        s.pos.push(po)
        return po
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { totalCents: { increment: number }; version?: { increment: number }; items?: { create: Item[] } } }) => {
        const po = s.pos.find((p) => p.id === where.id)!
        po.totalCents += data.totalCents.increment
        po.version = (po.version ?? 1) + (data.version?.increment ?? 0)
        po.items.push(...(data.items?.create ?? []).map((i, n) => ({ ...i, id: `${po.id}-added-${po.items.length + n}` })))
        return sel(po)
      }),
    },
    purchaseOrderItem: {
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { quantityOrdered: { increment: number } } }) => {
        const line = s.pos.flatMap((p) => p.items).find((i) => i.id === where.id)!
        line.quantityOrdered += data.quantityOrdered.increment
        return line
      }),
    },
    workOrder: {
      create: vi.fn(async ({ data }: { data: { productId: string; quantity: number } }) => {
        const wo = { id: `wo-${s.workOrders.length + 1}`, productId: data.productId, quantity: data.quantity }
        s.workOrders.push(wo)
        return wo
      }),
    },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      s.locks.push(String(values[0]))
      return 1
    }),
    $queryRaw: vi.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => { s.rowLocks.push(String(values[0])); return [] }),
  }
  // A failed transaction rolls back every PO, line, work order and link it wrote.
  db.$transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const snapshot = JSON.stringify({ pos: s.pos, workOrders: s.workOrders, recs: s.recs })
    try { return await fn(db) } catch (e) {
      const back = JSON.parse(snapshot, (k, v) => (k === 'createdAt' ? new Date(v) : v))
      s.pos = back.pos; s.workOrders = back.workOrders; s.recs = back.recs
      throw e
    }
  })
  return { default: db }
})

vi.mock('@nexus/database/workspace-context', () => ({ workspaceIdForQuery: () => 'ws-test', workspaceKey: (x: unknown) => x }))
vi.mock('../fx-rate.service.js', () => ({ masterCurrency: () => 'EUR' }))
vi.mock('../po-events.service.js', () => ({ publishPoEvent: vi.fn((e: { type: string; poId: string }) => { s.published.push(e) }) }))

import { createWorkOrder, draftPurchaseOrders, type DraftPoItemInput } from './draft-po.service.js'
import { readAllPages, PRODUCT_PAGE_SIZE } from './suggestions.service.js'
import { COMMAND_SCOPE_ROUTES } from '../../lib/command-idempotency.js'

beforeEach(() => {
  s.products = [
    { id: 'p1', sku: 'SKU-1', costPrice: 10 },
    { id: 'p2', sku: 'SKU-2', costPrice: 5 },
    { id: 'p3', sku: 'SKU-3', costPrice: null },
    { id: 'pm', sku: 'SKU-MADE', costPrice: 2 },
  ]
  s.rules = [
    { productId: 'p1', preferredSupplierId: 'sup-a', isManufactured: false },
    { productId: 'p2', preferredSupplierId: 'sup-a', isManufactured: false },
    { productId: 'p3', preferredSupplierId: 'sup-b', isManufactured: false },
    { productId: 'pm', preferredSupplierId: null, isManufactured: true },
  ]
  s.suppliers = [
    { id: 'sup-a', name: 'Supplier A', email: 'a@example.test', defaultCurrency: 'EUR', isActive: true, leadTimeDays: 20 },
    { id: 'sup-b', name: 'Supplier B', email: null, defaultCurrency: 'EUR', isActive: true, leadTimeDays: 20 },
  ]
  s.pos = []
  s.workOrders = []
  s.recs = [
    { id: 'rec-1', status: 'ACTIVE', resultingPoId: null, resultingWorkOrderId: null, actedByUserId: null },
    { id: 'rec-m', status: 'ACTIVE', resultingPoId: null, resultingWorkOrderId: null, actedByUserId: null },
  ]
  s.published = []
  s.locks = []
  s.rowLocks = []
  s.failAttach = false
})

describe('draftPurchaseOrders — RP-1a', () => {
  it('groups a selection into one DRAFT per supplier at unit cost, by the signed-in person', async () => {
    const r = await draftPurchaseOrders({
      items: [{ productId: 'p1', quantity: 10 }, { productId: 'p2', quantity: 4 }, { productId: 'p3', quantity: 3 }],
      actor: 'user-1',
    })
    expect(r.createdPos).toHaveLength(2)
    const a = s.pos.find((p) => p.supplierId === 'sup-a')!
    expect(a.status).toBe('DRAFT')
    expect(a.createdBy).toBe('user-1')
    expect(a.items.map((i) => [i.sku, i.quantityOrdered, i.unitCostCents, i.lineOrder])).toEqual([['SKU-1', 10, 1000, 0], ['SKU-2', 4, 500, 1]])
    expect(a.totalCents).toBe(12_000)
    expect(r.createdPos.find((p) => p.supplierId === 'sup-a')).toMatchObject({ supplierName: 'Supplier A', supplierEmail: 'a@example.test', itemCount: 2, totalUnits: 14, addedToExisting: false })
    expect(s.published.map((e) => e.type)).toEqual(['po.created', 'po.created'])
    // Locks in supplier order, one per supplier.
    expect(s.locks).toEqual(['draft-po:ws-test:sup-a', 'draft-po:ws-test:sup-b'])
  })

  it('a second press adds new products to the open draft — never a second PO — and leaves products already on it', async () => {
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 10 }], actor: 'user-1' })
    const r = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 10 }, { productId: 'p2', quantity: 2 }], actor: 'user-1' })
    expect(s.pos).toHaveLength(1)
    expect(s.pos[0]!.items.map((i) => [i.sku, i.quantityOrdered, i.lineOrder])).toEqual([['SKU-1', 10, 0], ['SKU-2', 2, 1]])
    expect(s.pos[0]!.totalCents).toBe(10_000 + 1_000)
    expect(r.createdPos[0]).toMatchObject({ id: s.pos[0]!.id, addedToExisting: true, itemCount: 2, totalUnits: 2 })
    expect(r.skipped).toEqual([{ productId: 'p1', reason: 'ALREADY_ON_DRAFT', purchaseOrderId: s.pos[0]!.id, poNumber: s.pos[0]!.poNumber }])
    expect(s.published.map((e) => e.type)).toEqual(['po.created', 'po.updated'])
  })

  it('the same click twice (no key) changes nothing the second time', async () => {
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 10 }], actor: 'user-1' })
    const again = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 10 }], actor: 'user-1' })
    expect(s.pos).toHaveLength(1)
    expect(s.pos[0]!.items).toHaveLength(1)
    expect(s.pos[0]!.items[0]!.quantityOrdered).toBe(10)
    expect(again.createdPos).toEqual([])
    expect(again.itemsAccepted).toBe(0)
  })

  it('a sent (not DRAFT) or deleted PO never takes new lines', async () => {
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 1 }], actor: null })
    s.pos[0]!.status = 'SUBMITTED'
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 1 }], actor: null })
    s.pos[1]!.deletedAt = new Date()
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 1 }], actor: null })
    expect(s.pos).toHaveLength(3)
  })

  it('no quantity is no line (the old default of 1 is gone); unknown products are named', async () => {
    const r = await draftPurchaseOrders({
      items: [{ productId: 'p1' }, { productId: 'p2', quantity: 0 }, { productId: 'p3', quantity: Number.NaN }, { productId: 'nope', quantity: 5 }],
      actor: null,
    })
    expect(s.pos).toEqual([])
    expect(r.skipped.map((x) => [x.productId, x.reason])).toEqual([
      ['p1', 'QUANTITY_REQUIRED'], ['p2', 'QUANTITY_REQUIRED'], ['p3', 'QUANTITY_REQUIRED'], ['nope', 'PRODUCT_NOT_FOUND'],
    ])
    expect(r.itemsAccepted).toBe(0)
  })

  it('links recommendations (ACTED, by the signed-in person) and makes a work order for a manufactured product', async () => {
    const r = await draftPurchaseOrders({
      items: [{ productId: 'p1', quantity: 3, recommendationId: 'rec-1', quantityOverride: 3 }, { productId: 'pm', quantity: 7, recommendationId: 'rec-m' }],
      actor: 'user-9',
    })
    expect(s.recs.find((x) => x.id === 'rec-1')).toMatchObject({ status: 'ACTED', resultingPoId: s.pos[0]!.id, actedByUserId: 'user-9' })
    expect(r.createdWorkOrders).toEqual([{ id: 'wo-1', productId: 'pm', quantity: 7 }])
    expect(s.recs.find((x) => x.id === 'rec-m')).toMatchObject({ status: 'ACTED', resultingWorkOrderId: 'wo-1' })
  })

  it('a recommendation that no longer exists does not block the draft; it is reported', async () => {
    const r = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 3, recommendationId: 'gone' }], actor: null })
    expect(s.pos).toHaveLength(1)
    expect(r.unlinkedRecommendations).toEqual(['gone'])
  })

  it('one failure rolls back the whole request: no PO, no work order, no event', async () => {
    s.failAttach = true
    await expect(draftPurchaseOrders({
      items: [{ productId: 'p3', quantity: 1 }, { productId: 'p1', quantity: 3, recommendationId: 'rec-1' }],
      actor: null,
    })).rejects.toThrow('attach failed')
    expect(s.pos).toEqual([])
    expect(s.workOrders).toEqual([])
    expect(s.published).toEqual([])
  })

  it('lines with no supplier make their own draft each time (a person assigns the supplier)', async () => {
    s.rules[0]!.preferredSupplierId = null
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 1 }], actor: null })
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 1 }], actor: null })
    expect(s.pos.map((p) => p.supplierId)).toEqual([null, null])
  })
})

describe('draftPurchaseOrders — "Raise PO-… 1 → 22" (an old draft never hides a real need)', () => {
  const draftOf = async (quantity: number) => {
    await draftPurchaseOrders({ items: [{ productId: 'p1', quantity }, { productId: 'p2', quantity: 3 }], actor: 'user-1' })
    s.published = []
    return s.pos[0]!
  }
  const raise = (po: Po, quantity: number, over: Partial<DraftPoItemInput> = {}) =>
    draftPurchaseOrders({ items: [{ productId: 'p1', quantity, raisePoId: po.id, ...over }], actor: 'user-2' })
  const units = (po: Po) => po.items.map((i) => [i.sku, i.quantityOrdered])

  it('sets that line and nothing else: total, version, the event and the recommendation follow', async () => {
    const po = await draftOf(1)
    const r = await raise(po, 22, { recommendationId: 'rec-1' })
    expect(units(po)).toEqual([['SKU-1', 22], ['SKU-2', 3]])
    expect(po.totalCents).toBe(22 * 1000 + 3 * 500)
    expect(po.version).toBe(2) // an edit page opened before cannot write the 1 back
    expect(r).toMatchObject({
      createdPos: [], skipped: [], itemsAccepted: 1,
      raised: [{ productId: 'p1', purchaseOrderId: po.id, poNumber: po.poNumber, supplierId: 'sup-a', supplierName: 'Supplier A', from: 1, to: 22 }],
    })
    expect(s.published).toEqual([expect.objectContaining({ type: 'po.updated', poId: po.id })])
    expect(s.recs[0]).toMatchObject({ status: 'ACTED', resultingPoId: po.id, actedByUserId: 'user-2' })
    expect(s.rowLocks).toEqual([po.id])
  })

  it('a second press changes nothing: 22, not 43', async () => {
    const po = await draftOf(1)
    await raise(po, 22)
    const again = await raise(po, 22)
    expect(units(po)[0]).toEqual(['SKU-1', 22])
    expect(po).toMatchObject({ totalCents: 23_500, version: 2 })
    expect(again).toMatchObject({ raised: [], itemsAccepted: 0, skipped: [{ productId: 'p1', reason: 'ALREADY_ON_DRAFT', poNumber: po.poNumber }] })
    expect(s.pos).toHaveLength(1)
  })

  it('never lowers a quantity somebody set higher meanwhile', async () => {
    const po = await draftOf(40)
    expect((await raise(po, 22)).skipped).toMatchObject([{ reason: 'ALREADY_ON_DRAFT' }])
    expect(units(po)[0]).toEqual(['SKU-1', 40])
  })

  it('a draft sent, deleted, given to another supplier or without the line is left alone, and no new draft is made', async () => {
    const po = await draftOf(1)
    const changes: Array<Partial<Po>> = [{ status: 'REVIEW' }, { deletedAt: new Date() }, { supplierId: 'sup-b' }, { items: po.items.slice(1) }]
    for (const change of changes) {
      const before = { ...po }
      Object.assign(po, change)
      const r = await raise(po, 22)
      expect(r).toMatchObject({ raised: [], createdPos: [], skipped: [{ productId: 'p1', reason: 'DRAFT_CHANGED', purchaseOrderId: po.id }] })
      expect(po.items.every((i) => i.quantityOrdered < 22)).toBe(true)
      Object.assign(po, before)
    }
    expect(s.pos).toHaveLength(1)
    expect(s.published).toEqual([])
  })

  it('a "Draft PO" press never raises a draft by itself: only the button that names the draft does', async () => {
    const po = await draftOf(1)
    const r = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 22 }], actor: null })
    expect(units(po)[0]).toEqual(['SKU-1', 1])
    expect(r.skipped).toMatchObject([{ reason: 'ALREADY_ON_DRAFT', poNumber: po.poNumber }])
  })

  it('a product on an OLDER draft of the supplier gets no second line on the newest one', async () => {
    const old = await draftOf(1)
    old.createdAt = new Date(Date.now() - 86_400_000)
    s.pos.push({ ...old, id: 'po-new', poNumber: 'PO-NEW', createdAt: new Date(), totalCents: 0, items: [] })
    const r = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 22 }], actor: null })
    expect(r.skipped).toMatchObject([{ productId: 'p1', reason: 'ALREADY_ON_DRAFT', purchaseOrderId: old.id }])
    expect(s.pos.find((p) => p.id === 'po-new')!.items).toEqual([])
  })

  it('the old draft without a supplier does not stop a new draft', async () => {
    s.pos.push({ id: 'po-old', poNumber: 'PO-OLD', status: 'DRAFT', supplierId: null, totalCents: 0, currencyCode: 'EUR', createdBy: null, deletedAt: null, createdAt: new Date(0), items: [{ productId: 'p1', sku: 'SKU-1', quantityOrdered: 1, unitCostCents: 0, lineOrder: 0 }] })
    const r = await draftPurchaseOrders({ items: [{ productId: 'p1', quantity: 22 }], actor: null })
    expect(r.createdPos).toMatchObject([{ supplierId: 'sup-a', totalUnits: 22, addedToExisting: false }])
    expect(s.pos[0]!.items[0]!.quantityOrdered).toBe(1)
  })

  it('one selection raises, adds and drafts together', async () => {
    const po = await draftOf(1)
    s.products.push({ id: 'p4', sku: 'SKU-4', costPrice: 1 })
    s.rules.push({ productId: 'p4', preferredSupplierId: 'sup-a', isManufactured: false })
    const r = await draftPurchaseOrders({
      items: [{ productId: 'p1', quantity: 22, raisePoId: po.id }, { productId: 'p2', quantity: 9, raisePoId: po.id }, { productId: 'p4', quantity: 7 }, { productId: 'p3', quantity: 2 }],
      actor: null,
    })
    expect(units(po)).toEqual([['SKU-1', 22], ['SKU-2', 9], ['SKU-4', 7]])
    expect(po.totalCents).toBe(22_000 + 9 * 500 + 700)
    expect(r.raised.map((x) => [x.productId, x.from, x.to])).toEqual([['p1', 1, 22], ['p2', 3, 9]])
    expect(r.createdPos.map((x) => [x.supplierId, x.addedToExisting])).toEqual([['sup-a', true], ['sup-b', false]])
    expect(r.itemsAccepted).toBe(4)
  })
})

describe('createWorkOrder — RP-1e', () => {
  it('a row work order marks its recommendation ACTED', async () => {
    const wo = await createWorkOrder({ productId: 'pm', quantity: 4, recommendationId: 'rec-m', actor: 'user-2' })
    expect(s.recs.find((x) => x.id === 'rec-m')).toMatchObject({ status: 'ACTED', resultingWorkOrderId: wo.id, actedByUserId: 'user-2' })
  })
  it('without a recommendation it only makes the work order', async () => {
    await createWorkOrder({ productId: 'pm', quantity: 4, actor: null })
    expect(s.workOrders).toHaveLength(1)
    expect(s.recs.every((r) => r.status === 'ACTIVE')).toBe(true)
  })
})

describe('Idempotency-Key — RP-1a', () => {
  it('both draft routes replay a resend instead of drafting again', () => {
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fulfillment/replenishment/bulk-draft-po')
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fulfillment/replenishment/:productId/draft-po')
  })
})

describe('readAllPages — RP-1d (B7)', () => {
  it('reads past the first page (the old read stopped at 1,000 products)', async () => {
    const total = PRODUCT_PAGE_SIZE * 2 + 5
    const ids = Array.from({ length: total }, (_, i) => ({ id: `id-${String(i).padStart(6, '0')}` }))
    const cursors: Array<string | null> = []
    const rows = await readAllPages(async (cursor) => {
      cursors.push(cursor)
      const from = cursor ? ids.findIndex((r) => r.id === cursor) + 1 : 0
      return ids.slice(from, from + PRODUCT_PAGE_SIZE)
    })
    expect(rows).toHaveLength(total)
    expect(new Set(rows.map((r) => r.id)).size).toBe(total)
    expect(cursors).toEqual([null, ids[PRODUCT_PAGE_SIZE - 1]!.id, ids[PRODUCT_PAGE_SIZE * 2 - 1]!.id])
  })
  it('an exact multiple of the page size ends on an empty page', async () => {
    const ids = Array.from({ length: PRODUCT_PAGE_SIZE }, (_, i) => ({ id: `id-${String(i).padStart(6, '0')}` }))
    const rows = await readAllPages(async (cursor) => (cursor ? [] : ids))
    expect(rows).toHaveLength(PRODUCT_PAGE_SIZE)
  })
})
