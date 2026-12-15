/**
 * FBA v3 FB-17c — the plan window's extra facts (boards design/fba-v3/F58 SKUs · Boxes · Costs, F59 states), added to
 * GET /api/fba/inbound/plans/:id only (the list read stays as it is). Read only: no Amazon call, no write.
 *
 *   lines     prepCategory (not stored: null), dangerousGoods (Product.hazmatUnNumber / hazmatClass, FB-13's rule),
 *             barcodeKind (labelOwner: NONE → MAKER_EAN, SELLER / AMAZON → FNSKU_LABEL, not set → null; FB-16's rule),
 *             newOnFba (no FNSKU known on Product nor on Amazon's shipment items: FB-16's "new SKU").
 *   boxes     the packed boxes (FbaPackedBox: the weighed kg) next to the plan's box of the same number (FB-15's
 *             `plannedBoxesOf`: planKg); a planned box nobody opened yet comes with its plan facts only.
 *   costs     Amazon's prep, box-content and item-label charges: Nexus stores none (Amazon's quotes carry only
 *             "Placement Services" fees, which `costs` already sums): null, named in comingLater.
 *   transport FB-17's `bookingOf` (the same read as GET …/plans/:id/void): bookedAt, bookedBy, voidableUntil.
 *   lastCheckedAt  the runner keeps no time of its last look at a running operation (only `nextCheckAt`): null.
 *   settled   FB-20 (F58 "Settled (Amazon)"): the stored settlement flat files (SettlementReport.rawBody) of the plan's
 *             market since the plan was made; a line counts when an id column names the plan's FBA15…, sh… or wf… id
 *             (@nexus/shared/fba-settlement). Expected = what Nexus booked or quoted (`expectedOf`); re-rated up = settled
 *             above it by more than FBA_SETTLED_TOLERANCE_CENTS. Read only: no Amazon call, no exception raised here.
 * FB-21 (the send window):
 *   transport.bookedByName  the display name of the person who booked (person-names.ts); Auto or no name → null.
 *   decision        the latest FbaSendDecision of the plan (planRowId), its checks as they were; none → null.
 *   runStopped      FB-23: the latest `fba_auto_stopped_for_plan` audit row (send.service `stopAutoPlan`), read only while the
 *                   plan waits for a person (WAITING_FOR_CHOICE, or FAILED by the stop); else null. A display name or null.
 *   placementLoads  boxes and kg per shipment of each placement option. Amazon's options do not carry them; only the
 *                   placement Amazon confirmed has boxes (FBAShipment.boxes, the same sh… id): the rest null.
 *   capacity, skuUnitsLimit  a DRAFT only: the send against this month's capacity (capacity.service) and the business
 *                   limit per SKU (auto-limits `businessLimits`).
 * A field with no stored source is null and named in `comingLater`; a number is never made up.
 */
import type { Prisma } from '@prisma/client'
import { plannedBoxesOf, unopenedPlanBoxes, type FbaPlannedBox } from '@nexus/shared/fba-packing'
import {
  fbaPlanSettled, fbaSettlementLinesFor, type FbaSettledExpected, type FbaSettledKind, type FbaSettlementLine,
} from '@nexus/shared/fba-settlement'
import { fbaAutoStopped } from '@nexus/shared/fba-send'
import type {
  FbaBarcodeKind, FbaComingLater, FbaPackingSnapshot, FbaPlacementLoad, FbaPlanBoxRow, FbaPlanDecision, FbaPlanLineView, FbaPlanServiceCosts,
  FbaPlanTransportFacts, FbaPlanView,
} from '@nexus/shared/fba-send'
import type { FbaLimitCheck } from '@nexus/shared/fba-limits'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { businessLimits } from '../fba-automation/auto-limits.service.js'
import { capacityViewOfPlan } from '../fba-automation/capacity.service.js'
import { fbaLevelOut } from '../fba-automation/common.js'
import { isHazmatProduct } from '../fba-automation/exception-facts.js'
import { bookingOf } from './booking.service.js'
import { personNames } from './person-names.js'
import { PLAN_VIEW_SELECT, planViews, type PlanViewRow } from './read.service.js'

