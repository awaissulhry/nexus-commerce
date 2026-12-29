import type { Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { BuyingRule, PlanInput, RequirementAction } from '@nexus/factory-domain/planning/explode'
import type { FirmSupply, PlanReservation } from '@nexus/factory-domain/planning/mrp/net'
import { itemPlanningFor } from '@nexus/factory-domain/planning/settings/items'
import { buyFromSource, sourceFor, unitsBoughtIn } from '@nexus/factory-domain/purchasing/sources/sources'
import type { SourceFacts } from '@nexus/factory-domain/purchasing/sources/sources'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { LotFacts } from '@nexus/factory-domain/planning/netting'
import { holdPlaceIds } from '../inventory/locations-depth/areas'
import { demandOpen, readDemands, RESERVATION_COLUMNS } from '../inventory/reservations/store'
import { activeSourcesOf } from '../purchasing/supplier-items/store'
import { heldByQualityHolds } from '../quality/holds/stock'
// B-W2b-20: the work orders' scheduled starts (the planning board) are their material's need days.
import { scheduledOperationStartsOf, scheduledStartsOf } from './pegging/starts' // B-W2b-GB29 (G218): + the operations' starts
// B-W2b-293 (MR1:01, MR1:02): every garment through its multi-level explosion, with the order line's options.
import type { Garments } from '@nexus/factory-domain/planning/planned-orders/multilevel'
import { standInOfHide, standInOfHoldPlace } from './held'
import { readGarments } from './planned-orders/store'
// B-W2b-306 (PLN-072): the hard pegs carried from the latest plan, and the purchase lines bought for one order line.
import { readOrderPegs } from './actions/pegs'
// B-W2b-318 (PLN-006, PLN-008, PLN-081, PLN-088): the planning rules per item and the backlog's ranks.
import { readItemRules } from './lot-sizing/inputs'
// B-W2b-GB29 (G222): the open sample work orders of no order line are demand of their own.
import { readSampleWorkOrders } from './sample-demand'
import { uncountedOf } from '@nexus/factory-domain/planning/mrp/counted'
import { dayOf, ITEM_COLUMNS, lotFactsOf, planItemOf, readDemand, readLots, readPurchases, readStock, readSupplyRules, readWorkOrders, unitsOf, type DemandRead, type ItemRow, type PlanStockRow as PlanStockOf, type PurchaseRead, type Reader, type SiteRow } from './store'

/**
 * What a run, and every live read of the plan (readiness, the shortage list), reads of a site (B-W2a-22), in one client,
 * one query after another: W1's inputs (open orders, BOMs, work orders, stock, lots, open purchase lines: ./store), and
 *
 *   reservations   the site's ACTIVE reservations of the materials (B-W2a-11), with whether their demand is still open
 *   firm supply    the firm OPEN lines of the site's latest DONE run (PLN-075): the run carries them
 *   parameters     the site's item parameters (B-W2a-16: make or buy, preferred supplier, lead times, safety stock)
 *   sources        the approved sources of the materials (B-W2a-10): the supplier a buy goes to and how it is rounded,
 *                  so the plan grid and the purchase order line agree (`buyingOf`)
 *
 * Materials with a safety stock but no demand are read too (their stock and purchase lines), for the exception list.
 * B-W2b-20: a work order on the planning board needs its material on its scheduled start (./pegging/starts).
 */

export const ITEM_PLANNING_COLUMNS = {
  id: true,
  itemId: true,
  itemColourId: true,
  method: true,
  source: true,
  supplierId: true,
  buyLeadTimeDays: true,
  makeLeadTimeDays: true,
  safetyLeadTimeDays: true,
  safetyStock: true,
  // B-W2b-318: the planning rules per item (./lot-sizing/inputs) and the order limits MIN_MAX lot sizing reads.
  minOrderQty: true,
  orderMultiple: true,
  maxOrderQty: true,
  lotSizing: true,
  fixedLotQty: true,
  lotPeriodDays: true,
  planLevel: true,
  scrapPct: true,
  yieldPct: true,
  delayDays: true,
} as const satisfies Prisma.ItemPlanningSelect
export type ItemPlanningRow = Prisma.ItemPlanningGetPayload<{ select: typeof ITEM_PLANNING_COLUMNS }>

export const FIRM_COLUMNS = {
  id: true,
  itemId: true,
  itemColourId: true,
  action: true,
  suggestedUom: true,
  supplierId: true,
  firmQuantity: true,
  firmBaseQuantity: true,
  firmDate: true,
  firmSupplierId: true,
  firmedAt: true,
  firmedById: true,
  // B-W2b-306 (PLN-072): a firm line kept for one order line is carried into that order line's own line.
  orderSpecific: true,
  reservedForLineId: true,
} as const satisfies Prisma.MaterialRequirementSelect

export interface PlanInputs {
  readonly input: PlanInput
  readonly demand: DemandRead
  readonly items: readonly ItemRow[]
  readonly purchases: readonly PurchaseRead[]
  readonly reservations: readonly PlanReservation[]
  readonly firmSupply: readonly FirmSupply[]
  readonly itemPlanning: readonly ItemPlanningRow[]
  readonly sources: readonly SourceFacts[]
  /** Material ids with a safety stock at the site and no demand in this plan. */
  readonly safetyOnlyItemIds: readonly string[]
  readonly supplierLeadTimes: ReadonlyMap<string, number | null>
  /** B-W2b-293: the order lines' explosions (planning/planned-orders `planLevelled` plans with them); null: none. */
  readonly garments: Garments | null
  /** B-W2b-306: the run it is read for supersedes this run (its firm lines and pegs are carried); null: none. */
  readonly previousRunId?: string | null
}

const quantity = (value: { toString(): string }): string => {
  const [whole, fraction = ''] = value.toString().split('.')
  return `${whole}.${(fraction + '0000').slice(0, 4)}`
}

/** The firm OPEN lines of a run: the planned orders the next run carries. */
export async function readFirmSupply(db: Reader, runId: string | null): Promise<FirmSupply[]> {
  if (runId === null) return []
  const rows = await db.materialRequirement.findMany({ where: { runId, decision: 'OPEN', firmedAt: { not: null } }, select: FIRM_COLUMNS, orderBy: { seq: 'asc' } })
  return rows.map((row) => ({
    requirementId: row.id,
    itemId: row.itemId,
    itemColourId: row.itemColourId,
    action: row.action,
    quantity: quantity(row.firmQuantity!),
    uom: row.suggestedUom,
    baseQuantity: quantity(row.firmBaseQuantity!),
    date: dayOf(row.firmDate!),
    supplierId: row.firmSupplierId,
    firmedAt: row.firmedAt!,
    firmedById: row.firmedById,
    // B-W2b-306 (PLN-072).
    orderLineId: row.orderSpecific ? row.reservedForLineId : null,
  }))
}

/** The site's ACTIVE reservations of the materials, with whether their work order or order is still open. */
export async function readReservations(db: Reader, siteId: string, itemIds: readonly string[]): Promise<PlanReservation[]> {
  if (itemIds.length === 0) return []
  const rows = await db.reservation.findMany({ where: { siteId, status: 'ACTIVE', itemId: { in: [...itemIds] } }, select: RESERVATION_COLUMNS, orderBy: { id: 'asc' } })
  const demands = await readDemands(db, rows, { withOrders: true })
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    itemColourId: row.itemColourId,
    lotId: row.lotId,
    hideId: row.hideId,
    open: new Dec(row.quantity.toString()).minus(row.issuedQuantity.toString()).toFixed(4),
    workOrderId: row.workOrderId,
    salesOrderLineId: row.salesOrderLineId,
    demandOpen: demandOpen(row, demands),
  }))
}

