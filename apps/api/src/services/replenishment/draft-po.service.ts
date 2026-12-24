/**
 * ISR v2 RP-1a (B4) — the replenishment drafts: one product ("Draft PO" on a row) or a selection (bulk "Create POs"),
 * grouped into one DRAFT purchase order per supplier and one work order per manufactured product.
 *
 * Before RP-1 both routes created each PO with its own write, outside any transaction, so a double click made two
 * drafts, a failure half-way left half the POs, and the person was whatever `userId` the body said. Now:
 *   - Everything of one request commits together or not at all (POs, lines, work orders, recommendation links).
 *   - A supplier that already has an open DRAFT PO (same currency, not deleted) gets the new lines on that PO; no
 *     second draft. A product already on that draft is left out (`skipped`, ALREADY_ON_DRAFT): a double click without
 *     an Idempotency-Key never doubles a quantity. Two requests for one supplier at once queue on a per-supplier lock,
 *     so the second sees the first one's draft.
 *   - "Raise PO-… 1 → 22" (`raisePoId`) SETS the line of that draft to the quantity: never adds to it, never lowers it,
 *     so a second press changes nothing. Only the draft the button named is touched, and only while it is a DRAFT.
 *   - The routes carry an Idempotency-Key (lib/command-idempotency.ts): a resend replays the first answer.
 *   - The person comes from the sign-in (`actor`), never from the body.
 *   - No quantity means no line: the old default of 1 unit is gone (`QUANTITY_REQUIRED`).
 *
 * Nothing here submits, approves or sends a PO; nothing calls a marketplace.
 */
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishPoEvent } from '../po-events.service.js'
import { attachPoToRecommendation } from '../replenishment-recommendation.service.js'
import { draftLineCosts, type DraftLineCosts } from '../supply/draft-line-costs.service.js'
import { fillLines, makeOrder } from '../buying/make-order.js'

export interface DraftPoItemInput {
  productId: string
  quantity?: number | null
  supplierId?: string | null
  notes?: string | null
  /** R.3 — link the resulting PO / work order back to the source recommendation. */
  recommendationId?: string | null
  quantityOverride?: number | null
  overrideNotes?: string | null
  /** The draft the person raises (order-gap.ts `raise`): its line for this product is set to `quantity`. */
  raisePoId?: string | null
}

export interface DraftPoInput {
  items: DraftPoItemInput[]
  notes?: string | null
  expectedDeliveryDate?: Date | null
  /** The signed-in person (`sessionActor`); null when the request has none. */
  actor: string | null
}

/** DRAFT_CHANGED: the draft to raise was sent, deleted, or lost the line meanwhile. Nothing was ordered. */
export type DraftSkipReason = 'PRODUCT_NOT_FOUND' | 'QUANTITY_REQUIRED' | 'ALREADY_ON_DRAFT' | 'DRAFT_CHANGED'

export interface DraftPoResult {
  ok: true
  createdPos: Array<{
    id: string
    poNumber: string
    supplierId: string | null
    supplierName: string | null
    supplierEmail: string | null
    /** Lines on the PO after this request. */
    itemCount: number
    /** Units this request added. */
    totalUnits: number
    /** True when the lines went onto the supplier's open draft instead of a new PO. */
    addedToExisting: boolean
  }>
  /** Lines of an open draft set to a higher quantity. */
  raised: Array<{ productId: string; purchaseOrderId: string; poNumber: string; supplierId: string; supplierName: string | null; from: number; to: number }>
  createdWorkOrders: Array<{ id: string; productId: string; quantity: number }>
  itemsAccepted: number
  skipped: Array<{ productId: string; reason: DraftSkipReason; purchaseOrderId?: string; poNumber?: string }>
  /** Recommendation ids that no longer exist: the line was drafted, the link left out. */
  unlinkedRecommendations: string[]
}

interface Line {
  productId: string
  sku: string
  quantity: number
  recommendationId: string | null
  quantityOverride: number | null
  overrideNotes: string | null
  raisePoId: string | null
}

const NO_SUPPLIER = '__no_supplier__'

/** Interactive transaction limits: a selection can touch many suppliers. */
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const