type Db = Prisma.TransactionClient | typeof prisma

/** The fields answered null for want of a stored source, in plain words. */
export const FBA_PLAN_COMING_LATER: Readonly<Record<'prepCategory' | 'serviceCosts' | 'lastCheckedAt' | 'placementLoads' | 'capacity', FbaComingLater>> = Object.freeze({
  prepCategory: { field: 'lines[].prepCategory', words: "Amazon's prep category of each SKU is not read into Nexus yet." },
  serviceCosts: {
    field: 'serviceCosts', words: "Amazon's prep, box-content and item-label charges are not in its quotes (only placement fees are); they come with the settlement read.",
  },
  lastCheckedAt: { field: 'lastCheckedAt', words: 'Nexus does not keep the time of its last look at a running Amazon step yet; nextCheckAt says when it looks next.' },
  placementLoads: { field: 'placementLoads', words: "Amazon's placement options do not say how many boxes or kg go to each centre; Nexus reads them once the placement is confirmed." },
  capacity: { field: 'capacity', words: 'The capacity of this month could not be read for this draft (its market is not known, or the read failed).' },
})

/** FbaSendDecision.decidedBy of what Auto decided (the night run and the chain); anything else is the person. */
const AUTO_ACTOR = 'auto'

const UNKNOWN_COSTS: FbaPlanServiceCosts = Object.freeze({ prepCents: null, boxContentCents: null, itemLabelCents: null })

/** What barcode Amazon scans for a line (FB-16 `fbaItemLabelSource`: NONE = the maker's barcode). */
export function barcodeKindOf(labelOwner: string | null): FbaBarcodeKind | null {
  if (labelOwner === 'NONE') return 'MAKER_EAN'
  if (labelOwner === 'SELLER' || labelOwner === 'AMAZON') return 'FNSKU_LABEL'
  return null
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  const n = Number(typeof v === 'object' ? String(v) : v)
  return Number.isFinite(n) ? n : null
}

type PackedRow = {
  boxNumber: number; packingGroupId: string | null; contents: unknown; lengthCm: unknown; widthCm: unknown; heightCm: unknown
  weightKg: unknown; weightVerified: boolean; state: string
}

function packedContents(value: unknown): FbaPlanBoxRow['contents'] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v) => {
    const i = v as { productId?: unknown; sku?: unknown; msku?: unknown; units?: unknown }
    if (typeof i?.productId !== 'string' || typeof i.units !== 'number' || i.units <= 0) return []
    return [{ productId: i.productId, sku: typeof i.sku === 'string' ? i.sku : null, msku: typeof i.msku === 'string' ? i.msku : null, units: i.units }]
  })
}

/** Every box by number: a packed box with the plan's box of its number, then the planned boxes nobody opened. Pure. */
export function planBoxRows(packed: readonly PackedRow[], planned: readonly FbaPlannedBox[], skuOf: ReadonlyMap<string, string>): FbaPlanBoxRow[] {
  const plannedOf = new Map(planned.map((b) => [b.boxNumber, b]))
  const rows: FbaPlanBoxRow[] = packed.map((b) => {
    const contents = packedContents(b.contents)
    return {
      boxNumber: b.boxNumber, packingGroupId: b.packingGroupId, contents, units: contents.reduce((s, c) => s + c.units, 0),
      planKg: plannedOf.get(b.boxNumber)?.weightKg ?? null, weighedKg: num(b.weightKg), weightVerified: b.weightVerified,
      lengthCm: num(b.lengthCm), widthCm: num(b.widthCm), heightCm: num(b.heightCm), state: b.state,
    }
  })
  rows.push(...unopenedPlanBoxes(planned, new Set(packed.map((b) => b.boxNumber)), skuOf))
  return rows.sort((a, b) => a.boxNumber - b.boxNumber)
}

