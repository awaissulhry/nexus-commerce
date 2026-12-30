import type { Prisma, Uom } from '@nexus/factory-db'
import { receiptAskedAgain } from '@nexus/factory-domain/inventory/receipts/released'
import { stoppedBy } from './refusals'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import {
  lineDifference,
  lotStateWords,
  reversalBlockers,
  reversalRefusal,
  REVERSAL_OTHER_CUSTOMER,
  REVERSAL_OTHER_SITE,
  type HoldReason,
  type ReversalBlockerCode,
} from '@nexus/factory-domain/inventory/receipts/rules'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../../core/context'
import { workerGateFor, workerGatesFor, workersAmong } from '../../people/privacy/worker-gate'
import { mayAt, officeContextOf, seesCost, type StockContext } from '../ledger/access'
// FR-1c (the brand wall): a blocker names a work order only to a reader who reaches it.
import { workOrderReach } from '../trace/wall'
import { seesEveryCustomer } from '../../quality/wall'
// B-W2b-GF5 (G140): the record and what is expected show the tolerance the receipt decides with.
import { differenceTolerance, lineTolerancesOf, toleranceShown, underShown } from '../../purchasing/receiving'
import { expectedLineWhere, expectedOrdersOf, receiptBarWhere, receiptsOf } from './filters' // N33
import {
  byId,
  ddtPhotosOf,
  dec,
  discrepancyCounts,
  HIDE_COLUMNS,
  ids,
  LOT_COLUMNS,
  readColours,
  readEarlierLots, // owr-gh-s2-walk2-receipt (E23)
  readItems,
  readOrderLines,
  readReceiptMoves,
  RECEIPT_COLUMNS,
  RECEIPT_LINE_COLUMNS,
  type LotRow,
  type ReceiptMoveRow,
  type ReceiptRow,
  type Reader,
} from './store'
import { groupToday, type GroupToday } from '../../../core/today'
import { serverClock } from '../../../core/time'
import { expectedOf, hidesExpected } from './store'
import { ownLotsWaiting } from '../../quality/lab/own'

/**
 * The goods receipts' reads (B-W1-32; A2 SCR-063 Receipts, SCR-061 Lots, SCR-062 Hides): the list, the record (its lines
 * against the order, its lots with their quality in words, whether it may be reversed and what used its stock), its lots
 * with every hide one by one, and the order lines still expected at a site. Office only (inventory.stock.view; a
 * goods-in tablet reads through modules/inventory/receiving, B-W1-33). Values only for the cost grain. Every read here selects no relation, so the
 * record is built the same way inside the receipt's command and outside it.
 */

const day = (value: Date | null): string | null => (value === null ? null : businessDate(value, 'UTC'))
const iso = (value: Date | null): string | null => (value === null ? null : toUtcIso(value))
const sumOf = (values: Iterable<Decimal>): Decimal => [...values].reduce((sum, value) => sum.plus(value), ZERO)

/** The receipt the caller may see (another company's or site's: not found). */
export async function visibleReceipt(caller: CommandCaller, receiptId: string, permission: Permission = INVENTORY_STOCK_VIEW): Promise<{ context: StockContext; receipt: ReceiptRow }> {
  const context = officeContextOf(caller)
  const receipt = isUuid(receiptId) ? await caller.withClient((client) => client.goodsReceipt.findUnique({ where: { id: receiptId }, select: RECEIPT_COLUMNS })) : null
  // owr-s5-gh-walls (S5-01, the brand wall): the receipt's party is its supplier (a customer's own goods: that customer; an order to a
  // customer who also supplies: that customer), as the expected lines (op-fx10) and the posting (record.ts B-PR-10) wall it.
  if (!receipt || !mayAt(context, permission, receipt) || !reachesSupplier(context, permission, receipt)) throw new NotFoundError('Goods receipt not found.')
  return { context, receipt }
}

/** owr-s5-gh-walls (S5-01): may the caller meet this receipt's supplier (its party)? The system passes. */
export function reachesSupplier(context: StockContext, permission: Permission, receipt: { readonly companyId: string; readonly siteId: string; readonly supplierId: string }): boolean {
  if (context.audience === 'system') return true
  return can(actorOf(context), permission, { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId })
}

/** A lot's holds while it is in quarantine, from what it carries. */
export function holdsOf(lot: Pick<LotRow, 'qualityStatus' | 'requiresCrViTest' | 'crViStatus' | 'qualityNote'>, isPpeComponent: boolean): HoldReason[] {
  if (lot.qualityStatus !== 'QUARANTINE') return []
  const holds: HoldReason[] = []
  if (lot.requiresCrViTest && lot.crViStatus !== 'PASS') holds.push('CR_VI_TEST')
  if (isPpeComponent) holds.push('PPE_CERTIFICATE')
  if (lot.qualityNote) holds.push('QUALITY_HOLD')
  return holds
}