/** The latest DONE run of the site (the one a new run supersedes and whose firm lines it carries). */
export const latestDoneRun = (db: Reader, siteId: string) =>
  db.planningRun.findFirst({ where: { siteId, status: 'DONE' }, select: { id: true, finishedAt: true, startedAt: true }, orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }] })

/** Everything the plan of a site reads, as of `runDate`; `firmFromRunId`: the run whose firm lines are carried. */
export async function readPlanInputs(db: Reader, site: SiteRow, runDate: BusinessDate, firmFromRunId: string | null, extraDemand?: (demand: DemandRead) => Promise<DemandRead>): Promise<PlanInputs> {
  // B-W2b-301 (CTP-lite): a promise question adds its lines (not orders yet) after every real one; a run never does.
  const demand = extraDemand ? await extraDemand(await readDemand(db, site)) : await readDemand(db, site)
  const firmSupply = await readFirmSupply(db, firmFromRunId)
  // B-W2b-293: the materials of every level (and of the options' effects) are the plan's too.
  const explosion = await readGarments(db, site, demand)
  // B-W2b-GB29 (G222): the sample work orders' revisions and what was issued to them.
  const samples = await readSampleWorkOrders(db, site)
  const sampleRevisions = samples.revisions.filter((revision) => !demand.revisions.some((entry) => entry.id === revision.id))
  const demandItemIds = [...new Set([...demand.revisions.flatMap((revision) => revision.lines.map((line) => line.itemId)), ...(explosion?.itemIds ?? []), ...sampleRevisions.flatMap((revision) => revision.lines.map((line) => line.itemId))])]
  const itemPlanning = await db.itemPlanning.findMany({ where: { siteId: site.id }, select: ITEM_PLANNING_COLUMNS, orderBy: { id: 'asc' } })
  const safetyOnlyItemIds = [...new Set(itemPlanning.filter((row) => row.safetyStock !== null && row.safetyStock.gt(0) && !demandItemIds.includes(row.itemId)).map((row) => row.itemId))].sort()
  const allItemIds = [...new Set([...demandItemIds, ...firmSupply.map((firm) => firm.itemId), ...safetyOnlyItemIds])].sort()
  const allItems = allItemIds.length === 0 ? [] : await db.item.findMany({ where: { id: { in: allItemIds } }, select: ITEM_COLUMNS })
  // Sewing thread, tape by the metre: no order is short of them, so the plan does not know them (but what somebody firmed is carried).
  const uncounted = uncountedOf(allItems, itemPlanning)
  const firmed = new Set(firmSupply.map((firm) => firm.itemId))
  const items = allItems.filter((item) => !uncounted.has(item.id) || firmed.has(item.id))
  const itemIds = items.map((item) => item.id).sort()
  const workOrders = await readWorkOrders(db, site.id, demand.orderLines.map((line) => line.orderLineId))
  const read = await readStock(db, site.id, itemIds)
  const lotRows = await readLots(db, read.flatMap((entry) => (entry.lotId ? [entry.lotId] : [])))
  // B-W2a-58: stock under an ACTIVE quality hold is out of the plan (readiness, shortages, the run).
  const { stock, lots } = await withQualityHolds(db, site.id, read, lotRows.map(lotFactsOf))
  const purchases = await readPurchases(db, site.id, itemIds)
  const reservations = await readReservations(db, site.id, itemIds)
  const sources = await activeSourcesOf(db, itemIds)
  const bomSupplierIds = [...demand.revisions, ...sampleRevisions].flatMap((revision) => revision.lines.map((line) => line.supplierId)) // B-W2b-GB29 (G222)
  const candidateIds = [...bomSupplierIds, ...itemPlanning.map((row) => row.supplierId), ...sources.map((source) => source.partyId)]
  const supplyRulesOf = await readSupplyRules(db, items, candidateIds)
  const partyIds = [...new Set(candidateIds.filter((value): value is string => value !== null))]
  const parties = partyIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, leadTimeDays: true } })
  const supplierLeadTimes = new Map(parties.map((party) => [party.id, party.leadTimeDays]))
  // B-W2b-318: lot sizing, scrap and yield, the plan level and the backlog's ranks (./lot-sizing/inputs).
  const rules = await readItemRules(db, demand.orderLines, itemPlanning)
  const input: PlanInput = {
    runDate,
    orderLines: rules.orderLines,
    revisions: [...demand.revisions, ...sampleRevisions], // B-W2b-GB29 (G222): + the sample work orders' revisions
    // The ones that are not counted too: a colour that nobody chose is still said of them, with their code.
    items: allItems.map(planItemOf),
    uncounted,
    workOrderCells: workOrders.cells,
    workOrderIssues: [...workOrders.issues, ...samples.issues], // B-W2b-GB29 (G222)
    stock,
    lots,
    purchases,
    supplyRulesOf,
    reservations,
    firmSupply,
    buying: buyingOf({ companyId: site.companyId, items, itemPlanning, sources, supplierLeadTimes }),
    // B-W2b-318 (PLN-006, PLN-081).
    ...rules.hooks,
    workOrderStarts: await scheduledStartsOf(db, site),
    // B-W2b-GB29 (G218): a material is needed when the first operation that uses it starts on the board.
    operationStarts: await scheduledOperationStartsOf(db, site),
    ...(explosion ? { lineSuppliers: explosion.lineSuppliers } : {}),
    // B-W2b-306 (PLN-072): order-specific supply.
    orderSpecific: await readOrderPegs(db, site.id, firmFromRunId),
    // B-W2b-GB29 (G222): the open sample work orders of no order line.
    ...(samples.samples.length > 0 ? { sampleWorkOrders: samples.samples } : {}),
  }
  return { input, demand, items, purchases, reservations, firmSupply, itemPlanning, sources, safetyOnlyItemIds, supplierLeadTimes, garments: explosion?.garments ?? null, previousRunId: firmFromRunId }
}