/** The most settlement reports read for one plan (each holds a whole period's flat file). */
export const FBA_SETTLED_REPORTS_MAX = 24

const centsOfMajor = (v: number) => Math.round(v * 100)
const allOwnedBy = (lines: readonly Pick<FbaPlanLineView, 'prepOwner' | 'labelOwner'>[], key: 'prepOwner' | 'labelOwner') =>
  lines.length > 0 && lines.every((l) => l[key] !== null && l[key] !== 'AMAZON')

/**
 * What Nexus expected Amazon to charge, per kind. Pure.
 *   placement  the pick's placement fees − discounts (`costs`): BOOKED once Amazon confirmed it, else QUOTED; no pick: null.
 *   transport  the booked partnered quote (`transport.amountCents`): BOOKED; a picked, unconfirmed quote: QUOTED; own carrier
 *              or no pick: null (Amazon does not carry it, or Nexus does not know the price).
 *   prep       €0 when every line's prep owner is known and not AMAZON (no Amazon prep asked for); else null.
 *   labels     €0 when every line's label owner is known and not AMAZON; else null.
 *   other      null: Nexus has no number for any other Amazon charge.
 */
export function expectedOf(view: Pick<FbaPlanView, 'costs' | 'lines'>, transport: FbaPlanTransportFacts): Record<FbaSettledKind, FbaSettledExpected> {
  const none: FbaSettledExpected = { cents: null, currency: null, basis: null }
  const costs = view.costs
  const usable = !!costs && costs.basis !== 'NONE' && !costs.mixedCurrency
  const placement: FbaSettledExpected = usable && costs!.placementFees !== null
    ? { cents: centsOfMajor(costs!.placementFees) - centsOfMajor(costs!.placementDiscounts ?? 0), currency: costs!.currency, basis: costs!.basis === 'CONFIRMED' ? 'BOOKED' : 'QUOTED' }
    : none
  const transportExp: FbaSettledExpected = transport.booked && transport.amountCents !== null
    ? { cents: transport.amountCents, currency: transport.currency, basis: 'BOOKED' }
    : usable && costs!.basis === 'CHOICE' && !costs!.ownCarrier && costs!.carrier !== null
      ? { cents: centsOfMajor(costs!.carrier), currency: costs!.currency, basis: 'QUOTED' }
      : none
  const zero: FbaSettledExpected = { cents: 0, currency: null, basis: 'NO_AMAZON_SERVICE' }
  return {
    placement,
    transport: transportExp,
    prep: allOwnedBy(view.lines, 'prepOwner') ? zero : none,
    labels: allOwnedBy(view.lines, 'labelOwner') ? zero : none,
    other: none,
  }
}

/** The plan's ids a settlement line may name: FBA15… and sh… of its shipments, and Amazon's inbound plan id. */
export function settlementIdsOf(view: Pick<FbaPlanView, 'amazonPlanId' | 'shipments'>): Set<string> {
  const ids = [view.amazonPlanId, ...view.shipments.flatMap((s) => [s.shipmentConfirmationId, s.amazonShipmentId])]
  return new Set(ids.map((v) => v?.trim() ?? '').filter((v) => v !== ''))
}

/** The settlement lines naming the plan, from the stored reports of its market since it was made. No Amazon call. */
export async function settlementLinesOf(db: Db, ids: ReadonlySet<string>, marketplaceId: string | null, since: Date): Promise<{ lines: FbaSettlementLine[]; reportsRead: number }> {
  if (ids.size === 0) return { lines: [], reportsRead: 0 }
  const reports = await db.settlementReport.findMany({
    where: { rawBody: { not: null }, endDate: { gte: since }, ...(marketplaceId ? { marketplaceId } : {}) },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }], take: FBA_SETTLED_REPORTS_MAX,
    select: { reportId: true, currencyCode: true, endDate: true, depositDate: true, rawBody: true },
  })
  const lines = reports.flatMap((r) => fbaSettlementLinesFor(r.rawBody ?? '', ids, {
    reportId: r.reportId, currency: r.currencyCode, postedAt: (r.depositDate ?? r.endDate)?.toISOString() ?? null,
  }))
  return { lines, reportsRead: reports.length }
}