/** One supplier's drafts at a time, per business. Released at commit / rollback. */
async function lockSupplierDrafts(tx: Prisma.TransactionClient, supplierId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`draft-po:${workspaceIdForQuery()}:${supplierId}`}, 0))`
}

/** The lines of this product on a draft (an old line may carry only the SKU). */
const isLineOf = (line: Pick<Line, 'productId' | 'sku'>) => (item: { productId: string | null; sku: string }): boolean =>
  item.productId === line.productId || (item.productId === null && item.sku === line.sku)

type RaiseOutcome = { line: Line; from: number; to: number } | { line: Line; reason: 'ALREADY_ON_DRAFT' | 'DRAFT_CHANGED' }

/**
 * Set lines of one open DRAFT of this supplier to a higher quantity. The PO row is locked first, so a send or an edit
 * of the same PO at the same moment waits or is seen. `version` moves on: an edit page opened before cannot write the
 * old number back.
 */
async function raiseDraftLines(
  tx: Prisma.TransactionClient, supplierId: string | null, poId: string, lines: Line[],
): Promise<{ poNumber: string | null; outcomes: RaiseOutcome[] }> {
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${poId} FOR UPDATE`
  const po = await tx.purchaseOrder.findUnique({
    where: { id: poId },
    select: {
      poNumber: true, status: true, supplierId: true, deletedAt: true,
      items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }], select: { id: true, productId: true, sku: true, quantityOrdered: true, unitCostCents: true } },
    },
  })
  const open = po && supplierId && po.supplierId === supplierId && po.status === 'DRAFT' && !po.deletedAt ? po : null
  const outcomes: RaiseOutcome[] = []
  let addedCents = 0
  for (const line of lines) {
    const mine = open?.items.filter(isLineOf(line)) ?? []
    const first = mine[0]
    const from = mine.reduce((sum, i) => sum + i.quantityOrdered, 0)
    const more = line.quantity - from
    if (!first || more <= 0) {
      outcomes.push({ line, reason: first ? 'ALREADY_ON_DRAFT' : 'DRAFT_CHANGED' })
      continue
    }
    await tx.purchaseOrderItem.update({ where: { id: first.id }, data: { quantityOrdered: { increment: more } } })
    addedCents += first.unitCostCents * more
    outcomes.push({ line, from, to: line.quantity })
  }
  if (outcomes.some((o) => 'to' in o)) {
    await tx.purchaseOrder.update({ where: { id: poId }, data: { totalCents: { increment: addedCents }, version: { increment: 1 } } })
  }
  return { poNumber: po?.poNumber ?? null, outcomes }
}