export function lotView(lot: LotRow, facts: { readonly isPpeComponent: boolean; readonly baseQuantity: Decimal; readonly hideCount: number }) {
  const crViLimitMgKg = lot.crViLimitMgKg === null ? null : lot.crViLimitMgKg.toFixed(3)
  return {
    id: lot.id,
    code: lot.code,
    supplierLotRef: lot.supplierLotRef,
    dyeBatch: lot.dyeBatch,
    shade: lot.shade,
    receivedAt: iso(lot.receivedAt),
    qualityStatus: lot.qualityStatus,
    qualityNote: lot.qualityNote,
    requiresCrViTest: lot.requiresCrViTest,
    crViStatus: lot.crViStatus,
    crViLimitMgKg,
    holds: holdsOf(lot, facts.isPpeComponent),
    words: lotStateWords({
      qualityStatus: lot.qualityStatus,
      requiresCrViTest: lot.requiresCrViTest,
      crViStatus: lot.crViStatus,
      crViLimitMgKg,
      holdNote: lot.qualityStatus === 'QUARANTINE' ? lot.qualityNote : null,
      isPpeComponent: facts.isPpeComponent,
    }),
    baseQuantity: quantityText(facts.baseQuantity),
    hideCount: facts.hideCount,
  }
}

/** The values of these moves (the cost grain), one currency; null when unvalued or mixed. */
async function valueOf(db: Reader, moveIds: readonly string[]): Promise<Map<string, { currency: string; valueAmount: number }>> {
  const rows = moveIds.length === 0 ? [] : await db.stockValuation.findMany({ where: { moveId: { in: [...moveIds] } }, select: { moveId: true, currency: true, valueAmount: true } })
  return new Map(rows.map((row) => [row.moveId, { currency: row.currency, valueAmount: row.valueAmount }]))
}
function total(values: readonly ({ currency: string; valueAmount: number } | undefined)[]) {
  if (values.length === 0 || values.some((entry) => entry === undefined)) return null
  const currencies = new Set(values.map((entry) => entry!.currency))
  if (currencies.size !== 1) return null
  return { currency: [...currencies][0]!, valueAmount: asMoney('cost', values.reduce((sum, entry) => sum + entry!.valueAmount, 0)) }
}

// ---- what used a receipt's stock -----------------------------------------------------------------------------------------------

export interface Blockers {
  readonly receiptLocation: string
  readonly blockers: {
    readonly code: ReversalBlockerCode
    readonly path: string
    readonly message: string
    /** The work order number, the location code or the move's reason (as the message names it). */
    readonly where: string
    /** The lots and hides of this group, by their codes (a screen says the group in its own words). */
    readonly items: { readonly kind: 'LOT' | 'HIDE'; readonly code: string }[]
  }[]
  readonly message: string | null
}

/**
 * How the stock a receipt brought was touched since it was posted (factory-domain reversalBlockers): every other move of
 * its lots (lot-tracked) and hides (leather), per place. Untracked material has no key of its own: the ledger's balance
 * check refuses its mirror when the stock is gone.
 * FR-1c (the brand wall): for `actor` limited to some customers, another customer's work order (trace/wall workOrderReach) is named
 * REVERSAL_OTHER_CUSTOMER, one of a customer they reach at a site they do not REVERSAL_OTHER_SITE, never by its number (several
 * read as one); without an actor, or for a person who reaches every customer, as before. The receipt's own lots need no wall here:
 * a customer's receipt (receipts/customer.ts) is that customer's (supplierId) and its lots are its own (ownerPartyId), and
 * visibleReceipt already asks for that party.
 */