/** Boxes and kg per shipment of each placement option (see the header); kg null when a box has no weight. Pure. */
export function placementLoadsOf(view: Pick<FbaPlanView, 'options' | 'shipments'>): FbaPlacementLoad[] {
  const boxesOf = new Map(view.shipments.filter((s) => s.amazonShipmentId && s.boxes.length > 0).map((s) => [s.amazonShipmentId!, s.boxes]))
  return (view.options?.placements ?? []).map((p) => ({
    placementOptionId: p.placementOptionId,
    shipments: p.shipments.map(({ shipmentId }) => {
      const boxes = boxesOf.get(shipmentId)
      const kg = boxes?.map((b) => b.weightKg)
      return {
        shipmentId, boxes: boxes?.length ?? null,
        weightKg: kg?.every((v): v is number => typeof v === 'number') ? Math.round(kg.reduce((s, v) => s + v, 0) * 100) / 100 : null,
      }
    }),
  }))
}

type DecisionRow = Prisma.FbaSendDecisionGetPayload<{ select: typeof DECISION_SELECT }>
const DECISION_SELECT = { id: true, level: true, verdict: true, checks: true, decidedAt: true, decidedBy: true } satisfies Prisma.FbaSendDecisionSelect

function decisionOf(row: DecisionRow | null, names: ReadonlyMap<string, string>): FbaPlanDecision | null {
  if (!row) return null
  const checks = (Array.isArray(row.checks) ? row.checks : []) as unknown as FbaLimitCheck[]
  const auto = row.decidedBy === AUTO_ACTOR
  return {
    id: row.id, level: fbaLevelOut(row.level), verdict: row.verdict,
    checks: checks.map((c) => ({ code: c.code, words: c.words, value: c.value ?? null, limit: c.limit ?? null, pass: c.pass ?? null })),
    decidedAt: row.decidedAt.toISOString(), decidedBy: auto ? 'AUTO' : 'PERSON', decidedByName: auto ? null : names.get(row.decidedBy) ?? null,
  }
}