/**
 * The run's choice of make or buy, supplier and suggestion (B-W2a-10's order, so the plan grid and the purchase order
 * line agree): the site's item parameters' source (MAKE or BUY) over the item's sourcing; a buy goes to the site's
 * preferred supplier, else the best approved source, else W1's (the BOM lines' or the item's default); it is rounded to
 * that supplier's source (its unit, minimum and steps) when there is one, else to W1's terms of the item.
 */
export function buyingOf(facts: {
  readonly companyId: string
  readonly items: readonly ItemRow[]
  readonly itemPlanning: readonly ItemPlanningRow[]
  readonly sources: readonly SourceFacts[]
  readonly supplierLeadTimes: ReadonlyMap<string, number | null>
}): BuyingRule {
  const itemOf = new Map(facts.items.map((item) => [item.id, item]))
  return ({ item, itemColourId, action, supplierId, quantity }) => {
    const row = itemPlanningFor(facts.itemPlanning.filter((entry) => entry.itemId === item.id), itemColourId)
    const chosenAction: RequirementAction = row?.source === 'MAKE' ? 'MAKE' : row?.source === 'BUY' ? 'BUY' : action
    if (chosenAction === 'MAKE') return { action: 'MAKE', supplierId: null, suggestion: null }
    const need = { companyId: facts.companyId, itemId: item.id, itemColourId }
    const supplier = row?.supplierId ?? sourceFor(facts.sources, need)?.partyId ?? supplierId
    const source = supplier ? sourceFor(facts.sources, need, supplier) : null
    const stored = itemOf.get(item.id)
    const units = stored ? unitsOf(stored) : item.units
    const usable = source && unitsBoughtIn(units, source.purchaseUom) ? source : null
    const suggestion = usable ? buyFromSource(quantity, units, usable, supplier ? (facts.supplierLeadTimes.get(supplier) ?? null) : null) : null
    return { action: 'BUY', supplierId: supplier, suggestion }
  }
}

