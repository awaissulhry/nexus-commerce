import { createHash } from 'node:crypto'
import { isDomainError } from '@nexus/factory-domain/core/errors'
import { isMendable, standingScans } from '@nexus/factory-domain/production/scans/rules'
import { pointsTicked, tileDone } from '@nexus/factory-domain/quality/final/tiles'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { bundleFlowOf } from '../../production/bundles/flow'
import { routeAndPlace } from '../../production/baskets/read'
import { readEdits, readMoves } from '../../production/baskets/store'
import { readTicks } from '../../production/checklists/store'
import { tickStep } from '../../production/checklists/tick'
import { basketStepsAt, ticksThatCount } from '../../production/checklists/tiles'
import { ScanRefusedError } from '../../production/scans/access'
import { floorSender, reportScan, undoneInCommand } from '../../production/scans/scans'
import { lockBundleScans, readBundleScans, readHeader, readOperations, scanWorkOrderLock } from '../../production/scans/store'
import { lockBundleForScan } from '../../production/bundles/store'
import { tenantOf } from '../cells'
import { passedInLot } from '../cartons/baskets'
import { sharedWithFloorAt } from '../../../platform/files/floor-view'
import { packagingOpenOf } from '../../quality/final/packaging-open'
import type { Reader } from '../packages/store'
import { shippingContextOf } from '../access'

/**
 * The baskets of a box. The packer looks for a garment by the card of its basket, so the box lists the baskets of each kind of piece: those
 * that lie in a box, and the released ones that wait. When the box is closed its baskets are through packing: the hang tag, the paper for
 * the user and the bag are ticked for each (the packer said them for the whole box with "Close and print") and the step is reported done —
 * with the very commands of the basket's own page, by the same worker, so the department's list, the board and the leaving check read it.
 */

interface ShipmentLines {
  readonly id: string
  readonly siteId: string
  readonly lines: readonly { readonly workOrderSizeId: string; readonly quantity: number }[]
}

export interface BoxBasket {
  readonly cellId: string
  readonly code: string
  readonly quantity: number
  readonly box: number | null
}

/** Waiting baskets named for one kind of piece: enough to find it on the table. */
const NAMED = 12

