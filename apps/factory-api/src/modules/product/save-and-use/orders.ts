import type { FactoryClient } from '@nexus/factory-db'
import { openSizes } from '@nexus/factory-domain/production/work-orders/cells'
import { versionOn, whyStays, withPartners, type StayWhy } from '@nexus/factory-domain/product/save-and-use/rules'
import { thingsChanged, type Eye } from '@nexus/factory-domain/product/versions/changed'
import type { SpecSnapshot } from '@nexus/factory-domain/product/versions/compare'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import type { CommandTools, CommandTx } from '../../../core/command'
import { piecesWithRest, thingOfPiece } from '../../production/one-first/store'
import { STANDING_PRINT } from '../../production/print-start/store'
import { clearDraftMaterials, draftHeld, readOrderLines, removeDraftOperations } from '../../production/work-orders/store'
import { orderDesignRecords } from '../../sales/orders/design-records'
import { readSnapshots, REVISION_COLUMNS } from '../versions/read'

/**
 * The orders of a product that are not printed yet, when another version of it goes into use. An order line keeps the number of the version
 * that was in use when it was made, and the print makes that one; so the lines that still have pieces to print, on ANY older version, move on
 * in the same press. What is in work keeps the version it was printed with: the work order holds its own. A route that sales picked for the
 * line goes on to the route of the same name.
 *
 * Which orders keep theirs, and why, is factory-domain product/save-and-use/rules; every one is named, before the press (./look.ts) and in the
 * answer. The customer's yes is for the version they looked at: their answer to the design of the order or the first piece of it; when the new
 * version is the same for them (an Undo, a change that only the factory sees) the order goes along.
 */

/** An order in one of these states can still print pieces. */
export const PRINTS_YET = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const
/** A work order in one of these states is prepared, not started: its version may still change. */
const BEFORE_START = [{ status: 'DRAFT' as const }, { status: 'ON_HOLD' as const, heldFromStatus: 'DRAFT' as const }]
/** A yes "with changes" is no yes to the version they saw: the order that asked for the change is the one that waits for it. */
const YES = new Set(['APPROVED'])

type Reader = FactoryClient | CommandTx
const LINE = { id: true, orderId: true, companyId: true, partyId: true, styleId: true, colourwayId: true, styleRevisionId: true, closedShortQuantity: true, quantity: true } as const

/** The lines of a product with pieces nobody printed yet. */
export async function linesToPrint(db: Reader, styleId: string) {
  const lines = await db.salesOrderLine.findMany({ where: { styleId, takenOut: false, order: { status: { in: [...PRINTS_YET] } } }, select: LINE })
  const facts = await readOrderLines(db as CommandTx, lines.map((line) => line.id))
  return lines.filter((line) => {
    const fact = facts.get(line.id)
    if (!fact || (line.closedShortQuantity !== null && line.closedShortQuantity >= line.quantity)) return false
    return openSizes(fact).some((size) => size.open > 0) || piecesToFollow(fact) > 0
  })
}

export interface VersionRef {
  readonly id: string
  readonly revision: number
}
/** The person's own ticks, by order. */
export interface OrderTicks {
  readonly take?: readonly string[] | undefined
  readonly leave?: readonly string[] | undefined
  /** Only these orders; the others are not looked at (./take.ts). Left out: every order that waits. */
  readonly only?: readonly string[] | undefined
}

export interface OrderPlan {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly partyId: string
  /** The version it has. */
  readonly version: number
  /** That version, to go back to it. */
  readonly versionId: string
  /** The version the customer said yes to; null: they said nothing, or it is the same for them. */
  readonly yesTo: number | null
  /** Why it keeps its version; null: it takes the new one. */
  readonly why: StayWhy | null
}
interface Plan {
  readonly orders: readonly OrderPlan[]
  readonly lines: readonly { readonly id: string; readonly orderId: string; readonly companyId: string; readonly from: number; readonly route: Picked | null }[]
  readonly prepared: readonly Prepared[]
}