/**
 * A material without lots has no lot to hold: what of it is not good lies at the site's hold place (a QUARANTINE place), and that is what
 * holds it. Such stock leaves the material's usable line for a held line of its own, under a stand-in lot the plan has no facts of, as a held
 * hide below. Lots and hides are held by their own state, wherever they lie.
 */
async function withHoldPlace(db: Reader, siteId: string, stock: readonly PlanStockOf[]): Promise<readonly PlanStockOf[]> {
  const itemIds = [...new Set(stock.flatMap((entry) => (entry.lotId === null ? [entry.itemId] : [])))]
  if (itemIds.length === 0) return stock
  const places = await holdPlaceIds(db, siteId)
  if (places.length === 0) return stock
  const at = { in: places }
  const where = { siteId, itemId: { in: itemIds }, lotId: null }
  const into = await db.stockMove.groupBy({ by: ['itemId', 'itemColourId'], where: { ...where, toLocationId: at }, _sum: { baseQuantity: true } })
  const outOf = await db.stockMove.groupBy({ by: ['itemId', 'itemColourId'], where: { ...where, fromLocationId: at }, _sum: { baseQuantity: true } })
  const next: PlanStockOf[] = [...stock]
  for (const row of into) {
    const out = outOf.find((entry) => entry.itemId === row.itemId && entry.itemColourId === row.itemColourId)
    const held = new Dec(row._sum.baseQuantity?.toString() ?? '0').minus(out?._sum.baseQuantity?.toString() ?? '0')
    const index = next.findIndex((entry) => entry.lotId === null && entry.itemId === row.itemId && entry.itemColourId === row.itemColourId)
    if (!held.gt(0) || index < 0) continue
    const entry = next[index]!
    const left = new Dec(entry.quantity.toString()).minus(held)
    next[index] = { ...entry, quantity: (left.gt(0) ? left : new Dec(0)).toFixed(4) }
    next.push({ itemId: row.itemId, itemColourId: row.itemColourId, lotId: standInOfHoldPlace(row.itemId, row.itemColourId), quantity: held.toFixed(4), hides: 0 })
  }
  return next.filter((entry) => new Dec(entry.quantity.toString()).gt(0))
}