export async function baskets(db: Reader, shipment: ShipmentLines): Promise<BoxBasket[]> {
  const cellIds = [...new Set(shipment.lines.map((line) => line.workOrderSizeId))]
  const boxed = await db.parcelBasket.findMany({ where: { workOrderSizeId: { in: cellIds }, shipment: { status: { notIn: ['CANCELLED', 'RETURNED'] } } }, select: { bundleId: true, shipmentId: true, quantity: true, workOrderSizeId: true, parcel: { select: { seq: true } }, bundle: { select: { code: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const inside = new Map<string, number>()
  for (const row of boxed) inside.set(row.bundleId, (inside.get(row.bundleId) ?? 0) + row.quantity)
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: cellIds } }, select: { bundleId: true, workOrderSizeId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const net = releases.filter((release) => release.quantity > release.reversals.reduce((sum, reversal) => sum + reversal.quantity, 0))
  const released = new Set(net.flatMap((release) => release.bundleId ?? []))
  const wholeLot = new Set(net.flatMap((release) => (release.bundleId === null ? [release.workOrderSizeId] : [])))
  const live = await db.bundle.findMany({ where: { siteId: shipment.siteId, workOrderSizeId: { in: cellIds }, status: 'ACTIVE' }, select: { id: true, code: true, quantity: true, workOrderSizeId: true, workOrderId: true }, orderBy: { code: 'asc' } })
  // Released with the whole lot: not one the quality step found bad.
  const passed = await passedInLot(db as CommandTx, live.filter((basket) => !released.has(basket.id) && wholeLot.has(basket.workOrderSizeId)).map((basket) => ({ bundleId: basket.id, workOrderId: basket.workOrderId, quantity: basket.quantity })))
  const waiting = live.flatMap((basket) => {
    const free = Math.min(basket.quantity, passed.get(basket.id) ?? basket.quantity) - (inside.get(basket.id) ?? 0)
    return free > 0 && (released.has(basket.id) || wholeLot.has(basket.workOrderSizeId)) ? [{ cellId: basket.workOrderSizeId, code: basket.code, quantity: free, box: null }] : []
  })
  return [
    ...boxed.filter((row) => row.shipmentId === shipment.id).map((row) => ({ cellId: row.workOrderSizeId, code: row.bundle.code, quantity: row.quantity, box: row.parcel.seq })),
    ...cellIds.flatMap((cellId) => waiting.filter((basket) => basket.cellId === cellId).slice(0, NAMED)),
  ]
}

/**
 * Pieces the box still needs that lie in no basket with a card, and have no label of their own: nothing to scan. The packer looks at the
 * size on the piece and presses its line; the page sends the batch of the piece as if it had been typed.
 */
export async function piecesWithoutCard(db: Reader, shipment: { readonly id: string; readonly lines: readonly { readonly id: string; readonly workOrderSizeId: string; readonly quantity: number }[] }, known: readonly BoxBasket[]): Promise<{ cellId: string; code: string; quantity: number }[]> {
  const packed = new Map((await db.parcelLine.groupBy({ by: ['shipmentLineId'], where: { shipmentId: shipment.id }, _sum: { quantity: true } })).map((entry) => [entry.shipmentLineId, entry._sum.quantity ?? 0]))
  const needs = new Map<string, number>()
  for (const line of shipment.lines) needs.set(line.workOrderSizeId, (needs.get(line.workOrderSizeId) ?? 0) + line.quantity - (packed.get(line.id) ?? 0))
  for (const basket of known) if (basket.box === null) needs.set(basket.cellId, (needs.get(basket.cellId) ?? 0) - basket.quantity)
  const open = [...needs].filter(([, quantity]) => quantity > 0)
  if (open.length === 0) return []
  const cells = await db.workOrderSize.findMany({ where: { id: { in: open.map(([cellId]) => cellId) } }, select: { id: true, workOrder: { select: { number: true, style: { select: { garmentTracking: true } } } } } })
  return open.flatMap(([cellId, quantity]) => {
    const cell = cells.find((entry) => entry.id === cellId)
    return cell && cell.workOrder.style.garmentTracking !== 'SERIAL' ? [{ cellId, code: cell.workOrder.number, quantity }] : []
  })
}

/** Somebody still has to say that each garment has its hang tag, its paper for the user and its bag (the check that released it did not). */
export const pointsOpen = async (db: Reader, shipment: { readonly id: string }): Promise<boolean> => (await packagingOpenOf(db as CommandTx, shipment.id)) !== null

/** Photos the floor made of the box. */
export const boxPhotos = (db: Reader, shipment: { readonly id: string; readonly siteId: string }): Promise<number> => db.storedFile.count({ where: { recordType: 'Shipment', recordId: shipment.id, kind: 'PHOTO', status: 'AVAILABLE', ...sharedWithFloorAt(shipment.siteId) } })

/** A name for the phone's own act on a basket: the same press sent again names the same act. */
const ACT = 'box.'
const actId = (key: string, ...parts: readonly string[]): string => `${ACT}${createHash('sha256').update([key, ...parts].join('|')).digest('hex').slice(0, 40)}`

export interface BasketsFinished {
  readonly finished: number
  /** Baskets whose step Packing stays open, each with why in words: somebody ends it on the basket's own page. */
  readonly open: { readonly code: string; readonly words: string }[]
}

/** The packing step a basket stands at now, with its open points and the garments a Done reports; null: it is not at packing (or is through). */
async function atPacking(db: Reader, bundleId: string) {
  const bundle = await db.bundle.findUnique({ where: { id: bundleId }, select: { id: true, code: true, quantity: true, status: true, workOrderId: true } })
  if (!bundle || bundle.status !== 'ACTIVE') return null
  const workOrder = await readHeader(db, bundle.workOrderId)
  if (!workOrder) return null
  const operations = await readOperations(db, bundle.workOrderId)
  const moves = (await readMoves(db, [bundle.id])).get(bundle.id) ?? []
  const edits = (await readEdits(db, [bundle.id])).get(bundle.id) ?? []
  const flow = await bundleFlowOf(db, bundle, operations, standingScans(await readBundleScans(db, bundle.id)))
  const { route, place } = routeAndPlace(operations, flow.standing, bundle.id, moves, edits)
  const step = route.find((entry) => entry.id === place.operationId)
  if (!step || step.workCentreKind !== 'PACKING') return null
  const at = await basketStepsAt(db, { workOrder, route, operationId: step.id, bundleId: bundle.id, moves })
  const ticks = ticksThatCount(at, await readTicks(db, bundle.id, step.id))
  const answered = pointsTicked(at.steps.filter((entry) => entry.points), ticks, null)
  return { bundle, operationId: step.id, quantity: flow.quantity, open: at.steps.filter((entry) => entry.points && !tileDone(entry, answered)) }
}

/**
 * Ends the step Packing of every basket with a piece in this shipment that lies whole in closed boxes (of this shipment and others). The box is closed whatever happens here: a
 * basket that cannot end its step (another step is open before it, a hold on it) is named with the reason and stays in the list.
 */
export async function finishBaskets(caller: CommandCaller, system: CommandCaller, shipmentId: string, key: string): Promise<BasketsFinished> {
  const whole = await system.withClient(async (db: Reader) => {
    const here = await db.parcelBasket.findMany({ where: { shipmentId, parcel: { cartonNumber: { not: null } } }, select: { bundleId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    // A basket may leave in two shipments: its pieces count wherever they lie in a closed box.
    const rows = await db.parcelBasket.findMany({ where: { bundleId: { in: here.map((row) => row.bundleId) }, parcel: { cartonNumber: { not: null } }, shipment: { status: { notIn: ['CANCELLED', 'RETURNED'] } } }, select: { bundleId: true, quantity: true, bundle: { select: { quantity: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const inside = new Map<string, number>()
    for (const row of rows) inside.set(row.bundleId, (inside.get(row.bundleId) ?? 0) + row.quantity)
    return [...new Set(rows.filter((row) => inside.get(row.bundleId)! >= row.bundle.quantity).map((row) => row.bundleId))]
  })
  let finished = 0
  const open: { code: string; words: string }[] = []
  for (const bundleId of whole) {
    const at = await system.withClient((db: Reader) => atPacking(db, bundleId))
    if (!at) continue
    try {
      for (const step of at.open) {
        await tickStep(caller, { bundleId, workOrderOperationId: at.operationId, clientEventId: actId(key, bundleId, step.code), stepCode: step.code, outcome: 'DONE', points: step.points })
      }
      await reportScan(caller, { clientScanId: actId(key, bundleId, 'done'), bundleId, workOrderOperationId: at.operationId, good: at.quantity, kindReason: 'Packed into its box' })
      finished += 1
    } catch (error) {
      if (!(error instanceof ScanRefusedError) && !isDomainError(error)) throw error
      open.push({ code: at.bundle.code, words: error.message })
    }
  }
  return { finished, open }
}

/**
 * The box is open again: the step Packing of its baskets is open again too, so the lists of the department say what is true, and the next
 * close ends it anew. What was ticked stays (a hang tag does not fall off). Only a Done that closing a box wrote is taken back, in the name
 * of the worker who wrote it; a basket whose step cannot open (its work order is finished) stays as it is, and the box opens all the same.
 */
export async function reopenBaskets(caller: CommandCaller, system: CommandCaller, parcelId: string, key: string): Promise<number> {
  const context = shippingContextOf(caller)
  if (context.audience !== 'floor') return 0
  const reports = await system.withClient(async (db: Reader) => {
    const inside = await db.parcelBasket.findMany({ where: { parcelId }, select: { bundleId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const out: { bundleId: string; workOrderId: string; scanId: string }[] = []
    for (const { bundleId } of inside) {
      const [last] = [...standingScans(await readBundleScans(db, bundleId)).values()].filter((scan) => scan.kind === 'REPORT' && scan.clientScanId.startsWith(ACT))
      if (last) out.push({ bundleId, workOrderId: last.workOrderId, scanId: last.id })
    }
    return out
  })
  let opened = 0
  for (const report of reports) {
    const act = actId(key, report.bundleId, 'open')
    try {
      const { result } = await command(caller, { name: 'shipping.packingOpenAgain', idempotencyKey: act, input: { scanId: report.scanId } }, async (tools) => {
        const tenantId = tenantOf(tools.context)
        await scanWorkOrderLock(tools.tx, tenantId, report.workOrderId)
        const locked = await lockBundleForScan(tools.tx, report.bundleId)
        await lockBundleScans(tools.tx, tenantId, context.siteId, report.bundleId)
        const scans = await readBundleScans(tools.tx, report.bundleId)
        const target = scans.find((scan) => scan.id === report.scanId)
        const workOrder = await readHeader(tools.tx, report.workOrderId)
        if (!locked || !target || !workOrder || !isMendable(workOrder.status) || ![...standingScans(scans).values()].some((scan) => scan.id === target.id)) return { opened: false }
        await undoneInCommand(tools, { sender: floorSender(context), target, workOrder, operations: await readOperations(tools.tx, report.workOrderId), bundleCode: locked.bundle.code, clientScanId: act, deviceTime: null, note: 'Its box was opened again' })
        return { opened: true }
      })
      if (result.opened) opened += 1
    } catch (error) {
      if (!(error instanceof ScanRefusedError) && !isDomainError(error)) throw error
    }
  }
  return opened
}