export async function blockersOf(db: Reader, moves: readonly ReceiptMoveRow[], actor: Actor | null = null): Promise<Blockers> {
  const tracked = moves.filter((move) => move.lotId !== null)
  const locationIds = ids(moves.map((move) => move.toLocationId))
  // A delivery put in stock in one press lies where each material belongs: every place it went to is named.
  const receiptPlaces = locationIds.length > 0 ? new Map((await db.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, code: true } })).map((row) => [row.id, row.code])) : new Map<string, string>()
  const receiptLocation = locationIds.flatMap((id) => receiptPlaces.get(id) ?? []).join(' / ')
  if (tracked.length === 0) return { receiptLocation, blockers: [], message: null }
  const own = moves.map((move) => move.id)
  const others = await db.stockMove.findMany({
    where: { lotId: { in: ids(tracked.map((move) => move.lotId)) }, id: { notIn: own }, OR: [{ reversalOfId: null }, { reversalOfId: { notIn: own } }] },
    select: { lotId: true, hideId: true, reason: true, fromLocationId: true, toLocationId: true, baseQuantity: true, workOrderId: true },
  })
  const [lots, hides, locations, workOrders] = [
    byId(await db.lot.findMany({ where: { id: { in: ids(tracked.map((move) => move.lotId)) } }, select: { id: true, code: true } })),
    byId(await db.hide.findMany({ where: { id: { in: ids(tracked.map((move) => move.hideId)) } }, select: { id: true, code: true } })),
    byId(await db.location.findMany({ where: { id: { in: ids(others.flatMap((move) => [move.fromLocationId, move.toLocationId])) } }, select: { id: true, code: true } })),
    byId(await db.workOrder.findMany({ where: { id: { in: ids(others.map((move) => move.workOrderId)) } }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true } })),
  ]
  const workOrderName = (id: string): string => {
    const order = workOrders.get(id)
    if (actor === null) return order?.number ?? id
    // Not read back (gone meanwhile): another customer's, unless the reader reaches every customer (then its id, as before).
    const reach = order ? workOrderReach(actor, INVENTORY_STOCK_VIEW, order) : seesEveryCustomer(actor, INVENTORY_STOCK_VIEW) ? 'SEEN' : 'OTHER_CUSTOMER'
    return reach === 'SEEN' ? (order?.number ?? id) : reach === 'SITE' ? REVERSAL_OTHER_SITE : REVERSAL_OTHER_CUSTOMER
  }
  const blockers = reversalBlockers(
    tracked.map((move) => ({
      key: move.hideId ?? move.lotId!,
      label: move.hideId ? `hide ${hides.get(move.hideId)?.code ?? move.hideId}` : `lot ${lots.get(move.lotId!)?.code ?? move.lotId}`,
      toLocationId: move.toLocationId!,
    })),
    others.map((move) => ({ key: move.hideId ?? move.lotId!, reason: move.reason, fromLocationId: move.fromLocationId, toLocationId: move.toLocationId, baseQuantity: move.baseQuantity.toString(), workOrderId: move.workOrderId })),
    { location: (id) => locations.get(id)?.code ?? id, workOrder: workOrderName },
  )
  if (blockers.length === 0) return { receiptLocation, blockers: [], message: null }
  const refusal = reversalRefusal(blockers, receiptLocation)
  // The same groups as the refusal's issues (one per kind of use and place, in the same order): what each names.
  const items = new Map(
    tracked.map((move) => [move.hideId ?? move.lotId!, move.hideId ? { kind: 'HIDE' as const, code: hides.get(move.hideId)?.code ?? move.hideId } : { kind: 'LOT' as const, code: lots.get(move.lotId!)?.code ?? move.lotId! }]),
  )
  const groups = new Map<string, typeof blockers>()
  for (const blocker of blockers) groups.set(`${blocker.code}|${blocker.where}`, [...(groups.get(`${blocker.code}|${blocker.where}`) ?? []), blocker])
  const named = [...groups.values()].map((group) => ({ where: group[0]!.where, items: [...new Map(group.map((blocker) => [blocker.key, items.get(blocker.key)!])).values()] }))
  return {
    receiptLocation,
    blockers: refusal.issues.map((issue, index) => ({ code: issue.path.split('/')[1] as ReversalBlockerCode, path: issue.path, message: issue.message, where: named[index]?.where ?? '', items: named[index]?.items ?? [] })),
    message: refusal.message,
  }
}

// ---- the record --------------------------------------------------------------------------------------------------------------------

