import { inWords } from '@nexus/factory-domain/core/errors'
import type { FactoryClient, LocationKind, Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { NO_SUPPLY_RULES, supplyRulesFor, type SupplyRules } from '@nexus/factory-domain/planning/buy'
import {
  MADE_WORK_ORDER_STATUSES,
  OPEN_WORK_ORDER_STATUSES,
  PLANNED_ORDER_STATUSES,
  type PlanItem,
  type PlanOrderLine,
  type PlanPurchase,
  type PlanRevision,
  type PlanStock,
  type PlanWarning,
  type PlanWorkOrderCell,
  type WorkOrderIssue,
} from '@nexus/factory-domain/planning/explode'
import { OPEN_PURCHASE_STATUSES, openQuantityOf, type LotFacts } from '@nexus/factory-domain/planning/netting'
import { PRODUCTION_ORDER_KINDS } from '@nexus/factory-domain/purchasing/sample-orders/rules'
import { AWAY_PLACES } from '@nexus/factory-domain/inventory/stock-now/rows'
import type { SubcontractOrderStatus } from '@nexus/factory-domain/purchasing/subcontracting/rules'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../core/command'
import { readLinesOf } from '../product/bom/store'
// B-W2b-228 (PRD-084): a material the customer sends is not bought.
import { withoutCustomerSuppliedOf } from '../product/bom-lines/store'
// B-W2b-GB29 (G226): the accepted cutting loss for planning.
import { planningLossOf, withPlanningLoss } from './leather/planning-loss'
import { cameHidesOf, expectedOf } from '../inventory/receipts/store'

/**
 * What a planning run reads (B-W1-29), in one client: the run's command transaction for a run, a read-only client for
 * an explanation. Queries run one after another (one connection runs one query at a time). Every read names its columns.
 */

export type Reader = FactoryClient | CommandTx

/** A calendar day stored as @db.Date. */
export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
const text = (value: { toString(): string }): string => decimalText(value.toString())
const q4 = (value: { toString(): string } | Decimal): string => new Dec(value.toString()).toFixed(4)

export const SITE_COLUMNS = { id: true, companyId: true, code: true, name: true, kind: true, status: true, timezone: true } as const satisfies Prisma.SiteSelect
export type SiteRow = Prisma.SiteGetPayload<{ select: typeof SITE_COLUMNS }>

export const ITEM_COLUMNS = {
  id: true,
  code: true,
  name: true,
  kind: true,
  sourcing: true,
  baseUom: true,
  purchaseUom: true,
  purchaseFactor: true,
  consumptionUom: true,
  consumptionFactor: true,
  defaultSupplierId: true,
  leadTimeDays: true,
  minOrderQty: true,
  orderMultiple: true,
  requiresCrViTest: true,
  isPpeComponent: true,
  currency: true,
} as const satisfies Prisma.ItemSelect
export type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_COLUMNS }>

export const unitsOf = (item: ItemRow) => ({
  baseUom: item.baseUom,
  purchaseUom: item.purchaseUom,
  purchaseFactor: text(item.purchaseFactor),
  consumptionUom: item.consumptionUom,
  consumptionFactor: text(item.consumptionFactor),
})

export const planItemOf = (item: ItemRow): PlanItem => ({ id: item.id, code: item.code, sourcing: item.sourcing, units: unitsOf(item), defaultSupplierId: item.defaultSupplierId })

