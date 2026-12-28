/**
 * Step 4 Send to FBA (Owner 2026-10-07) — the reads: the plans the Matrix drawer and the FBA shipments page show
 * (`readPlanList`, `readPlans`, `readPlan`), the open draft that an add fills (`openDraftOf`), the units already in plans
 * under way (the dialog's IN_OPEN_PLAN warning), and the two raw reads the retired wizard's GET routes keep
 * (`wizardPlanRows`, `wizardPlanRow`). Reads only: nothing here writes, calls Amazon or touches stock.
 *
 * A Send-to-FBA plan has `source` 'matrix' | 'claude' | 'automation'. Older wizard plans (`source` null) carry the old status words,
 * which do not fit `FbaPlanStatus`: they are never listed here and `readPlan` answers null for them.
 */
import type { Prisma } from '@prisma/client'
import {
  FBA_CLOSED_STATUSES, FBA_PLAN_VIEWS, fbaPlanCan, fbaPlanCosts, fbaPlanStatusCounts, fbaPlanViewOf, isFbaPlanOpen, isFbaPlanSource, isFbaPlanStatus, isFbaPlanStep, isFbaPlanUnderWay, unitWeightKg,
  type FbaAmazonProblem, type FbaChoiceRequest, type FbaMixedBox, type FbaPackingSnapshot, type FbaPlanLineView, type FbaPlanListAnswer, type FbaPlanListView,
  type FbaPlanOptions, type FbaPlanStepEntry, type FbaPlanView, type FbaShipmentBox, type FbaShipmentTracking, type FbaShipmentTransport,
  type FbaShipmentView,
} from '@nexus/shared/fba-send'
import { isCaseSize, type CaseCount } from '@nexus/shared/stock-cases'
import { fbaAmazonAhead, fbaPlanReceiving, type FbaReceivingShipmentInput } from '@nexus/shared/fba-receiving'
import { fbaOwnerFee, fbaPackingFeeStop } from '@nexus/shared/fba-booking'
import { fbaPlanCard } from '@nexus/shared/fba-plan-card'
import prisma from '../../db.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import { FbaSendError, type FbaPlansQuery } from './contract.js'

type Db = Prisma.TransactionClient | typeof prisma

/** The most plans one list answers (newest first). */
export const FBA_PLANS_LIST_LIMIT = 50
/** The FBA shipments page's page size: default and most. */
export const FBA_PLAN_PAGE = { default: 25, max: 100 } as const

export const PLAN_VIEW_SELECT = {
  id: true, name: true, status: true, currentStep: true, source: true, planId: true, marketplaceId: true, sourceLocationId: true,
  readyToShipOn: true, mixedBox: true, packing: true, options: true, choice: true, steps: true, lastError: true, nextCheckAt: true,
  createdAt: true, createdBy: true, confirmedAt: true, confirmedBy: true, cancelledAt: true, updatedAt: true,
  lines: {
    select: {
      productId: true, msku: true, quantity: true, caseCounts: true, looseUnits: true, prepOwner: true,
      labelOwner: true, shippedQuantity: true, reservationId: true, createdAt: true,
      product: { select: { sku: true, fnsku: true, weightValue: true, weightUnit: true, costPrice: true } },
    },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
} satisfies Prisma.FbaInboundPlanV2Select
export type PlanViewRow = Prisma.FbaInboundPlanV2GetPayload<{ select: typeof PLAN_VIEW_SELECT }>

/** A plan line's `caseCounts` (Json) as the sealed cases per size it sent: whole counts > 0 only, biggest size first. */
export function lineCaseCounts(value: unknown): CaseCount[] {
  if (!Array.isArray(value)) return []
  return value
    .map((c) => ({ unitsPerCase: Number((c as { unitsPerCase?: unknown })?.unitsPerCase), cases: Number((c as { cases?: unknown })?.cases) }))
    .filter((c) => isCaseSize(c.unitsPerCase) && Number.isInteger(c.cases) && c.cases > 0)
    .sort((a, b) => b.unitsPerCase - a.unitsPerCase)
}

const iso = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null)
const day = (value: Date | null | undefined): string | null => (value ? value.toISOString().slice(0, 10) : null)
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])
const object = <T>(value: unknown): T | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as T) : null)