/** The receipt as every route answers it (inside a command too: no relation select). */
export async function receiptDetail(db: Reader, context: RequestContext, receipt: ReceiptRow) {
  const withCost = seesCost(context)
  const lines = await db.goodsReceiptLine.findMany({ where: { receiptId: receipt.id }, select: RECEIPT_LINE_COLUMNS, orderBy: { seq: 'asc' } })
  const items = await readItems(db, lines.map((line) => line.itemId))
  const colours = await readColours(db, lines.map((line) => line.itemColourId))
  const site = await db.site.findUniqueOrThrow({ where: { id: receipt.siteId }, select: { code: true, name: true } })
  const supplier = await db.party.findUnique({ where: { id: receipt.supplierId }, select: { id: true, legalName: true } })
  const order = receipt.purchaseOrderId ? await db.purchaseOrder.findUnique({ where: { id: receipt.purchaseOrderId }, select: { id: true, number: true, status: true, version: true, companyId: true, partyId: true } }) : null
  const orderLines = order ? await readOrderLines(db, order.id) : null
  // B-W2b-GF5 (G140): each order line's tolerance as the receipt decides it (the line's own, else the delivery tolerance).
  const tolerances = order && orderLines ? await lineTolerancesOf(db, orderLines.lines.map((line) => ({ ...line, order }))) : new Map()
  const lots = await db.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: LOT_COLUMNS, orderBy: { code: 'asc' } })
  const hideCounts = new Map(
    (await db.hide.groupBy({ by: ['lotId'], where: { lotId: { in: lots.map((lot) => lot.id) } }, _count: { _all: true } })).map((row) => [row.lotId, row._count._all]),
  )
  const moves = await readReceiptMoves(db, receipt.id)
  const locationId = moves[0]?.toLocationId ?? null
  const location = locationId ? await db.location.findUnique({ where: { id: locationId }, select: { id: true, code: true, name: true } }) : null
  const values = withCost ? await valueOf(db, moves.map((move) => move.id)) : new Map()
  const blockers = receipt.status === 'POSTED' ? await blockersOf(db, moves, actorOf(context)) : null
  // B-W2a-31: the delivery note's photos and the discrepancies by state.
  const ddtPhotos = await ddtPhotosOf(db, receipt.id, context.audience === 'office')
  const discrepancies = (await discrepancyCounts(db, [receipt.id])).get(receipt.id) ?? { count: 0, open: 0, unsent: 0 }

  const lotBase = (lotId: string) => sumOf(moves.filter((move) => move.lotId === lotId).map((move) => dec(move.baseQuantity)))
  const quantities = new Map<Uom, Decimal>()
  for (const line of lines) {
    const baseUom = items.get(line.itemId)!.baseUom
    quantities.set(baseUom, (quantities.get(baseUom) ?? ZERO).plus(dec(line.baseQuantity)))
  }
  const viewLines = lines.map((line) => {
    const item = items.get(line.itemId)!
    const colour = line.itemColourId ? colours.get(line.itemColourId) : undefined
    const orderLine = line.purchaseOrderLineId ? orderLines?.lines.find((entry) => entry.id === line.purchaseOrderLineId) : undefined
    const received = orderLine ? (orderLines!.received.get(orderLine.id) ?? ZERO) : ZERO
    const others = receipt.status === 'POSTED' ? received.minus(dec(line.baseQuantity)) : received
    // A receipt that is not posted counts as if it were: what it brings is what the line shows.
    const expected = orderLine ? expectedOf(orderLine, received, receipt.status === 'POSTED' ? undefined : { area: line.baseQuantity, hides: line.hideCount ?? 0 }) : ZERO
    const lineLots = lots.filter((lot) => lot.receiptLineId === line.id)
    const lineMoves = moves.filter((move) => move.receiptLineId === line.id)
    return {
      id: line.id,
      seq: line.seq,
      purchaseOrderLineId: line.purchaseOrderLineId,
      item: { id: item.id, code: item.code, name: item.name, tracking: item.tracking, baseUom: item.baseUom },
      colour: colour ? { id: colour.id, code: colour.code, name: colour.name } : null,
      quantity: quantityText(line.quantity.toString()),
      uom: line.uom,
      baseQuantity: quantityText(line.baseQuantity.toString()),
      hideCount: line.hideCount,
      note: line.note,
      received:
        line.receivedQuantity !== null && line.receivedUom !== null && line.receivedFactor !== null
          ? { quantity: quantityText(line.receivedQuantity.toString()), uom: line.receivedUom, factor: line.receivedFactor.toFixed(8) }
          : null,
      heldForApprovalAt: line.heldForApprovalAt ? toUtcIso(line.heldForApprovalAt) : null,
      orderLine: orderLine
        ? {
            seq: orderLine.seq,
            quantity: quantityText(orderLine.quantity.toString()),
            uom: orderLine.uom,
            baseQuantity: quantityText(orderLine.baseQuantity.toString()),
            expected: quantityText(expected),
            received: quantityText(received),
            open: quantityText(Dec.max(ZERO, expected.minus(received))),
            tolerancePct: toleranceShown(tolerances.get(orderLine.id), orderLine.areaTolerancePct),
            estimatedHides: hidesExpected(orderLine),
            oneDyeBatch: orderLine.oneDyeBatch,
            requiresCrViTest: orderLine.requiresCrViTest,
          }
        : null,
      difference: orderLine
        ? (({ kind, expected: e, receivedBefore, after, open, difference, tolerancePct, upTo }) => ({ kind, expected: e, receivedBefore, after, open, difference, tolerancePct, upTo }))(
            lineDifference({ expected, receivedBefore: others, receiving: line.baseQuantity.toString(), ...differenceTolerance(tolerances.get(orderLine.id), orderLine.areaTolerancePct) }),
          )
        : null,
      lots: lineLots.map((lot) => lotView(lot, { isPpeComponent: item.isPpeComponent, baseQuantity: lotBase(lot.id), hideCount: hideCounts.get(lot.id) ?? 0 })),
      ...(withCost ? { value: asMoney('cost', total(lineMoves.map((move) => values.get(move.id)))) } : {}),
    }
  })
  // Open with every yes: why the worker could not post it. (An office page: the floor reads no history.)
  const refusal = context.audience === 'office' && receipt.status === 'OPEN' && lines.every((line) => line.heldForApprovalAt === null) ? (await stoppedBy(db, receipt.id, serverClock.now())) : null
  const stopped = refusal ? { ...refusal, byItself: receiptAskedAgain(refusal.stop) } : null
  // A receipt has no device beside its author: a worker made it on a tablet (behind the site's PERFORMANCE gate, B-W2b-F4), or an office user.
  const who = await workerGateFor(db, receipt.siteId)
  const workers = await workersAmong(db, [receipt.postedById, receipt.createdById])
  const posted = who.author(receipt.postedById, workers.has(receipt.postedById ?? ''))
  const created = who.author(receipt.createdById, workers.has(receipt.createdById ?? ''))
  return {
    id: receipt.id,
    number: receipt.number,
    status: receipt.status,
    // owr-s5-gh-unplanned-read: STANDARD, UNPLANNED (goods without a PO) or CUSTOMER_SUPPLIED (a customer's own goods).
    kind: receipt.kind,
    stopped,
    companyId: receipt.companyId,
    siteId: receipt.siteId,
    site,
    supplier: { id: receipt.supplierId, name: supplier?.legalName ?? '' },
    purchaseOrder: order ? { id: order.id, number: order.number, status: order.status, version: order.version } : null,
    supplierDdtNumber: receipt.supplierDdtNumber,
    supplierDdtDate: day(receipt.supplierDdtDate),
    /** B-W2b-14: the latest correction of the supplier's DDT number or date (the audit rows keep every one). */
    supplierDdtCorrection: receipt.supplierDdtCorrectedAt ? { at: toUtcIso(receipt.supplierDdtCorrectedAt), byId: receipt.supplierDdtCorrectedById, reason: receipt.supplierDdtCorrectionReason ?? '' } : null,
    receivedAt: toUtcIso(receipt.receivedAt),
    note: receipt.note,
    location,
    postedAt: iso(receipt.postedAt),
    postedById: posted.id,
    postedByHidden: posted.hidden,
    reversedAt: iso(receipt.reversedAt),
    reversedById: receipt.reversedById,
    reversalReason: receipt.reversalReason,
    cancelledAt: iso(receipt.cancelledAt),
    version: receipt.version,
    createdAt: toUtcIso(receipt.createdAt),
    createdById: created.id,
    createdByHidden: created.hidden,
    summary: {
      lines: lines.length,
      lots: lots.length,
      lotsInQuarantine: lots.filter((lot) => lot.qualityStatus === 'QUARANTINE').length,
      lotsReleased: lots.filter((lot) => lot.qualityStatus === 'RELEASED').length,
      hides: [...hideCounts.values()].reduce((sum, count) => sum + count, 0),
      quantities: [...quantities].map(([uom, baseQuantity]) => ({ uom, baseQuantity: quantityText(baseQuantity) })),
    },
    lines: viewLines,
    ddtPhotos,
    discrepancies,
    ownLots: receipt.status === 'POSTED' && context.audience === 'office' ? await ownLotsWaiting(db, context, receipt, lots.map((lot) => lot.id)) : null,
    reversal: blockers ? { possible: blockers.blockers.length === 0, location: blockers.receiptLocation || null, blockers: blockers.blockers } : null,
    ...(withCost ? { value: asMoney('cost', total(moves.map((move) => values.get(move.id)))) } : {}),
  }
}