/** What happens to every order that waits, when `to` goes into use. Reads only. */
export async function planOrders(tx: CommandTx, styleId: string, to: VersionRef, ticks: OrderTicks = {}): Promise<Plan> {
  const versions = (await tx.styleRevision.findMany({ where: { styleId }, select: { id: true, revision: true, releasedAt: true } })).map((row) => ({ id: row.id, revision: row.revision, usedFrom: row.releasedAt }))
  // Only what stands on a version that was in use: a work order prepared on somebody's draft is theirs.
  const older = versions.filter((version) => version.usedFrom !== null && version.id !== to.id).map((version) => version.id)
  const everyPrepared = await preparedOf(tx, styleId, older)
  const open = await linesToPrint(tx, styleId)
  const known = new Set(open.map((line) => line.id))
  const more = everyPrepared.flatMap((workOrder) => workOrder.lineIds).filter((id) => !known.has(id))
  const all = [...open, ...(more.length === 0 ? [] : await tx.salesOrderLine.findMany({ where: { id: { in: [...new Set(more)] } }, select: LINE }))]
  // A line with no version of its own takes the one in use at the print.
  const onOlder = all.filter((line) => line.styleRevisionId !== null && older.includes(line.styleRevisionId) && (!ticks.only || ticks.only.includes(line.orderId)))
  if (onOlder.length === 0) return { orders: [], lines: [], prepared: [] }

  const orderIds = [...new Set(onOlder.map((line) => line.orderId))]
  const orders = await tx.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true, status: true, companyId: true, partyId: true }, orderBy: [{ number: 'desc' }] })
  const printed = new Set((await tx.orderPrint.findMany({ where: { salesOrderId: { in: orderIds }, ...STANDING_PRINT }, select: { salesOrderId: true } })).map((row) => row.salesOrderId))
  // An order that started in parts: what still waits behind its first piece takes the new version; everything else of it (started, prepared, on
  // hold) keeps its own.
  const waiting = (await piecesWithRest(tx, [...printed])).filter((piece) => piece.line.styleId === styleId)
  const waits = new Set(waiting.map(thingOfPiece))
  const inParts = new Set(waiting.map((piece) => piece.salesOrderId))
  for (const id of inParts) printed.delete(id)
  const ways = new Map<string, Picked | 'GONE' | null>()
  for (const line of onOlder) ways.set(line.id, await pickedRoute(tx, line.id, to.id))
  const left = new Set(orders.filter((order) => order.status === 'PARTLY_SHIPPED').map((order) => order.id))
  const lines = onOlder.filter((line) => !inParts.has(line.orderId) || waits.has(thingOfPiece({ salesOrderId: line.orderId, line })) || (!left.has(line.orderId) && ways.get(line.id) === null))
  // One that is on hold never changes (the database holds it too): its orders keep their version, and are named. A prepared work order goes along only whole: every line of it that stands on an older version goes, and of named orders (`only`) it makes
  // nothing for another one. Else it keeps its version, and so does each order that is prepared in it.
  const goes = new Set(lines.map((line) => line.id))
  const lineById = new Map(all.map((line) => [line.id, line]))
  const mayGo = (workOrder: Prepared): boolean => {
    if (workOrder.held) return false
    const mine = workOrder.lineIds.map((id) => lineById.get(id))
    if (ticks.only && !(mine.length > 0 && mine.every((line) => line !== undefined && ticks.only!.includes(line.orderId)))) return false
    return mine.every((line) => line === undefined || goes.has(line.id) || line.styleRevisionId === null || !older.includes(line.styleRevisionId))
  }
  const prepared = everyPrepared.filter(mayGo)
  const ordersIn = (workOrder: Prepared) => workOrder.lineIds.filter((id) => goes.has(id)).map((id) => lineById.get(id)!.orderId)
  const onHold = new Set(everyPrepared.filter((workOrder) => workOrder.held).flatMap(ordersIn))
  const heldTogether = new Set(everyPrepared.filter((workOrder) => !mayGo(workOrder)).flatMap(ordersIn))
  const yesses = await saidYesTo(tx, lines.map((line) => ({ ...line, styleRevisionId: line.styleRevisionId! })), versions, to)

  const lineOf = (orderId: string) => lines.filter((line) => line.orderId === orderId)
  const stays = new Map<string, StayWhy>()
  for (const order of orders) {
    const mine = lineOf(order.id).map((line) => ways.get(line.id) ?? null)
    const why = whyStays({
      // A prepared work order can be left on an order that is over: nothing of it changes any more, and the product is not held up by it.
      over: !(PRINTS_YET as readonly string[]).includes(order.status),
      // A first piece that left before the first print is made to be changed: the rest may still take what the customer asked for.
      shipped: order.status === 'PARTLY_SHIPPED' && printed.has(order.id),
      printedRoute: printed.has(order.id) && mine.some((route) => route !== null),
      routeGone: mine.includes('GONE'),
      saidYes: yesses.has(order.id),
      tick: ticks.take?.includes(order.id) ? true : ticks.leave?.includes(order.id) ? false : null,
    })
    if (why) stays.set(order.id, why)
  }
  for (const id of heldTogether) if (!stays.has(id)) stays.set(id, onHold.has(id) ? 'HELD' : 'TOGETHER')
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const together = prepared.map((workOrder) => [...new Set(workOrder.lineIds.flatMap((id) => orderOfLine.get(id) ?? []))])
  for (const [index, workOrder] of prepared.entries()) if (await draftHeld(tx, workOrder)) for (const id of together[index]!) if (!stays.has(id)) stays.set(id, 'PLANNED')
  const kept = withPartners(stays, together)
  const revisionOf = new Map(versions.map((version) => [version.id, version.revision]))
  const oldestOf = (ids: readonly string[]) => {
    const versionId = [...ids].sort((a, b) => revisionOf.get(a)! - revisionOf.get(b)!)[0]!
    return { version: revisionOf.get(versionId)!, versionId }
  }
  return {
    orders: orders.map((order) => ({
      id: order.id,
      number: order.number,
      companyId: order.companyId,
      partyId: order.partyId,
      ...oldestOf(lineOf(order.id).map((line) => line.styleRevisionId!)),
      yesTo: yesses.get(order.id) ?? null,
      why: kept.get(order.id) ?? null,
    })),
    lines: lines.filter((line) => !kept.has(line.orderId)).map((line) => ({ id: line.id, orderId: line.orderId, companyId: line.companyId, from: revisionOf.get(line.styleRevisionId!) ?? 0, route: ways.get(line.id) as Picked | null })),
    prepared: prepared.filter((_, index) => !together[index]!.some((id) => kept.has(id))),
  }
}