/** The supplier's terms for the items (Item.leadTimeDays, minOrderQty, orderMultiple; Party.leadTimeDays): ./buy supplyRulesFor. */
export async function readSupplyRules(db: Reader, items: readonly ItemRow[], supplierIds: Iterable<string | null>): Promise<(itemId: string, supplierId: string | null) => SupplyRules> {
  const ids = [...new Set([...items.flatMap((item) => (item.defaultSupplierId ? [item.defaultSupplierId] : [])), ...[...supplierIds].filter((value): value is string => value !== null)])]
  const parties = ids.length === 0 ? [] : await db.party.findMany({ where: { id: { in: ids } }, select: { id: true, leadTimeDays: true } })
  const partyOf = new Map(parties.map((party) => [party.id, party]))
  const itemOf = new Map(items.map((item) => [item.id, item]))
  return (itemId, supplierId) => {
    const item = itemOf.get(itemId)
    if (!item) return NO_SUPPLY_RULES
    const chosen = supplierId ?? item.defaultSupplierId
    return supplyRulesFor(
      { defaultSupplierId: item.defaultSupplierId, leadTimeDays: item.leadTimeDays, minOrderQty: item.minOrderQty === null ? null : text(item.minOrderQty), orderMultiple: item.orderMultiple === null ? null : text(item.orderMultiple) },
      chosen ? (partyOf.get(chosen) ?? { id: chosen, leadTimeDays: null }) : null,
    )
  }
}

// ---- demand -----------------------------------------------------------------------------------------------------------

export interface DemandRead {
  readonly orderLines: PlanOrderLine[]
  readonly revisions: PlanRevision[]
  /** Order lines of the company that have no making site while it has several plants: not planned. */
  readonly unplaced: PlanWarning[]
  /**
   * B-W2b-GB29 (G223): the option values chosen on lines that are no order lines yet (a promise's quote or calculator line,
   * promise/store `withPromiseLines`), by the line's id: the explosion configures them as an order line's
   * SalesOrderLineOption rows configure it (planned-orders/store `readGarments`). Left out: none.
   */
  readonly chosenOptions?: ReadonlyMap<string, readonly string[]>
}

/**
 * The open order lines planned at the site (CONFIRMED, IN_PRODUCTION and, B-OO-016, PARTLY_SHIPPED orders of its company,
 * factory-domain planning/explode `PLANNED_ORDER_STATUSES`): those made at the site,
 * and those with no making site yet when the site is its company's only ACTIVE plant (else they are listed, not planned).
 * Each with the revision to explode: the line's own, else the style's RELEASED one.
 */