/** GET /inventory/receipts/:receiptId */
export async function getReceipt(caller: CommandCaller, receiptId: string) {
  const { context, receipt } = await visibleReceipt(caller, receiptId)
  return { receipt: await caller.withClient((client) => receiptDetail(client, context, receipt)) }
}

// ---- the list --------------------------------------------------------------------------------------------------------------------

export interface ListReceiptsQuery {
  readonly siteId?: string | undefined
  readonly purchaseOrderId?: string | undefined
  readonly supplierId?: string | undefined
  readonly status?: 'OPEN' | 'POSTED' | 'REVERSED' | 'CANCELLED' | undefined
  readonly q?: string | undefined
  /** Posted at or after this instant (the screen's "Posted today": the start of the site's day). */
  readonly postedFrom?: string | undefined
  /** Posted receipts with a lot still in quarantine (waiting for its test, certificate or quality check). */
  readonly waiting?: boolean | undefined
  /** B-W2a-31: `open` — only receipts with a discrepancy not closed yet. */
  readonly discrepancies?: 'open' | undefined
  /** N33: the filter bar. */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/** A posted receipt with a lot still in quarantine. */
const WAITING: Prisma.GoodsReceiptWhereInput = { status: 'POSTED', lines: { some: { lots: { some: { qualityStatus: 'QUARANTINE' } } } } }

/** The list's walls and filters (the list and its counts read the same ones). */
function receiptsWhere(context: OfficeContext, query: Omit<ListReceiptsQuery, 'limit' | 'cursor'>, today: GroupToday): Prisma.GoodsReceiptWhereInput[] {
  return [
    // owr-s5-gh-walls (S5-01, the brand wall): the supplier is the receipt's party (visibleReceipt reads the same).
    receiptsOf(actorOf(context)),
    receiptBarWhere(actorOf(context), query.f, today), // N33
    query.siteId ? { siteId: query.siteId } : {},
    query.purchaseOrderId ? { purchaseOrderId: query.purchaseOrderId } : {},
    query.supplierId ? { supplierId: query.supplierId } : {},
    query.status ? { status: query.status } : {},
    query.q ? { OR: [{ number: { contains: query.q, mode: 'insensitive' } }, { supplierDdtNumber: { contains: query.q, mode: 'insensitive' } }] } : {},
    query.postedFrom ? { postedAt: { gte: new Date(query.postedFrom) } } : {},
    query.waiting ? WAITING : {},
    // B-W2a-31: receipts with a discrepancy not closed yet.
    query.discrepancies === 'open' ? { discrepancies: { some: { status: { not: 'CLOSED' } } } } : {},
  ]
}

/**
 * GET /inventory/receipts/counts: the Receipts tiles, in the list's walls — posted, posted since `postedFrom` (the
 * start of the site's day, which the screen knows), posted with a lot still in quarantine, reversed. N33: under the search and the
 * filter bar (without its status: each tile picks its own), so a tile says how many rows it opens.
 */
export async function countReceipts(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly postedFrom?: string | undefined; readonly q?: string | undefined; readonly f?: string | undefined }) {
  const context = officeContextOf(caller)
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const walls = receiptsWhere(context, { siteId: query.siteId, q: query.q, f: query.f }, today)
  return caller.withClient(async (client) => {
    const count = (extra: Prisma.GoodsReceiptWhereInput) => client.goodsReceipt.count({ where: { AND: [...walls, extra] } })
    const [posted, reversed, waiting, postedSince] = await Promise.all([
      count({ status: 'POSTED' }),
      count({ status: 'REVERSED' }),
      count(WAITING),
      query.postedFrom ? count({ postedAt: { gte: new Date(query.postedFrom) } }) : Promise.resolve(null),
    ])
    // B-W2a-31: the discrepancies not closed yet, on the receipts in the list's walls (the "Discrepancies open" tile).
    const discrepanciesOpen = await client.receiptDiscrepancy.count({ where: { status: { not: 'CLOSED' }, receipt: { AND: walls } } })
    return { counts: { posted, reversed, waiting, postedSince, discrepanciesOpen } }
  })
}