/**
 * Quality holds (B-W2a-26) in the plan (B-W2a-58, the lead's follow-up of #973): the stock of a lot or a hide under an
 * ACTIVE quality hold is not usable, exactly as a lot that is not RELEASED is not (W1). A held lot reads as one in
 * QUARANTINE (reason QUALITY_HOLD: held, it may still become usable). A held hide of a lot that is not held leaves its
 * lot's line for a held line of its own, under a stand-in lot the plan has no facts of (netting counts such stock as
 * held). So material readiness, the shortage list and the run never count held stock; releasing the hold gives it back
 * on the next read. The stand-in never leaves the plan: no lot id of a stock line is written anywhere.
 */
export async function withQualityHolds(db: Reader, siteId: string, stock: readonly PlanStockOf[], lots: readonly LotFacts[]): Promise<{ stock: PlanStockOf[]; lots: LotFacts[] }> {
  const held = await withLotHolds(db, siteId, stock, lots)
  // Last: the stand-in of the hold place is no lot id a query could take.
  return { stock: [...(await withHoldPlace(db, siteId, held.stock))], lots: held.lots }
}

async function withLotHolds(db: Reader, siteId: string, stock: readonly PlanStockOf[], lots: readonly LotFacts[]): Promise<{ stock: PlanStockOf[]; lots: LotFacts[] }> {
  const lotIds = [...new Set(stock.flatMap((entry) => (entry.lotId ? [entry.lotId] : [])))]
  if (lotIds.length === 0) return { stock: [...stock], lots: [...lots] }
  // The hides an ACTIVE hold of the site names (few), not every hide of the site's lots.
  const hideHolds = await db.qualityHold.findMany({ where: { siteId, status: 'ACTIVE', subjectType: 'Hide' }, select: { subjectIds: true } })
  const named = [...new Set(hideHolds.flatMap((hold) => hold.subjectIds))]
  const hides = named.length === 0 ? [] : await db.hide.findMany({ where: { siteId, id: { in: named }, lotId: { in: lotIds } }, select: { id: true, lotId: true } })
  const held = await heldByQualityHolds(db, { lotIds, hideIds: hides.map((hide) => hide.id) })
  if (held.lots.size === 0 && held.hides.size === 0) return { stock: [...stock], lots: [...lots] }
  const lotFacts = lots.map((lot) => (held.lots.has(lot.id) && lot.qualityStatus === 'RELEASED' ? { ...lot, qualityStatus: 'QUARANTINE' as const } : lot))
  const heldHides = hides.filter((hide) => held.hides.has(hide.id) && !held.lots.has(hide.lotId))
  if (heldHides.length === 0) return { stock: [...stock], lots: lotFacts }
  const where = { siteId, hideId: { in: heldHides.map((hide) => hide.id) } }
  const into = await db.stockMove.groupBy({ by: ['hideId'], where: { ...where, toLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const outOf = await db.stockMove.groupBy({ by: ['hideId'], where: { ...where, fromLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const onHand = new Map<string, Decimal>()
  for (const row of into) if (row.hideId) onHand.set(row.hideId, (onHand.get(row.hideId) ?? new Dec(0)).plus(row._sum.baseQuantity?.toString() ?? '0'))
  for (const row of outOf) if (row.hideId) onHand.set(row.hideId, (onHand.get(row.hideId) ?? new Dec(0)).minus(row._sum.baseQuantity?.toString() ?? '0'))
  const next = stock.map((entry) => ({ ...entry }))
  for (const hide of heldHides) {
    const quantity = onHand.get(hide.id)
    const index = next.findIndex((entry) => entry.lotId === hide.lotId)
    if (!quantity || !quantity.gt(0) || index < 0) continue
    const entry = next[index]!
    const left = new Dec(entry.quantity.toString()).minus(quantity)
    next[index] = { ...entry, quantity: (left.gt(0) ? left : new Dec(0)).toFixed(4), hides: Math.max(0, entry.hides - 1) }
    next.push({ itemId: entry.itemId, itemColourId: entry.itemColourId, lotId: standInOfHide(hide.id), quantity: quantity.toFixed(4), hides: 1 })
  }
  return { stock: next.filter((entry) => new Dec(entry.quantity.toString()).gt(0)), lots: lotFacts }
}