/** A Prisma Decimal / number / string as a finite number; null when absent or not a number. */
const numberOf = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  const n = Number(typeof value === 'object' ? String(value) : value)
  return Number.isFinite(n) ? n : null
}

/**
 * A plan's weight and cost from its lines' `quantity` (the same field `units` sums).
 * Weight: quantity × unitWeightKg(product.weightValue, weightUnit), kg to 3 decimals; null when no line has a weight.
 * Cost: quantity × Product.costPrice, to 2 decimals; null when no line has one. Product stores no currency; no basePrice fallback.
 */
export function planLineTotals(lines: ReadonlyArray<{ quantity: number; product: { weightValue: unknown; weightUnit: string | null; costPrice: unknown } }>): {
  totalWeightKg: number | null; weightMissingLines: number; totalCostPrice: number | null; costMissingLines: number
} {
  let weight = 0, weighed = 0, weightMissingLines = 0
  let cost = 0, costed = 0, costMissingLines = 0
  for (const line of lines) {
    const kg = unitWeightKg(numberOf(line.product.weightValue), line.product.weightUnit)
    if (kg === null) weightMissingLines++
    else { weight += kg * line.quantity; weighed++ }
    const price = numberOf(line.product.costPrice)
    if (price === null) costMissingLines++
    else { cost += price * line.quantity; costed++ }
  }
  return {
    totalWeightKg: weighed ? Math.round(weight * 1000) / 1000 : null,
    weightMissingLines,
    totalCostPrice: costed ? Math.round(cost * 100) / 100 : null,
    costMissingLines,
  }
}

/** Amazon's problems of the latest FAILED step entry (shown verbatim while the plan is FAILED). */
function failedProblems(steps: FbaPlanStepEntry[]): FbaAmazonProblem[] {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].result === 'FAILED') return list<FbaAmazonProblem>(steps[i].problems)
  return []
}

/** Full views for these plan rows, in their order: one query each for locations, markets, shipments and the lines'
 *  holds, and two for the lines' photos (`lineProducts`) — the same count for one plan or a page of 100. Each view
 *  carries its board `card` (`fbaPlanCard`, computed from the view: no query of its own). */