/** GET /inventory/receipts: the receipts the caller may see, newest first (by id: UUIDv7). */
export async function listReceipts(caller: CommandCaller, query: ListReceiptsQuery) {
  const context = officeContextOf(caller)
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const where: Prisma.GoodsReceiptWhereInput = { AND: [...receiptsWhere(context, query, today), query.cursor ? { id: { lt: query.cursor } } : {}] }
  return caller.withClient(async (client) => {
    const rows = await client.goodsReceipt.findMany({ where, select: RECEIPT_COLUMNS, orderBy: { id: 'desc' }, take: query.limit + 1 })
    const page = rows.slice(0, query.limit)
    const receiptIds = page.map((row) => row.id)
    const lines = await client.goodsReceiptLine.findMany({ where: { receiptId: { in: receiptIds } }, select: { id: true, receiptId: true, itemId: true, baseQuantity: true } })
    const items = await readItems(client, lines.map((line) => line.itemId))
    const lots = await client.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: { id: true, receiptLineId: true, qualityStatus: true } })
    const hides = new Map((await client.hide.groupBy({ by: ['lotId'], where: { lotId: { in: lots.map((lot) => lot.id) } }, _count: { _all: true } })).map((row) => [row.lotId, row._count._all]))
    const parties = byId(await client.party.findMany({ where: { id: { in: ids(page.map((row) => row.supplierId)) } }, select: { id: true, legalName: true } }))
    const orders = byId(await client.purchaseOrder.findMany({ where: { id: { in: ids(page.map((row) => row.purchaseOrderId)) } }, select: { id: true, number: true } }))
    const withCost = seesCost(context)
    const moves = withCost ? await client.stockMove.findMany({ where: { reason: 'RECEIPT', reversalOfId: null, receiptLineId: { in: lines.map((line) => line.id) } }, select: { id: true, receiptLineId: true } }) : []
    const values = withCost ? await valueOf(client, moves.map((move) => move.id)) : new Map()
    const discrepancies = await discrepancyCounts(client, receiptIds)
    const workers = await workersAmong(client, page.map((row) => row.postedById))
    const gates = await workerGatesFor(client, page.filter((row) => workers.has(row.postedById ?? '')).map((row) => row.siteId))
    return {
      receipts: page.map((row) => {
        const own = lines.filter((line) => line.receiptId === row.id)
        const ownLots = lots.filter((lot) => own.some((line) => line.id === lot.receiptLineId))
        const quantities = new Map<Uom, Decimal>()
        for (const line of own) {
          const baseUom = items.get(line.itemId)!.baseUom
          quantities.set(baseUom, (quantities.get(baseUom) ?? ZERO).plus(dec(line.baseQuantity)))
        }
        const ownMoves = moves.filter((move) => own.some((line) => line.id === move.receiptLineId))
        const posted = gates.at(row.siteId).author(row.postedById, workers.has(row.postedById ?? ''))
        return {
          id: row.id,
          number: row.number,
          status: row.status,
          companyId: row.companyId,
          siteId: row.siteId,
          supplier: { id: row.supplierId, name: parties.get(row.supplierId)?.legalName ?? '' },
          purchaseOrder: row.purchaseOrderId ? { id: row.purchaseOrderId, number: orders.get(row.purchaseOrderId)?.number ?? '' } : null,
          supplierDdtNumber: row.supplierDdtNumber,
          supplierDdtDate: day(row.supplierDdtDate),
          receivedAt: toUtcIso(row.receivedAt),
          lines: own.length,
          lots: ownLots.length,
          lotsReleased: ownLots.filter((lot) => lot.qualityStatus === 'RELEASED').length,
          hides: ownLots.reduce((sum, lot) => sum + (hides.get(lot.id) ?? 0), 0),
          quantities: [...quantities].map(([uom, baseQuantity]) => ({ uom, baseQuantity: quantityText(baseQuantity) })),
          postedAt: iso(row.postedAt),
          postedById: posted.id,
          postedByHidden: posted.hidden,
          discrepancies: discrepancies.get(row.id) ?? { count: 0, open: 0, unsent: 0 },
          ...(withCost ? { value: asMoney('cost', total(ownMoves.map((move) => values.get(move.id)))) } : {}),
        }
      }),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    }
  })
}