export async function draftPurchaseOrders(input: DraftPoInput): Promise<DraftPoResult> {
  const items = input.items
  const productIds = [...new Set(items.map((i) => i.productId))]
  const [products, rules] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true } }),
    prisma.replenishmentRule.findMany({
      where: { productId: { in: productIds } },
      select: { productId: true, preferredSupplierId: true, isManufactured: true },
    }),
  ])
  const productById = new Map(products.map((p) => [p.id, p]))
  const ruleByProduct = new Map(rules.map((r) => [r.productId, r]))

  const skipped: DraftPoResult['skipped'] = []
  const grouped = new Map<string, Line[]>()
  const manufactured: Line[] = []
  for (const item of items) {
    const product = productById.get(item.productId)
    if (!product) {
      skipped.push({ productId: item.productId, reason: 'PRODUCT_NOT_FOUND' })
      continue
    }
    const qty = item.quantity
    if (qty == null || !Number.isFinite(qty) || Math.floor(qty) <= 0) {
      skipped.push({ productId: item.productId, reason: 'QUANTITY_REQUIRED' })
      continue
    }
    const rule = ruleByProduct.get(item.productId)
    const line: Line = {
      productId: item.productId,
      sku: product.sku,
      quantity: Math.floor(qty),
      recommendationId: item.recommendationId ?? null,
      quantityOverride: item.quantityOverride ?? null,
      overrideNotes: item.overrideNotes ?? null,
      raisePoId: item.raisePoId ?? null,
    }
    if (rule?.isManufactured && !line.raisePoId) {
      manufactured.push(line)
      continue
    }
    const key = item.supplierId ?? rule?.preferredSupplierId ?? NO_SUPPLIER
    const arr = grouped.get(key) ?? []
    // The same product twice in one request: one line with the sum (two lines of one SKU on a draft help no one). A
    // raise names the new quantity of a line, so the higher one counts.
    const same = arr.find((l) => l.productId === line.productId && l.raisePoId === line.raisePoId)
    if (same) same.quantity = line.raisePoId ? Math.max(same.quantity, line.quantity) : same.quantity + line.quantity
    else arr.push(line)
    grouped.set(key, arr)
  }

  // Reads that need no lock happen before the transaction: supplier contact, line costs, which recommendations exist.
  const supplierIds = [...grouped.keys()].filter((k) => k !== NO_SUPPLIER).sort()
  const recIds = [...grouped.values(), manufactured].flat().map((l) => l.recommendationId).filter((id): id is string => !!id)
  const [suppliers, existingRecs, costsByKey] = await Promise.all([
    supplierIds.length > 0
      ? prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true, email: true } })
      : Promise.resolve([] as Array<{ id: string; name: string; email: string | null }>),
    recIds.length > 0
      ? prisma.replenishmentRecommendation.findMany({ where: { id: { in: recIds } }, select: { id: true } })
      : Promise.resolve([] as Array<{ id: string }>),
    Promise.all(
      [...grouped.entries()].map(async ([key, lines]) =>
        [key, await draftLineCosts(key === NO_SUPPLIER ? null : key, lines.map((l) => l.productId))] as const),
    ).then((pairs) => new Map<string, DraftLineCosts>(pairs)),
  ])
  const supplierById = new Map(suppliers.map((s) => [s.id, s]))
  const knownRecs = new Set(existingRecs.map((r) => r.id))
  const unlinkedRecommendations = recIds.filter((id) => !knownRecs.has(id))
  const linkable = (id: string | null): id is string => !!id && knownRecs.has(id)

  // Suppliers in a fixed order, so two requests that share suppliers take the locks in the same order.
  const groupOrder = [...supplierIds, ...(grouped.has(NO_SUPPLIER) ? [NO_SUPPLIER] : [])]

  const outcome = await prisma.$transaction(async (tx) => {
    const pos: Array<DraftPoResult['createdPos'][number] & { isNew: boolean }> = []
    const raised: DraftPoResult['raised'] = []
    const txSkipped: DraftPoResult['skipped'] = []
    const link = async (l: Line, to: { poId: string } | { workOrderId: string }) => {
      if (!linkable(l.recommendationId)) return
      await attachPoToRecommendation({
        recommendationId: l.recommendationId, ...to, overrideQuantity: l.quantityOverride, overrideNotes: l.overrideNotes, userId: input.actor,
      }, tx)
    }
    for (const key of groupOrder) {
      const supplierId = key === NO_SUPPLIER ? null : key
      const costs = costsByKey.get(key)!
      if (supplierId) await lockSupplierDrafts(tx, supplierId)

      const raises = grouped.get(key)!.filter((l) => l.raisePoId)
      for (const poId of [...new Set(raises.map((l) => l.raisePoId!))].sort()) {
        const { poNumber, outcomes } = await raiseDraftLines(tx, supplierId, poId, raises.filter((l) => l.raisePoId === poId))
        for (const o of outcomes) {
          const productId = o.line.productId
          if ('reason' in o) {
            txSkipped.push({ productId, reason: o.reason, purchaseOrderId: poId, ...(poNumber ? { poNumber } : {}) })
            continue
          }
          raised.push({ productId, purchaseOrderId: poId, poNumber: poNumber!, supplierId: supplierId!, supplierName: supplierById.get(supplierId!)?.name ?? null, from: o.from, to: o.to })
          await link(o.line, { poId })
        }
      }

      let lines = grouped.get(key)!.filter((l) => !l.raisePoId)
      if (lines.length === 0) continue

      // An open draft for this supplier takes the lines. Lines with no supplier always make their own draft: the
      // person assigns a supplier to it before it can be sent. A product on ANY open draft of the supplier is left
      // out, not only on the newest: a second line for it would order it twice.
      let target: { id: string; poNumber: string; lineCount: number } | null = null
      if (supplierId) {
        const open = await tx.purchaseOrder.findMany({
          where: { supplierId, status: 'DRAFT', deletedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { id: true, poNumber: true, currencyCode: true, items: { select: { productId: true, sku: true } } },
        })
        lines = lines.filter((l) => {
          const on = open.find((po) => po.items.some(isLineOf(l)))
          if (on) txSkipped.push({ productId: l.productId, reason: 'ALREADY_ON_DRAFT', purchaseOrderId: on.id, poNumber: on.poNumber })
          return !on
        })
        if (lines.length === 0) continue
        const newest = open.find((po) => po.currencyCode === costs.currencyCode)
        if (newest) target = { id: newest.id, poNumber: newest.poNumber, lineCount: newest.items.length }
      }

      const addedCents = lines.reduce((acc, l) => acc + costs.costOf(l.productId) * l.quantity, 0)
      let po: { id: string; poNumber: string; supplierId: string | null; _count: { items: number } }
      if (target) {
        // The same names and prices a new order gets; `version` moves on, so a page opened before cannot write over it.
        const { rows } = await fillLines(tx, supplierId, costs.currencyCode, lines.map((l) => ({ productId: l.productId, quantity: l.quantity })))
        po = await tx.purchaseOrder.update({
          where: { id: target.id },
          data: { totalCents: { increment: addedCents }, version: { increment: 1 }, items: { create: rows.map((row) => ({ ...row, lineOrder: target!.lineCount + row.lineOrder })) } },
          select: { id: true, poNumber: true, supplierId: true, _count: { select: { items: true } } },
        })
      } else {
        const { order } = await makeOrder({
          source: 'SUGGESTIONS', supplierId, currencyCode: costs.currencyCode, expectedDeliveryDate: input.expectedDeliveryDate ?? undefined,
          notes: input.notes, createdBy: input.actor, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        }, tx)
        po = { id: order.id, poNumber: order.poNumber, supplierId: order.supplierId, _count: { items: order.items.length } }
      }
      for (const l of lines) await link(l, { poId: po.id })
      const supplier = supplierId ? supplierById.get(supplierId) : null
      pos.push({
        id: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: supplier?.name ?? null,
        supplierEmail: supplier?.email ?? null,
        itemCount: po._count.items,
        totalUnits: lines.reduce((acc, l) => acc + l.quantity, 0),
        addedToExisting: target != null,
        isNew: target == null,
      })
    }

    // Manufactured products → one work order each (manufacturing is per product, not batched by supplier).
    const workOrders: DraftPoResult['createdWorkOrders'] = []
    for (const l of manufactured) {
      const wo = await tx.workOrder.create({
        data: { productId: l.productId, quantity: l.quantity, status: 'PLANNED', notes: input.notes ?? null },
        select: { id: true, productId: true, quantity: true },
      })
      workOrders.push(wo)
      await link(l, { workOrderId: wo.id })
    }
    return { pos, raised, workOrders, txSkipped }
  }, TX_OPTIONS)

  // Events only after the commit: a rolled-back draft never shows up on a live list.
  const ts = Date.now()
  for (const po of outcome.pos) {
    if (po.isNew) publishPoEvent({ type: 'po.created', poId: po.id, poNumber: po.poNumber, ts })
    else publishPoEvent({ type: 'po.updated', poId: po.id, reason: 'replenishment-lines-added', ts })
  }
  for (const poId of new Set(outcome.raised.map((r) => r.purchaseOrderId))) {
    publishPoEvent({ type: 'po.updated', poId, reason: 'replenishment-lines-raised', ts })
  }

  const allSkipped = [...skipped, ...outcome.txSkipped]
  return {
    ok: true,
    createdPos: outcome.pos.map(({ isNew: _isNew, ...rest }) => rest),
    raised: outcome.raised,
    createdWorkOrders: outcome.workOrders,
    itemsAccepted: items.length - allSkipped.length,
    skipped: allSkipped,
    unlinkedRecommendations,
  }
}

/** The PO with its lines, as the one-product route has always answered. */
export function readDraftPo(id: string) {
  return prisma.purchaseOrder.findUnique({ where: { id }, include: { items: true } })
}

/**
 * ISR v2 RP-1e (bug 6) — a work order made by hand (the row's "Work order" on a manufactured product). When the row
 * came from a recommendation, the recommendation is marked ACTED and points at the work order, in the same
 * transaction, as the PO path does: the row no longer shows as still to do after the work order exists.
 */
export async function createWorkOrder(input: {
  productId: string
  quantity: number
  notes?: string | null
  recommendationId?: string | null
  actor: string | null
}) {
  const recId = input.recommendationId
    ? (await prisma.replenishmentRecommendation.findUnique({ where: { id: input.recommendationId }, select: { id: true } }))?.id ?? null
    : null
  return prisma.$transaction(async (tx) => {
    const wo = await tx.workOrder.create({
      data: { productId: input.productId, quantity: input.quantity, status: 'PLANNED', notes: input.notes ?? null },
    })
    if (recId) await attachPoToRecommendation({ recommendationId: recId, workOrderId: wo.id, userId: input.actor }, tx)
    return wo
  })
}