/** The plan, written: the prepared work orders and the lines of every order that goes along. Answers all of them. */
export async function takeNewVersion(tools: CommandTools, styleId: string, to: VersionRef, ticks?: OrderTicks): Promise<readonly OrderPlan[]> {
  const { tx } = tools
  const plan = await planOrders(tx, styleId, to, ticks)
  for (const workOrder of plan.prepared) {
    await removeDraftOperations(tx, workOrder, { doing: 'The new version', then: 'save again', published: 'keep the version it has' })
    await clearDraftMaterials(tx, workOrder.id)
    await tx.workOrder.update({ where: { id: workOrder.id }, data: { styleRevisionId: to.id, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    tools.audit({ recordType: 'WorkOrder', recordId: workOrder.id, companyId: workOrder.companyId, siteId: workOrder.siteId, before: { styleRevisionId: workOrder.styleRevisionId }, after: { styleRevisionId: to.id } })
  }
  const yesTo = new Map(plan.orders.map((order) => [order.id, order.yesTo]))
  for (const line of plan.lines) {
    await tx.salesOrderLine.update({ where: { id: line.id }, data: { styleRevisionId: to.id, updatedAt: tools.now }, select: { id: true } })
    if (line.route) await tx.salesOrderLineRoute.update({ where: { id: line.route.rowId }, data: { styleRouteId: line.route.routeId, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    const seen = yesTo.get(line.orderId) ?? null
    // Taken along although the customer said yes to another version: the order's history says so.
    tools.audit({ recordType: 'SalesOrder', recordId: line.orderId, companyId: line.companyId, before: { lineId: line.id, productVersion: line.from }, after: { lineId: line.id, productVersion: to.revision, ...(seen === null ? {} : { customerSaidYesTo: seen }) } })
  }
  return plan.orders
}

interface Prepared {
  readonly id: string
  readonly number: string
  readonly siteId: string
  readonly companyId: string
  readonly styleRevisionId: string | null
  /** On hold since before its release. */
  readonly held: boolean
  readonly lineIds: readonly string[]
}
/** Work orders that are prepared and not started, on one of these versions. */
async function preparedOf(tx: CommandTx, styleId: string, on: readonly string[]): Promise<Prepared[]> {
  const rows = await tx.workOrder.findMany({
    where: { styleId, styleRevisionId: { in: [...on] }, kind: { notIn: ['REPAIR', 'SAMPLE'] }, OR: BEFORE_START },
    select: { id: true, number: true, siteId: true, companyId: true, styleRevisionId: true, status: true, sizes: { select: { salesOrderLineId: true } } },
    orderBy: { id: 'asc' },
  })
  return rows.map(({ sizes, status, ...row }) => ({ ...row, held: status === 'ON_HOLD', lineIds: [...new Set(sizes.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))] }))
}

type Picked = { readonly rowId: string; readonly routeId: string }

/** The route picked for the line, as the new version has it; null: none picked; GONE: the new version has none of that name. */
async function pickedRoute(tx: CommandTx, lineId: string, toId: string): Promise<Picked | 'GONE' | null> {
  const picked = await tx.salesOrderLineRoute.findFirst({ where: { salesOrderLineId: lineId, styleRouteId: { not: null } }, select: { id: true, styleRoute: { select: { name: true, kind: true, partyId: true } } } })
  if (!picked?.styleRoute) return null
  const next = await tx.styleRoute.findFirst({ where: { revisionId: toId, name: picked.styleRoute.name, kind: picked.styleRoute.kind, partyId: picked.styleRoute.partyId }, select: { id: true } })
  return next ? { rowId: picked.id, routeId: next.id } : 'GONE'
}

interface Version extends VersionRef {
  readonly usedFrom: Date | null
}
/** The orders whose customer said yes to a version that is different for them, with its number. */
async function saidYesTo(tx: CommandTx, lines: readonly { readonly id: string; readonly orderId: string; readonly styleRevisionId: string }[], versions: readonly Version[], to: VersionRef): Promise<Map<string, number>> {
  const orderIds = [...new Set(lines.map((line) => line.orderId))]
  const versionById = new Map(versions.map((version) => [version.id, version]))
  const looks: { orderId: string; version: Version; eye: Eye }[] = []

  const pieces = await tx.firstPiece.findMany({ where: { salesOrderId: { in: orderIds }, state: 'SAID_YES' }, select: { salesOrderId: true, styleRevisionId: true, workOrder: { select: { styleRevisionId: true } } } })
  for (const piece of pieces) {
    const seen = piece.styleRevisionId ?? piece.workOrder.styleRevisionId
    const version = seen ? versionById.get(seen) : undefined
    if (version) looks.push({ orderId: piece.salesOrderId, version, eye: 'PIECE' })
  }

  const records = await orderDesignRecords(tx, orderIds, { lines })
  const answers = await tx.approvalRequest.findMany({ where: { kind: { in: ['PROOF', 'ARTWORK'] }, status: { not: 'WITHDRAWN' }, OR: records.where }, select: { recordType: true, recordId: true, status: true, answeredAt: true, reversedAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const newest = new Set<string>()
  for (const answer of answers) {
    const orderId = records.orderOf(answer)
    if (!orderId || newest.has(orderId)) continue
    newest.add(orderId)
    if (!YES.has(answer.status) || answer.reversedAt !== null || answer.answeredAt === null) continue
    // The version of the order's line when they answered: the one it has, unless that one came later.
    const has = versionById.get(lines.find((line) => line.orderId === orderId)!.styleRevisionId)
    const version = has?.usedFrom && has.usedFrom <= answer.answeredAt ? has : versionOn(versions, answer.answeredAt)
    if (version) looks.push({ orderId, version, eye: 'CUSTOMER' })
  }

  const snapshots = new Map<string, SpecSnapshot>()
  const read = async (id: string): Promise<SpecSnapshot> => {
    const kept = snapshots.get(id) ?? (await readSnapshots(tx, [await tx.styleRevision.findUniqueOrThrow({ where: { id }, select: REVISION_COLUMNS })]))[0]!
    snapshots.set(id, kept)
    return kept
  }
  const different = new Map<string, number>()
  for (const look of looks) {
    if (different.has(look.orderId) || look.version.id === to.id) continue
    if (thingsChanged(await read(look.version.id), await read(to.id), look.eye).length > 0) different.set(look.orderId, look.version.revision)
  }
  return different
}