// ---- lots and hides of a receipt -------------------------------------------------------------------------------------------------

/** GET /inventory/receipts/:receiptId/lots: its lots, each with its hides one by one and what lies of each now, where. */
export async function receiptLots(caller: CommandCaller, receiptId: string) {
  const { receipt } = await visibleReceipt(caller, receiptId)
  return caller.withClient(async (client) => {
    const lines = await client.goodsReceiptLine.findMany({ where: { receiptId: receipt.id }, select: { id: true, seq: true, itemId: true }, orderBy: { seq: 'asc' } })
    const items = await readItems(client, lines.map((line) => line.itemId))
    const lots = await client.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: LOT_COLUMNS, orderBy: { code: 'asc' } })
    const hides = await client.hide.findMany({ where: { lotId: { in: lots.map((lot) => lot.id) } }, select: HIDE_COLUMNS, orderBy: { code: 'asc' } })
    const moves = await readReceiptMoves(client, receipt.id)
    // What lies now, per lot and hide, and where (the lot's whole ledger at the site).
    const ledger = await client.stockMove.findMany({ where: { lotId: { in: lots.map((lot) => lot.id) } }, select: { lotId: true, hideId: true, fromLocationId: true, toLocationId: true, baseQuantity: true } })
    const onHand = (where: (move: (typeof ledger)[number]) => boolean) => {
      const places = new Map<string, Decimal>()
      for (const move of ledger.filter(where)) {
        if (move.toLocationId) places.set(move.toLocationId, (places.get(move.toLocationId) ?? ZERO).plus(dec(move.baseQuantity)))
        if (move.fromLocationId) places.set(move.fromLocationId, (places.get(move.fromLocationId) ?? ZERO).minus(dec(move.baseQuantity)))
      }
      const held = [...places].filter(([, quantity]) => !quantity.isZero())
      return { quantity: sumOf(held.map(([, quantity]) => quantity)), locationId: held.length === 1 ? held[0]![0] : null }
    }
    return {
      receiptId: receipt.id,
      number: receipt.number,
      lots: lots.map((lot) => {
        const line = lines.find((entry) => entry.id === lot.receiptLineId)!
        const item = items.get(line.itemId)!
        const own = hides.filter((hide) => hide.lotId === lot.id)
        const base = sumOf(moves.filter((move) => move.lotId === lot.id).map((move) => dec(move.baseQuantity)))
        return {
          ...lotView(lot, { isPpeComponent: item.isPpeComponent, baseQuantity: base, hideCount: own.length }),
          lineSeq: line.seq,
          itemId: lot.itemId,
          itemColourId: lot.itemColourId,
          onHand: quantityText(onHand((move) => move.lotId === lot.id).quantity),
          hides: own.map((hide) => {
            const now = onHand((move) => move.hideId === hide.id)
            return {
              id: hide.id,
              code: hide.code,
              supplierCode: hide.supplierCode,
              area: quantityText(hide.area.toString()),
              areaUom: hide.areaUom,
              baseArea: quantityText(hide.baseArea.toString()),
              grade: hide.grade,
              shade: hide.shade,
              thicknessMm: hide.thicknessMm === null ? null : hide.thicknessMm.toFixed(2),
              defects: hide.defects,
              state: hide.state,
              onHand: quantityText(now.quantity),
              locationId: now.locationId,
            }
          }),
        }
      }),
    }
  })
}

// ---- what is expected --------------------------------------------------------------------------------------------------------------