export async function planViews(db: Db, rows: PlanViewRow[], now: Date = new Date()): Promise<FbaPlanView[]> {
  const known = rows.filter((row) => row.source !== null && isFbaPlanStatus(row.status))
  if (known.length === 0) return []
  const locationIds = [...new Set(known.map((row) => row.sourceLocationId).filter((id): id is string => !!id))]
  const marketplaceIds = [...new Set(known.map((row) => row.marketplaceId).filter((id): id is string => !!id))]
  const reservationIds = [...new Set(known.flatMap((row) => row.lines.map((line) => line.reservationId)).filter((id): id is string => !!id))]
  const [locations, markets, shipments, holds, products] = await Promise.all([
    db.stockLocation.findMany({ where: { id: { in: locationIds } }, select: { id: true, code: true, name: true } }),
    db.marketplace.findMany({ where: { channel: 'AMAZON', marketplaceId: { in: marketplaceIds } }, select: { code: true, marketplaceId: true } }),
    db.fBAShipment.findMany({
      where: { planRowId: { in: known.map((row) => row.id) } },
      select: {
        id: true, planRowId: true, amazonShipmentId: true, shipmentId: true, destinationFC: true, status: true, boxes: true,
        transport: true, tracking: true, shippedAt: true, shippedBy: true, createdAt: true, ...RECEIVING_SHIPMENT_SELECT,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    // ov2 B4 — the hold timer: the lines' FBA_SEND holds still standing (not released, not consumed).
    reservationIds.length === 0 ? Promise.resolve([]) : db.stockReservation.findMany({
      where: { id: { in: reservationIds }, releasedAt: null, consumedAt: null },
      select: { id: true, expiresAt: true },
    }),
    lineProducts(known.flatMap((row) => row.lines.map((line) => line.productId)), db),
  ])
  const holdEndOf = new Map(holds.map((hold) => [hold.id, hold.expiresAt]))
  const locationOf = new Map(locations.map((location) => [location.id, location]))
  const marketOf = new Map(markets.map((market) => [market.marketplaceId, market.code]))
  const shipmentsOf = new Map<string, typeof shipments>()
  for (const shipment of shipments) {
    if (!shipment.planRowId) continue
    const own = shipmentsOf.get(shipment.planRowId)
    if (own) own.push(shipment)
    else shipmentsOf.set(shipment.planRowId, [shipment])
  }
  const nowIso = now.toISOString()

  return known.map((row): FbaPlanView => {
    const own = shipmentsOf.get(row.id) ?? []
    const shipmentViews: FbaShipmentView[] = own.map((shipment) => ({
      id: shipment.id,
      amazonShipmentId: shipment.amazonShipmentId,
      shipmentConfirmationId: shipment.shipmentId,
      destinationFc: shipment.destinationFC,
      status: String(shipment.status),
      units: shipment.items.reduce((sum, item) => sum + item.quantitySent, 0),
      boxes: list<FbaShipmentBox>(shipment.boxes),
      transport: object<FbaShipmentTransport>(shipment.transport),
      tracking: object<FbaShipmentTracking>(shipment.tracking),
      shippedAt: iso(shipment.shippedAt),
      shippedBy: shipment.shippedBy,
      ...shipmentReceivingFields(shipment),
    }))
    const steps = list<FbaPlanStepEntry>(row.steps)
    const options = object<FbaPlanOptions>(row.options)
    const location = row.sourceLocationId ? locationOf.get(row.sourceLocationId) : undefined
    const lines: FbaPlanLineView[] = row.lines.map((line) => ({
      productId: line.productId,
      sku: line.product.sku,
      msku: line.msku,
      quantity: line.quantity,
      cases: lineCaseCounts(line.caseCounts),
      looseUnits: line.looseUnits,
      prepOwner: line.prepOwner,
      labelOwner: line.labelOwner,
      shippedQuantity: line.shippedQuantity,
      held: line.reservationId !== null,
      fnsku: line.product.fnsku ?? null,
      imageUrl: productOf(products, line.productId).thumbnailUrl,
    }))
    const holdEnds = row.lines.map((line) => (line.reservationId ? holdEndOf.get(line.reservationId) : undefined)).filter((at): at is Date => !!at)
    const units = lines.reduce((sum, line) => sum + line.quantity, 0)
    const status = row.status as FbaPlanView['status']
    const feeStop = fbaPackingFeeStop({ status, step: row.currentStep, packing: row.packing })
    const packing = object<FbaPackingSnapshot>(row.packing)
    const view: FbaPlanView = {
      id: row.id,
      name: row.name ?? '',
      status,
      step: isFbaPlanStep(row.currentStep) ? row.currentStep : null,
      source: isFbaPlanSource(row.source) ? row.source : null,
      amazonPlanId: row.planId,
      market: row.marketplaceId ? marketOf.get(row.marketplaceId) ?? null : null,
      marketplaceId: row.marketplaceId,
      from: location ? { locationId: location.id, code: location.code, name: location.name } : null,
      readyToShipOn: day(row.readyToShipOn),
      mixedBox: object<FbaMixedBox>(row.mixedBox),
      skus: lines.length,
      units,
      shippedUnits: lines.reduce((sum, line) => sum + line.shippedQuantity, 0),
      ...planLineTotals(row.lines),
      ownerFees: Object.fromEntries((options?.placements ?? []).flatMap((p) => {
        const { words } = fbaOwnerFee(options, packing, p.placementOptionId)
        return words ? [[p.placementOptionId, words]] : []
      })),
      packingFee: feeStop && { offered: feeStop.offered },
      costs: fbaPlanCosts({
        units,
        packing,
        options,
        choice: object<FbaChoiceRequest>(row.choice),
        confirmed: row.confirmedAt !== null,
        shipments: shipmentViews.map((shipment) => ({ amazonShipmentId: shipment.amazonShipmentId, transport: shipment.transport })),
      }),
      holdEndsAt: holdEnds.length > 0 ? new Date(Math.min(...holdEnds.map((at) => at.getTime()))).toISOString() : null,
      lines,
      steps,
      options,
      packing: packing && packing.packingOptionId !== '' ? { fees: packing.fees ?? [] } : null,
      choice: object<FbaChoiceRequest>(row.choice),
      shipments: shipmentViews,
      problems: status === 'FAILED' ? failedProblems(steps) : [],
      // Waiting again after a booking that did not go (another price): the reason stays until the next choice. Booking, and
      // Amazon gave no clear answer: it says so.
      message: ['FAILED', 'HELD', 'WAITING_FOR_CHOICE', 'CONFIRMING'].includes(status) ? row.lastError : null,
      nextCheckAt: iso(row.nextCheckAt),
      createdAt: row.createdAt.toISOString(),
      createdBy: row.createdBy,
      confirmedAt: iso(row.confirmedAt),
      confirmedBy: row.confirmedBy,
      cancelledAt: iso(row.cancelledAt),
      can: fbaPlanCan({ status, shippedShipments: own.filter((shipment) => shipment.shippedAt !== null).length, optionsExpireAt: options?.expiresAt ?? null, now: nowIso, packingFee: feeStop }),
      ...planReceivingFields(own),
    }
    view.card = fbaPlanCard(view, now.getTime())
    return view
  })
}

/* ── ov2 B3b receiving (rules in @nexus/shared/fba-receiving) ─────────────────────────────────── */

/** The shipment fields the receiving block reads (spread into `planViews`' shipment select). */
const RECEIVING_SHIPMENT_SELECT = {
  amazonStatus: true, amazonStatusAt: true, receivedSyncedAt: true, amazonShippedSeenAt: true,
  items: {
    select: {
      productId: true, msku: true, fnsku: true, quantitySent: true, quantityReceived: true, quantityShippedAmazon: true, receivedAt: true,
      product: { select: { sku: true } },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.FBAShipmentSelect
type ReceivingShipmentRow = Prisma.FBAShipmentGetPayload<{ select: typeof RECEIVING_SHIPMENT_SELECT }> & {
  id: string; shipmentId: string; destinationFC: string; status: unknown; shippedAt: Date | null
}

function receivingInput(shipment: ReceivingShipmentRow): FbaReceivingShipmentInput {
  return {
    id: shipment.id, shipmentConfirmationId: shipment.shipmentId, destinationFc: shipment.destinationFC, status: String(shipment.status),
    amazonStatus: shipment.amazonStatus, shippedAt: shipment.shippedAt, amazonShippedSeenAt: shipment.amazonShippedSeenAt, receivedSyncedAt: shipment.receivedSyncedAt,
    items: shipment.items.map((item) => ({
      productId: item.productId, sku: item.product.sku, msku: item.msku, fnsku: item.fnsku,
      quantitySent: item.quantitySent, quantityReceived: item.quantityReceived, quantityShippedAmazon: item.quantityShippedAmazon,
    })),
  }
}

/** A shipment view's Amazon status and receiving fields. */
export function shipmentReceivingFields(shipment: ReceivingShipmentRow): Pick<FbaShipmentView, 'amazonStatus' | 'amazonStatusAt' | 'received' | 'receivedSyncedAt' | 'amazonShippedSeenAt' | 'receivingSince'> {
  // The first receipt: the earliest item that Amazon counted (never `amazonStatusAt`, which every poll rewrites).
  const receipts = shipment.items
    .filter((item) => item.quantityReceived > 0 && item.receivedAt)
    .map((item) => (item.receivedAt as Date).getTime())
  return {
    amazonStatus: shipment.amazonStatus,
    amazonStatusAt: iso(shipment.amazonStatusAt),
    received: shipment.items.reduce((sum, item) => sum + item.quantityReceived, 0),
    receivedSyncedAt: iso(shipment.receivedSyncedAt),
    amazonShippedSeenAt: iso(shipment.amazonShippedSeenAt),
    receivingSince: receipts.length ? new Date(Math.min(...receipts)).toISOString() : null,
  }
}

/** A plan view's receiving block (sent / received / difference per SKU) and its "Amazon shows it shipped" flag. */
export function planReceivingFields(shipments: readonly ReceivingShipmentRow[]): Pick<FbaPlanView, 'receiving' | 'amazonAhead'> {
  const input = shipments.map(receivingInput)
  return { receiving: fbaPlanReceiving(input), amazonAhead: fbaAmazonAhead(input) }
}

/** One plan's view in the caller's database handle (a transaction sees its own writes). */
export async function planViewIn(db: Db, planId: string): Promise<FbaPlanView | null> {
  const row = await db.fbaInboundPlanV2.findUnique({ where: { id: planId }, select: PLAN_VIEW_SELECT })
  if (!row) return null
  return (await planViews(db, [row]))[0] ?? null
}

/** The products a plan view or a filter names: the product itself and, for a family root, its variations. */
async function familyOf(db: Db, productId: string): Promise<string[]> {
  const children = await db.product.findMany({ where: { parentId: productId }, select: { id: true } })
  return [productId, ...children.map((child) => child.id)]
}

/**
 * Send-to-FBA plans, newest first (at most FBA_PLANS_LIST_LIMIT). `productId` = a SKU or a family root (its variations
 * count); `open` = only open plans (not CLOSED / CANCELLED).
 */
export async function readPlans(query: FbaPlansQuery): Promise<FbaPlanView[]> {
  const where: Prisma.FbaInboundPlanV2WhereInput = { source: { not: null } }
  if (query.productId) where.lines = { some: { productId: { in: await familyOf(prisma, query.productId) } } }
  if (query.open) where.status = { notIn: [...FBA_CLOSED_STATUSES] }
  const rows = await prisma.fbaInboundPlanV2.findMany({ where, select: PLAN_VIEW_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: FBA_PLANS_LIST_LIMIT })
  const views = await planViews(prisma, rows)
  return query.open ? views.filter((view) => isFbaPlanOpen(view.status)) : views
}

/** Where each tab's rows are (a Send-to-FBA plan has its own statuses; an older wizard row has no source). */
function viewWhere(view: FbaPlanListView): Prisma.FbaInboundPlanV2WhereInput {
  if (view === 'drafts') return { status: 'DRAFT' }
  if (view === 'done') return { status: { in: [...FBA_CLOSED_STATUSES] } }
  return { status: { notIn: ['DRAFT', ...FBA_CLOSED_STATUSES] } }
}

/** The page cursor: the last row's updatedAt and id (newest first), opaque to the caller. */
const encodeCursor = (row: { updatedAt: Date; id: string }) => Buffer.from(JSON.stringify([row.updatedAt.toISOString(), row.id])).toString('base64url')
function decodeCursor(cursor: string): { updatedAt: Date; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown]
    const updatedAt = new Date(String(at))
    if (typeof id !== 'string' || !id || Number.isNaN(updatedAt.getTime())) throw new Error('bad cursor')
    return { updatedAt, id }
  } catch {
    throw new FbaSendError('REFUSED', 'This page link is not valid any more: open the list again')
  }
}

/**
 * The FBA shipments page (and the Matrix drawer with `open`): one tab (`view`) or every plan, newest change first
 * (updatedAt, then id), `limit` per page (default 25, at most 100), `next` = the cursor of the next page. `counts` =
 * each tab's count under the same `productId` filter. Only Send-to-FBA rows (with a source).
 */
export async function readPlanList(query: FbaPlansQuery): Promise<FbaPlanListAnswer> {
  const base: Prisma.FbaInboundPlanV2WhereInput = { source: { not: null } }
  if (query.productId) base.lines = { some: { productId: { in: await familyOf(prisma, query.productId) } } }
  const raw = Number(query.limit)
  const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), FBA_PLAN_PAGE.max) : FBA_PLAN_PAGE.default
  const filters: Prisma.FbaInboundPlanV2WhereInput[] = [base]
  if (query.view) filters.push(viewWhere(query.view))
  else if (query.open) filters.push({ status: { notIn: [...FBA_CLOSED_STATUSES] } })
  if (query.cursor) {
    const after = decodeCursor(query.cursor)
    filters.push({ OR: [{ updatedAt: { lt: after.updatedAt } }, { updatedAt: after.updatedAt, id: { lt: after.id } }] })
  }
  const [rows, grouped] = await Promise.all([
    prisma.fbaInboundPlanV2.findMany({ where: { AND: filters }, select: PLAN_VIEW_SELECT, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: limit + 1 }),
    prisma.fbaInboundPlanV2.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ])
  const page = rows.slice(0, limit)
  const counts = Object.fromEntries(FBA_PLAN_VIEWS.map((view) => [view, 0])) as Record<FbaPlanListView, number>
  for (const group of grouped) if (isFbaPlanStatus(group.status)) counts[fbaPlanViewOf(group.status)] += group._count._all
  // Outbound v2 visual pass (B2) — the same groupBy, per raw status (the FBA board's lanes) and the "needs you" sum.
  const { statusCounts, needsYou } = fbaPlanStatusCounts(grouped.map((group) => ({ status: group.status, count: group._count._all })))
  return { plans: await planViews(prisma, page), next: rows.length > limit ? encodeCursor(page[page.length - 1]) : null, counts, statusCounts, needsYou }
}

/** The newest draft first: the one that "Add to draft" and Approve fill. */
export const NEWEST_DRAFT = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.FbaInboundPlanV2OrderByWithRelationInput[]

/** The open DRAFTS of this business for one From warehouse and Amazon market, the newest first. There is one, until a person
 *  approves a suggested send into a new draft (fba-automation/proposals.service.ts). */
export async function openDraftsOf(db: Db, sourceLocationId: string, marketplaceId: string): Promise<Array<{ id: string; name: string | null }>> {
  return db.fbaInboundPlanV2.findMany({
    where: { status: 'DRAFT', source: { not: null }, sourceLocationId, marketplaceId }, orderBy: NEWEST_DRAFT, select: { id: true, name: true },
  })
}

/**
 * The open DRAFT that every "add" fills (its id), or null: the newest one. With `productIds`, an older draft that holds all of
 * these SKUs comes first: their numbers are changed where they stand, and no SKU stands in two drafts.
 */
export async function openDraftOf(db: Db, sourceLocationId: string, marketplaceId: string, productIds: readonly string[] = []): Promise<string | null> {
  const drafts = await openDraftsOf(db, sourceLocationId, marketplaceId)
  if (drafts.length < 2 || productIds.length === 0) return drafts[0]?.id ?? null
  const lines = await db.fbaInboundPlanLine.findMany({
    where: { planRowId: { in: drafts.map((d) => d.id) }, productId: { in: [...productIds] } }, select: { planRowId: true, productId: true },
  })
  const wanted = new Set(productIds).size
  return (drafts.find((d) => new Set(lines.filter((l) => l.planRowId === d.id).map((l) => l.productId)).size === wanted) ?? drafts[0]).id
}

/** One Send-to-FBA plan with its lines, steps, options, choice and shipments; null when absent or an older wizard plan. */
export async function readPlan(planId: string): Promise<FbaPlanView | null> {
  if (typeof planId !== 'string' || planId.trim() === '') return null
  return planViewIn(prisma, planId)
}

/** Units of each product in Send-to-FBA plans UNDER WAY (sent, not closed — a draft holds nothing), not shipped yet
 *  (Σ quantity − shippedQuantity). */
export async function openPlanUnits(db: Db, productIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (productIds.length === 0) return out
  const lines = await db.fbaInboundPlanLine.findMany({
    where: { productId: { in: [...productIds] }, plan: { source: { not: null }, status: { notIn: ['DRAFT', ...FBA_CLOSED_STATUSES] } } },
    select: { productId: true, quantity: true, shippedQuantity: true, plan: { select: { status: true } } },
  })
  for (const line of lines) {
    if (!isFbaPlanUnderWay(line.plan.status)) continue
    out.set(line.productId, (out.get(line.productId) ?? 0) + Math.max(0, line.quantity - line.shippedQuantity))
  }
  return out
}

/** One product's units in one open Send-to-FBA DRAFT (a draft holds no stock, so `openPlanUnits` leaves it out). */
export interface DraftLineUnits { planId: string; sourceLocationId: string | null; marketplaceId: string | null; units: number }

/** Units of each product in open Send-to-FBA DRAFTS, one entry per draft (Σ of its lines' quantity). R-14: these are
 *  "in open plans / drafts", taken off the FBA need and off the From warehouse's free units — never in cover. */
export async function openDraftLineUnits(db: Db, productIds: readonly string[]): Promise<Map<string, DraftLineUnits[]>> {
  const out = new Map<string, DraftLineUnits[]>()
  if (productIds.length === 0) return out
  const lines = await db.fbaInboundPlanLine.findMany({
    where: { productId: { in: [...productIds] }, quantity: { gt: 0 }, plan: { source: { not: null }, status: 'DRAFT' } },
    select: { productId: true, quantity: true, plan: { select: { id: true, sourceLocationId: true, marketplaceId: true } } },
  })
  for (const line of lines) {
    const list = out.get(line.productId) ?? []
    const entry = list.find((e) => e.planId === line.plan.id)
    if (entry) entry.units += line.quantity
    else list.push({ planId: line.plan.id, sourceLocationId: line.plan.sourceLocationId, marketplaceId: line.plan.marketplaceId, units: line.quantity })
    out.set(line.productId, list)
  }
  return out
}

/** Units of each product Nexus marked shipped in Send-to-FBA plans Amazon has not started receiving (READY_TO_SHIP /
 *  SHIPPED), as the Matrix's "sent". FBA in transit is the bigger of this and Amazon's number, never the sum. */
export async function markedShippedUnits(db: Db, productIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (productIds.length === 0) return out
  const lines = await db.fbaInboundPlanLine.findMany({
    where: { productId: { in: [...productIds] }, shippedQuantity: { gt: 0 }, plan: { source: { not: null }, status: { in: ['READY_TO_SHIP', 'SHIPPED'] } } },
    select: { productId: true, shippedQuantity: true },
  })
  for (const line of lines) out.set(line.productId, (out.get(line.productId) ?? 0) + line.shippedQuantity)
  return out
}

/* ── the retired wizard's GET routes (routes/fba-inbound-v2.routes.ts): the raw rows, as they always answered ─────── */

/** GET /api/fba/inbound/v2 — every plan row (wizard and Send to FBA), newest first. */
export async function wizardPlanRows(query: { limit?: number; status?: string | null; inboundShipmentId?: string | null }) {
  const limit = Math.min(Math.max(Number.isFinite(query.limit) ? Number(query.limit) : 50, 1), 200)
  const where: Prisma.FbaInboundPlanV2WhereInput = {}
  if (query.status) where.status = query.status
  if (query.inboundShipmentId) where.inboundShipmentId = query.inboundShipmentId
  return prisma.fbaInboundPlanV2.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit })
}

/** GET /api/fba/inbound/v2/:id — one plan row with its inbound shipment; null when absent. */
export async function wizardPlanRow(id: string) {
  return prisma.fbaInboundPlanV2.findUnique({ where: { id }, include: { inboundShipment: true } })
}