export async function readDemand(db: Reader, site: SiteRow): Promise<DemandRead> {
  const plants = await db.site.count({ where: { companyId: site.companyId, kind: 'PLANT', status: 'ACTIVE' } })
  const onlyPlant = plants === 1 && site.kind === 'PLANT' && site.status === 'ACTIVE'
  const rows = await db.salesOrderLine.findMany({
    where: { takenOut: false, companyId: site.companyId, order: { status: { in: [...PLANNED_ORDER_STATUSES] } }, OR: [{ siteId: site.id }, { siteId: null }] },
    select: {
      id: true,
      orderId: true,
      seq: true,
      kind: true,
      partyId: true,
      styleId: true,
      styleRevisionId: true,
      colourwayId: true,
      baseSize: true,
      siteId: true,
      requestedDate: true,
      promiseDate: true,
      order: { select: { number: true, requestedDate: true, promiseDate: true } },
      sizes: { select: { size: true, quantity: true } },
    },
    orderBy: [{ orderId: 'asc' }, { seq: 'asc' }],
  })
  const unplaced: PlanWarning[] = []
  const placed = rows.filter((row) => {
    if (row.siteId === site.id || onlyPlant) return true
    unplaced.push({
      code: 'NO_SITE',
      ...inWords(`${row.order.number} line ${row.seq} is not planned: its making site is not chosen yet and the company has several plants.`, `La riga ${row.seq} di ${row.order.number} non è pianificata: il suo stabilimento non è ancora scelto e la società ne ha più di uno.`),
      orderId: row.orderId,
      orderLineId: row.id,
    })
    return false
  })
  const styleIds = [...new Set(placed.map((row) => row.styleId))]
  const released = styleIds.length === 0 ? [] : await db.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: 'RELEASED' }, select: { id: true, styleId: true }, orderBy: { revision: 'desc' } })
  const releasedOf = new Map<string, string>()
  for (const revision of released) if (!releasedOf.has(revision.styleId)) releasedOf.set(revision.styleId, revision.id)
  const styles = styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, baseSize: true } })
  const baseSizeOf = new Map(styles.map((style) => [style.id, style.baseSize]))

  const orderLines: PlanOrderLine[] = placed.map((row) => {
    const due = row.promiseDate ?? row.requestedDate ?? row.order.promiseDate ?? row.order.requestedDate
    const mtmSize = row.baseSize ?? baseSizeOf.get(row.styleId) ?? null
    return {
      orderId: row.orderId,
      orderNumber: row.order.number,
      orderLineId: row.id,
      lineSeq: row.seq,
      styleId: row.styleId,
      colourwayId: row.colourwayId,
      revisionId: row.styleRevisionId ?? releasedOf.get(row.styleId) ?? null,
      sizes: row.kind === 'MADE_TO_MEASURE' ? (mtmSize ? [{ size: mtmSize, pieces: 1 }] : []) : row.sizes.map((size) => ({ size: size.size, pieces: size.quantity })),
      dueDate: due ? dayOf(due) : null,
      // B-W2a-22: the pegging names the line with its party; a made-to-measure unit is pegged to the line, not a size.
      partyId: row.partyId,
      madeToMeasure: row.kind === 'MADE_TO_MEASURE',
    }
  })
  // gh-s4 (glitch hunt SW-5): every revision's lines in one read of each kind, then without the customer's material (one read).
  const revisionIds = [...new Set(orderLines.flatMap((line) => (line.revisionId ? [line.revisionId] : [])))].sort()
  const linesOf = await withoutCustomerSuppliedOf(db, await readLinesOf(db, revisionIds))
  const revisions: PlanRevision[] = revisionIds.map((revisionId) => ({ id: revisionId, lines: linesOf.get(revisionId) ?? [] }))
  // B-W2b-GB29 (G226): an accepted cutting loss decided after a released revision's release reaches its leather lines.
  const loss = await planningLossOf(db, revisions.map((revision) => revision.id), revisions.flatMap((revision) => revision.lines.map((line) => line.itemId)))
  for (const [index, revision] of revisions.entries()) revisions[index] = { ...revision, lines: withPlanningLoss(loss, revision.id, revision.lines) }
  return { orderLines, revisions, unplaced }
}

// ---- work orders ------------------------------------------------------------------------------------------------------

/** The site's work order cells that make these order lines (open and made ones), and what was issued to the open ones. */
export async function readWorkOrders(db: Reader, siteId: string, orderLineIds: readonly string[]): Promise<{ cells: PlanWorkOrderCell[]; issues: WorkOrderIssue[] }> {
  if (orderLineIds.length === 0) return { cells: [], issues: [] }
  const rows = await db.workOrderSize.findMany({
    // B-W2a-12: a REPAIR work order's cell repairs a sold garment; it is not production of the line.
    where: { siteId, salesOrderLineId: { in: [...orderLineIds] }, workOrder: { status: { in: [...OPEN_WORK_ORDER_STATUSES, ...MADE_WORK_ORDER_STATUSES] }, kind: { not: 'REPAIR' } } },
    select: { workOrderId: true, salesOrderLineId: true, size: true, quantity: true, workOrder: { select: { number: true, status: true } } },
    orderBy: [{ workOrderId: 'asc' }, { size: 'asc' }],
  })
  // B-W2b-275: the query asks for cells of these lines (a SAMPLE cell may name none).
  const cells: PlanWorkOrderCell[] = rows.flatMap((row) =>
    row.salesOrderLineId === null ? [] : [{ workOrderId: row.workOrderId, workOrderNumber: row.workOrder.number, status: row.workOrder.status, orderLineId: row.salesOrderLineId, size: row.size, pieces: row.quantity }],
  )
  const open = [...new Set(cells.filter((cell) => OPEN_WORK_ORDER_STATUSES.includes(cell.status)).map((cell) => cell.workOrderId))]
  return { cells, issues: await issuedTo(db, siteId, open) }
}