interface ExpectedQuery {
  readonly siteId?: string | undefined
  readonly purchaseOrderId?: string | undefined
  readonly q?: string | undefined
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/**
 * GET /inventory/receipts/expected: the order lines still open at the caller's sites (SENT, CONFIRMED and PARTLY_RECEIVED
 * orders), with what every posted receipt brought: the "Expected" view and the form a new receipt starts from. No price.
 * N33: the search and the filter bar ask every order; `limit` orders are read at a time until so many lines are found, and
 * `nextCursor` is the last order read (it stopped after the first 200 orders and never said so).
 */
export async function expectedLines(caller: CommandCaller, query: ExpectedQuery) {
  const lines: Awaited<ReturnType<typeof expectedOfOrders>>['lines'] = []
  let cursor = query.cursor
  do {
    const page = await expectedOfOrders(caller, { ...query, cursor })
    lines.push(...page.lines)
    cursor = page.nextCursor ?? undefined
  } while (cursor && lines.length < query.limit)
  return { lines, nextCursor: cursor ?? null }
}

async function expectedOfOrders(caller: CommandCaller, query: ExpectedQuery) {
  const context = officeContextOf(caller)
  const today = await caller.withClient((client) => groupToday(client, serverClock.now()))
  const asked = expectedLineWhere(actorOf(context), query, today)
  return caller.withClient(async (client) => {
    const page = await client.purchaseOrder.findMany({
      where: {
        AND: [
          // op-fx10 (the brand wall), owr-ov-fmig (BLOCKS F13): ./filters.
          expectedOrdersOf(actorOf(context)),
          { lines: { some: asked } }, // N33
          query.cursor ? { id: { gt: query.cursor } } : {},
          query.siteId ? { siteId: query.siteId } : {},
          query.purchaseOrderId ? { id: query.purchaseOrderId } : {},
        ],
      },
      select: { id: true, number: true, status: true, version: true, siteId: true, companyId: true, partyId: true },
      orderBy: { id: 'asc' },
      take: query.limit + 1,
    })
    const orders = page.slice(0, query.limit)
    const wanted = new Set((await client.purchaseOrderLine.findMany({ where: { AND: [{ purchaseOrderId: { in: ids(orders.map((order) => order.id)) } }, asked] }, select: { id: true } })).map((line) => line.id))
    const parties = byId(await client.party.findMany({ where: { id: { in: ids(orders.map((order) => order.partyId)) } }, select: { id: true, legalName: true } }))
    // B-W2b-GF5 (G140): every order's lines first, then their tolerances in one read of the rules.
    const read = []
    for (const order of orders) read.push({ order, ...(await readOrderLines(client, order.id)) })
    const tolerances = await lineTolerancesOf(client, read.flatMap(({ order, lines }) => lines.map((line) => ({ ...line, order }))))
    // owr-gh-s2-walk2-receipt (E23, S5's walk 2): the dye batches earlier posted receipts brought on a line that asks ONE dye batch —
    // the receipt's note counts them (record.ts dyeBatchNote over readEarlierLots), so the form warns before the post with them too.
    const earlier = await readEarlierLots(client, read.flatMap(({ lines }) => lines.filter((line) => line.oneDyeBatch).map((line) => line.id)))
    const result = []
    for (const { order, lines, received } of read) {
      const items = await readItems(client, lines.map((line) => line.itemId))
      const colours = await readColours(client, lines.map((line) => line.itemColourId))
      for (const line of lines) {
        // B-W2a-31: a cancelled or closed-short line is no longer expected; N33: nor one the search and the bar leave out.
        if (!wanted.has(line.id)) continue
        const got = received.get(line.id) ?? ZERO
        const expected = expectedOf(line, got)
        if (lineDifference({ expected, receivedBefore: got, receiving: '0', ...differenceTolerance(tolerances.get(line.id), line.areaTolerancePct) }).complete && got.greaterThan(0)) continue
        if (expected.isZero()) continue
        const item = items.get(line.itemId)!
        const colour = line.itemColourId ? colours.get(line.itemColourId) : undefined
        result.push({
          purchaseOrderId: order.id,
          number: order.number,
          status: order.status,
          version: order.version,
          siteId: order.siteId,
          supplier: { id: order.partyId, name: parties.get(order.partyId)?.legalName ?? '' },
          purchaseOrderLineId: line.id,
          seq: line.seq,
          item: { id: item.id, code: item.code, name: item.name, tracking: item.tracking, baseUom: item.baseUom },
          colour: colour ? { id: colour.id, code: colour.code, name: colour.name } : null,
          quantity: quantityText(line.quantity.toString()),
          uom: line.uom,
          baseQuantity: quantityText(line.baseQuantity.toString()),
          expected: quantityText(expected),
          received: quantityText(got),
          open: quantityText(Dec.max(ZERO, expected.minus(got))),
          tolerancePct: toleranceShown(tolerances.get(line.id), line.areaTolerancePct),
          // B-W2b-GF5 (G140): a delivery tolerance may differ under (+10 % / −5 %): the receive form's running total reads both.
          underPct: underShown(tolerances.get(line.id), line.areaTolerancePct),
          estimatedHides: hidesExpected(line),
          oneDyeBatch: line.oneDyeBatch,
          // owr-gh-s2-walk2-receipt (E23): each batch once, as the note names them (trimmed; a lot without one is no batch).
          receivedDyeBatches: [...new Set((earlier.get(line.id)?.dyeBatches ?? []).map((batch) => batch?.trim() || null).filter((batch): batch is string => batch !== null))],
          requiresCrViTest: line.requiresCrViTest,
          needDate: businessDate(line.needDate, 'UTC'),
        })
      }
    }
    return { lines: result, nextCursor: page.length > query.limit ? orders.at(-1)!.id : null }
  })
}