/** A draft against this month's capacity; a failed read never takes the plan window down: null, named in comingLater. */
async function draftCapacity(planRowId: string, market: string | null, now: Date): Promise<FbaPlanView['capacity']> {
  if (!market) return null
  try {
    return await capacityViewOfPlan({ market, planRowId }, now)
  } catch (error) {
    logger.warn('[fba-plan-detail] capacity not read', { planRowId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/** The plan view with the window's extra facts (see the header): products, packed boxes, shipment FNSKUs, the decision, names, settlements. */
export async function planDetailOf(db: Db, row: PlanViewRow, view: FbaPlanView, now: Date = new Date()): Promise<FbaPlanView> {
  const productIds = [...new Set(row.lines.map((l) => l.productId))]
  const waitsAfterStop = row.status === 'WAITING_FOR_CHOICE' || fbaAutoStopped({ status: row.status, message: row.lastError })
  const [products, packed, shipments, decided, stop] = await Promise.all([
    productIds.length === 0 ? Promise.resolve([]) : db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, hazmatUnNumber: true, hazmatClass: true } }),
    db.fbaPackedBox.findMany({
      where: { planId: row.id }, orderBy: { boxNumber: 'asc' },
      select: { boxNumber: true, packingGroupId: true, contents: true, lengthCm: true, widthCm: true, heightCm: true, weightKg: true, weightVerified: true, state: true },
    }),
    db.fBAShipment.findMany({ where: { planRowId: row.id }, select: { items: { select: { productId: true, fnsku: true } } } }),
    db.fbaSendDecision.findFirst({ where: { planRowId: row.id }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], select: DECISION_SELECT }),
    waitsAfterStop
      ? db.auditLog.findFirst({ where: { entityType: 'FbaInboundPlanV2', entityId: row.id, action: 'fba_auto_stopped_for_plan' }, orderBy: { createdAt: 'desc' }, select: { userId: true, createdAt: true } })
      : Promise.resolve(null),
  ])
  const hazmatOf = new Map(products.map((p) => [p.id, isHazmatProduct(p)]))
  const shipmentFnsku = new Set(shipments.flatMap((s) => s.items).filter((i) => i.fnsku?.trim()).map((i) => i.productId))
  const lines = view.lines.map((line) => ({
    ...line,
    prepCategory: null,
    dangerousGoods: hazmatOf.get(line.productId) ?? null,
    barcodeKind: barcodeKindOf(line.labelOwner),
    newOnFba: !(line.fnsku?.trim() || shipmentFnsku.has(line.productId)),
  }))

  const skuOf = new Map(row.lines.map((l) => [l.productId, l.product.sku]))
  const boxes = planBoxRows(packed, plannedBoxesOf(row.packing as unknown as Pick<FbaPackingSnapshot, 'groups'> | null), skuOf)

  const booking = bookingOf(row, view.shipments.filter((s) => s.shippedAt !== null).length, now)
  const bookedPerson = booking.bookedBy === 'PERSON' ? booking.confirmedBy : null
  const names = await personNames(db, [bookedPerson, decided?.decidedBy === AUTO_ACTOR ? null : decided?.decidedBy, stop?.userId])
  const transport: FbaPlanTransportFacts = {
    booked: booking.booked, bookedAt: booking.bookedAt, bookedBy: booking.bookedBy, bookedByActor: booking.booked ? booking.confirmedBy : null,
    bookedByName: bookedPerson ? names.get(bookedPerson) ?? null : null,
    voidableUntil: booking.void.voidableUntil, carrier: booking.carrier, amountCents: booking.amountCents, currency: booking.currency,
  }

  const ids = settlementIdsOf(view)
  const found = await settlementLinesOf(db, ids, row.marketplaceId, row.createdAt)
  const settled = fbaPlanSettled({ lines: found.lines, expected: expectedOf(view, transport), reportsRead: found.reportsRead, idsKnown: ids.size > 0 })

  const placementLoads = placementLoadsOf(view)
  const draft = row.status === 'DRAFT'
  const capacity = draft ? await draftCapacity(row.id, view.market, now) : null

  return {
    ...view,
    lines,
    boxes,
    serviceCosts: { atPlacement: { ...UNKNOWN_COSTS }, booked: booking.booked ? { ...UNKNOWN_COSTS } : null },
    transport,
    lastCheckedAt: null,
    comingLater: [
      FBA_PLAN_COMING_LATER.prepCategory, FBA_PLAN_COMING_LATER.serviceCosts, FBA_PLAN_COMING_LATER.lastCheckedAt,
      ...(placementLoads.some((p) => p.shipments.some((s) => s.boxes === null)) ? [FBA_PLAN_COMING_LATER.placementLoads] : []),
      ...(draft && !capacity ? [FBA_PLAN_COMING_LATER.capacity] : []),
    ],
    settled,
    decision: decisionOf(decided, names),
    runStopped: stop ? { at: stop.createdAt.toISOString(), byName: (stop.userId && names.get(stop.userId)) || null } : null,
    placementLoads,
    capacity,
    skuUnitsLimit: draft ? (await businessLimits()).skuUnits : null,
  }
}

/** GET /api/fba/inbound/plans/:id — one Send-to-FBA plan with the window's facts; null when absent or a wizard plan. */
export async function readPlanDetail(planId: string, now: Date = new Date()): Promise<FbaPlanView | null> {
  if (typeof planId !== 'string' || planId.trim() === '') return null
  const row = await prisma.fbaInboundPlanV2.findUnique({ where: { id: planId }, select: PLAN_VIEW_SELECT })
  if (!row) return null
  const [view] = await planViews(prisma, [row], now)
  return view ? planDetailOf(prisma, row, view, now) : null
}