/** B-W2b-GB29 (G222): what was issued to these open work orders, net of returns, per material and colour (also a sample's). */
export async function issuedTo(db: Reader, siteId: string, open: readonly string[]): Promise<WorkOrderIssue[]> {
  if (open.length === 0) return []
  // Net issued per work order, material and colour: moves that leave a location for the work order, less moves that
  // come back from it (returns, and reversals of issues).
  const by = ['workOrderId', 'itemId', 'itemColourId'] as const
  const out = await db.stockMove.groupBy({ by: [...by], where: { siteId, workOrderId: { in: [...open] }, fromLocationId: { not: null }, toLocationId: null }, _sum: { baseQuantity: true } })
  const back = await db.stockMove.groupBy({ by: [...by], where: { siteId, workOrderId: { in: [...open] }, fromLocationId: null, toLocationId: { not: null } }, _sum: { baseQuantity: true } })
  const net = new Map<string, { workOrderId: string; itemId: string; itemColourId: string | null; quantity: Decimal }>()
  const add = (row: (typeof out)[number], sign: 1 | -1) => {
    const key = `${row.workOrderId}|${row.itemId}|${row.itemColourId ?? '-'}`
    const quantity = new Dec(row._sum.baseQuantity?.toString() ?? '0')
    const entry = net.get(key) ?? { workOrderId: row.workOrderId!, itemId: row.itemId, itemColourId: row.itemColourId, quantity: ZERO }
    net.set(key, { ...entry, quantity: entry.quantity.plus(sign === 1 ? quantity : quantity.negated()) })
  }
  for (const row of out) add(row, 1)
  for (const row of back) add(row, -1)
  // What its kit has at a workshop is with its work already: nobody finds it free (readStock), and it is not bought a second time.
  for (const row of await atWorkshopsFor(db, siteId)) {
    if (!open.includes(row.workOrderId)) continue
    const key = `${row.workOrderId}|${row.itemId}|${row.itemColourId ?? '-'}`
    const entry = net.get(key) ?? { workOrderId: row.workOrderId, itemId: row.itemId, itemColourId: row.itemColourId, quantity: ZERO }
    net.set(key, { ...entry, quantity: entry.quantity.plus(row.quantity) })
  }
  return [...net.values()].filter((entry) => entry.quantity.gt(0)).map((entry) => ({ ...entry, quantity: q4(entry.quantity) }))
}

/** A closed job too: what it used and nobody booked is with its work order, never to be bought a second time. */
const KIT_OUT = ['ISSUED', 'AT_WORKSHOP', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'] as const satisfies readonly SubcontractOrderStatus[]

/** The key of a move that a receipt from a workshop writes (purchasing/subcontracting/receive.ts). */
const RECEIVED_BACK = 'purchasing.subcontract.receive:'

/**
 * What still lies at the workshops for each work order: of each kit's line what was sent and is neither used, nor lost, nor back in our house
 * (used there it is issued to the work order, sent back it is on our shelf again), and never more than the workshop's place holds. A kit line
 * stays SENT for good, so the whole of it is never what is out: two jobs with one lot at one workshop would take each other's.
 */
export async function atWorkshopsFor(db: Reader, siteId: string): Promise<WorkOrderIssue[]> {
  const lines = await db.subcontractKitLine.findMany({
    where: { siteId, status: 'SENT', subcontractOrder: { is: { status: { in: [...KIT_OUT] } } } },
    select: KIT_LINE_OUT,
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
  })
  if (lines.length === 0) return []
  const places = [...new Set(lines.map((line) => line.subcontractOrder.locationId))]
  const by = ['itemId', 'itemColourId', 'lotId'] as const
  const itemId = { in: [...new Set(lines.map((line) => line.itemId))] }
  const into = await db.stockMove.groupBy({ by: ['toLocationId', ...by], where: { siteId, itemId, toLocationId: { in: places } }, _sum: { baseQuantity: true } })
  const outOf = await db.stockMove.groupBy({ by: ['fromLocationId', ...by], where: { siteId, itemId, fromLocationId: { in: places } }, _sum: { baseQuantity: true } })
  const keyAt = (locationId: string, row: { itemId: string; itemColourId: string | null; lotId: string | null }) => [locationId, row.itemId, row.itemColourId ?? '-', row.lotId ?? '-'].join('|')
  const left = new Map<string, Decimal>()
  for (const row of into) left.set(keyAt(row.toLocationId!, row), new Dec(row._sum.baseQuantity?.toString() ?? '0'))
  for (const row of outOf) left.set(keyAt(row.fromLocationId!, row), (left.get(keyAt(row.fromLocationId!, row)) ?? ZERO).minus(row._sum.baseQuantity?.toString() ?? '0'))
  const lying = lines.filter((line) => (left.get(keyAt(line.subcontractOrder.locationId, line)) ?? ZERO).gt(0))
  const out = await stillOutOf(db, siteId, lying)
  return lying.flatMap((line) => {
    const key = keyAt(line.subcontractOrder.locationId, line)
    const there = left.get(key) ?? ZERO
    const quantity = Dec.min(there, out.get(line.id) ?? ZERO)
    if (!quantity.gt(0)) return []
    left.set(key, there.minus(quantity))
    return [{ workOrderId: line.subcontractOrder.workOrderId, itemId: line.itemId, itemColourId: line.itemColourId, quantity: q4(quantity) }]
  })
}

const KIT_LINE_OUT = {
  id: true,
  itemId: true,
  itemColourId: true,
  lotId: true,
  hideId: true,
  quantity: true,
  baseQuantity: true,
  subcontractOrder: { select: { id: true, number: true, locationId: true, workOrderId: true } },
} as const satisfies Prisma.SubcontractKitLineSelect

/** Per sent kit line, in base units: sent, less what the workshop used or lost (as booked), less what came back into the house (booked or not). */
async function stillOutOf(db: Reader, siteId: string, lines: readonly Prisma.SubcontractKitLineGetPayload<{ select: typeof KIT_LINE_OUT }>[]): Promise<ReadonlyMap<string, Decimal>> {
  if (lines.length === 0) return new Map()
  const orders = new Map(lines.map((line) => [line.subcontractOrder.id, line.subcontractOrder]))
  const booked = new Map((await db.subcontractConsumption.groupBy({ by: ['kitLineId'], where: { kitLineId: { in: lines.map((line) => line.id) } }, _sum: { usedQuantity: true, scrappedQuantity: true } })).map((row) => [row.kitLineId, new Dec(row._sum.usedQuantity?.toString() ?? '0').plus(row._sum.scrappedQuantity?.toString() ?? '0')]))
  // The material a receipt brought back: named by the receipt, on an older one by the order's number.
  const receipts = await db.subcontractReceipt.findMany({ where: { subcontractOrderId: { in: [...orders.keys()] } }, select: { subcontractOrderId: true, returnMoveIds: true } })
  const orderOf = new Map(receipts.flatMap((receipt) => receipt.returnMoveIds.map((id) => [id, receipt.subcontractOrderId] as const)))
  const back = await db.stockMove.findMany({
    where: {
      siteId,
      fromLocationId: { in: [...new Set([...orders.values()].map((order) => order.locationId))] },
      reversals: { none: {} },
      OR: [{ id: { in: [...orderOf.keys()] } }, { idempotencyKey: { startsWith: RECEIVED_BACK }, reference: { in: [...orders.values()].map((order) => order.number) } }],
    },
    select: { id: true, fromLocationId: true, reference: true, itemId: true, itemColourId: true, lotId: true, hideId: true, baseQuantity: true },
  })
  const goods = (orderId: string, row: { itemId: string; itemColourId: string | null; lotId: string | null; hideId: string | null }) => [orderId, row.itemId, row.itemColourId ?? '-', row.lotId ?? '-', row.hideId ?? '-'].join('|')
  const came = new Map<string, Decimal>()
  for (const move of back) {
    const orderId = orderOf.get(move.id) ?? [...orders.values()].find((order) => order.number === move.reference && order.locationId === move.fromLocationId)?.id
    if (orderId) came.set(goods(orderId, move), (came.get(goods(orderId, move)) ?? ZERO).plus(move.baseQuantity.toString()))
  }
  // Lines of the same goods of one job share what came back.
  return new Map(
    lines.map((line) => {
      const [sent, base, used] = [new Dec(line.quantity.toString()), new Dec(line.baseQuantity.toString()), booked.get(line.id) ?? ZERO]
      const rest = Dec.max(ZERO, base.minus(sent.isZero() ? used : used.times(base).div(sent)))
      const key = goods(line.subcontractOrder.id, line)
      const taken = Dec.min(rest, came.get(key) ?? ZERO)
      came.set(key, (came.get(key) ?? ZERO).minus(taken))
      return [line.id, rest.minus(taken)]
    }),
  )
}

// ---- stock and lots ---------------------------------------------------------------------------------------------------

export type PlanStockRow = PlanStock

/**
 * The site's stock of these items, per colour and lot (on hand above 0), with the hides that hold it: what somebody here can take for our
 * work. Not in it: what lies outside the house (at a workshop, a customer, on a lorry between two plants) and what a customer owns, save
 * that customer's own for `forPartyId`'s work.
 */
export async function readStock(db: Reader, siteId: string, itemIds: readonly string[] | null, forPartyId: string | null = null): Promise<PlanStock[]> {
  if (itemIds !== null && itemIds.length === 0) return []
  const ours: Prisma.StockMoveWhereInput = { OR: [{ lotId: null }, { lot: { is: { ownerPartyId: null } } }, ...(forPartyId ? [{ lot: { is: { ownerPartyId: forPartyId } } }] : [])] }
  const where: Prisma.StockMoveWhereInput = { AND: [{ siteId, ...(itemIds === null ? {} : { itemId: { in: [...itemIds] } }) }, ours] }
  const here: Prisma.LocationWhereInput = { kind: { notIn: [...AWAY_PLACES] as LocationKind[] } }
  const by = ['itemId', 'itemColourId', 'lotId', 'hideId'] as const
  const into = await db.stockMove.groupBy({ by: [...by], where: { AND: [where, { toLocation: { is: here } }] }, _sum: { baseQuantity: true } })
  const outOf = await db.stockMove.groupBy({ by: [...by], where: { AND: [where, { fromLocation: { is: here } }] }, _sum: { baseQuantity: true } })
  const perHide = new Map<string, { itemId: string; itemColourId: string | null; lotId: string | null; hideId: string | null; quantity: Decimal }>()
  const add = (row: (typeof into)[number], sign: 1 | -1) => {
    const key = [row.itemId, row.itemColourId ?? '-', row.lotId ?? '-', row.hideId ?? '-'].join('|')
    const quantity = new Dec(row._sum.baseQuantity?.toString() ?? '0')
    const entry = perHide.get(key) ?? { itemId: row.itemId, itemColourId: row.itemColourId, lotId: row.lotId, hideId: row.hideId, quantity: ZERO }
    perHide.set(key, { ...entry, quantity: entry.quantity.plus(sign === 1 ? quantity : quantity.negated()) })
  }
  for (const row of into) add(row, 1)
  for (const row of outOf) add(row, -1)
  const perLot = new Map<string, { itemId: string; itemColourId: string | null; lotId: string | null; quantity: Decimal; hides: number }>()
  for (const entry of perHide.values()) {
    if (!entry.quantity.gt(0)) continue
    const key = [entry.itemId, entry.itemColourId ?? '-', entry.lotId ?? '-'].join('|')
    const lot = perLot.get(key) ?? { itemId: entry.itemId, itemColourId: entry.itemColourId, lotId: entry.lotId, quantity: ZERO, hides: 0 }
    perLot.set(key, { ...lot, quantity: lot.quantity.plus(entry.quantity), hides: lot.hides + (entry.hideId ? 1 : 0) })
  }
  return [...perLot.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, lot]) => ({ itemId: lot.itemId, itemColourId: lot.itemColourId, lotId: lot.lotId, quantity: q4(lot.quantity), hides: lot.hides }))
}

export const LOT_COLUMNS = { id: true, code: true, qualityStatus: true, requiresCrViTest: true, crViStatus: true, qualityNote: true, receivedAt: true, qualityDecidedAt: true } as const satisfies Prisma.LotSelect
export type LotRow = Prisma.LotGetPayload<{ select: typeof LOT_COLUMNS }>

export async function readLots(db: Reader, lotIds: readonly string[]): Promise<LotRow[]> {
  const ids = [...new Set(lotIds)]
  return ids.length === 0 ? [] : db.lot.findMany({ where: { id: { in: ids } }, select: LOT_COLUMNS })
}

export const lotFactsOf = (lot: LotRow): LotFacts => ({ id: lot.id, qualityStatus: lot.qualityStatus, requiresCrViTest: lot.requiresCrViTest, crViStatus: lot.crViStatus })

// ---- open purchase orders ---------------------------------------------------------------------------------------------

export interface PurchaseRead extends PlanPurchase {
  readonly purchaseOrderId: string
  readonly purchaseOrderStatus: string
  readonly seq: number
  readonly confirmed: boolean
}

/** The site's open purchase order lines of these items, with what they still bring (confirmed or ordered, less posted receipts). */
export async function readPurchases(db: Reader, siteId: string, itemIds: readonly string[]): Promise<PurchaseRead[]> {
  if (itemIds.length === 0) return []
  const lines = await db.purchaseOrderLine.findMany({
    // B-W2a-22: a cancelled or closed-short line (W2a wave 3, SCM-059/060) brings nothing more.
    // B-W2b-347 (SCM-043): production orders only; a sample order (kind SAMPLE) is development buying, never netted.
    where: { siteId, itemId: { in: [...itemIds] }, cancelledAt: null, closedShortAt: null, purchaseOrder: { status: { in: [...OPEN_PURCHASE_STATUSES] }, kind: { in: [...PRODUCTION_ORDER_KINDS] } } },
    select: {
      id: true,
      seq: true,
      itemId: true,
      itemColourId: true,
      quantity: true,
      baseQuantity: true,
      confirmedQuantity: true,
      uom: true,
      needDate: true,
      confirmedDate: true,
      purchaseOrderId: true,
      purchaseOrder: { select: { number: true, status: true } },
    },
    orderBy: [{ purchaseOrderId: 'asc' }, { seq: 'asc' }],
  })
  const received =
    lines.length === 0
      ? []
      : await db.goodsReceiptLine.groupBy({ by: ['purchaseOrderLineId'], where: { purchaseOrderLineId: { in: lines.map((line) => line.id) }, receipt: { status: 'POSTED' } }, _sum: { baseQuantity: true } })
  const receivedOf = new Map(received.map((row) => [row.purchaseOrderLineId, row._sum.baseQuantity?.toString() ?? '0']))
  const hides = await cameHidesOf(db, lines)
  /** What it still brings: as the receipts say it (leather an order counts brings nothing more after its last hide). */
  const openOf = (line: (typeof lines)[number]): string => {
    const came = new Dec(receivedOf.get(line.id) ?? '0')
    if (line.uom === 'HIDE') return Dec.max(0, expectedOf({ ...line, cameHides: hides.get(line.id) ?? null }, came).minus(came)).toFixed(4)
    return openQuantityOf({ quantity: line.quantity.toString(), baseQuantity: line.baseQuantity.toString(), confirmedQuantity: line.confirmedQuantity === null ? null : line.confirmedQuantity.toString(), received: came.toString() })
  }
  return lines.map((line) => ({
    purchaseOrderId: line.purchaseOrderId,
    purchaseOrderNumber: line.purchaseOrder.number,
    purchaseOrderStatus: line.purchaseOrder.status,
    purchaseOrderLineId: line.id,
    seq: line.seq,
    itemId: line.itemId,
    itemColourId: line.itemColourId,
    confirmed: line.confirmedDate !== null || line.confirmedQuantity !== null,
    openQuantity: openOf(line),
    dueDate: dayOf(line.confirmedDate ?? line.needDate),
  }))
}
