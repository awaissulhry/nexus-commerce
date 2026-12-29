import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { SHIPPING_UNRELEASED_OVERRIDE } from '@nexus/factory-domain/shipping/overrides/permissions'
import { said, DomainError } from '@nexus/factory-domain/core/errors'
import { refusalPath } from '@nexus/factory-domain/shipping/cartons/rules'
import { beyondReleased, netReleased, SHIP_UNRELEASED, unreleasedCheck, type CellCount } from '@nexus/factory-domain/shipping/shipments'
import type { CommandCaller, CommandTools, CommandTx } from '../../core/command'
import { passChecks } from '../../platform/overrides/overrides'
import type { RequestContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { mayOn, type ShipmentScope } from './access'
import { heldBackOf } from './shipments/held-back'

/**
 * Only released garments ship (QHS-058, LOG-001, LOG-002; Reg. (EU) 2016/425 art. 8): a work order cell's lines over
 * every shipment that is not CANCELLED never pass its quality releases less their reversals. The
 * …_quality_shipping_guards triggers hold it under a transaction lock per cell (`factory.ship-cell`); a reversal takes
 * the same lock after its work order's release lock. The API takes that lock FIRST, in the triggers' order (the
 * shipment's row, locked by command()'s version bump, then the cells, sorted), reads the counts under it and answers
 * a clear 409 before the database would refuse: two packers on one cell queue on the lock, the second reads what the
 * first committed. owr-ov-d (BLOCKS D22, D45): a BATCH style's garments pass the cap with a reason (SHIP_UNRELEASED, the
 * override kit; shipping.unreleased.override), the database's cap reads the same override; a serial-tracked style never.
 */

/** The tenant a command runs in (every shipping command is an office or floor one). */
export function tenantOf(context: RequestContext): string {
  if (context.audience === 'platform') throw new ApiError('internal_error', 'A shipping command runs in a tenant.')
  return context.tenantId
}

/** Takes the shipping lock of each cell, sorted (two commands that lock several cells never wait on each other in a ring). */
export async function lockCells(tx: CommandTx, tenantId: string, cellIds: Iterable<string>): Promise<void> {
  for (const cellId of [...new Set(cellIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ship-cell', ${tenantId}::uuid, ${cellId}::uuid), 0))`
  }
}

/**
 * Per cell: garments released, reversed, and on shipments that are not CANCELLED (0 for a cell with none). B-W2b-F1: nor
 * RETURNED with their garments received back (Shipment.carrierReturnReceivedAt, carrier-return.ts): those garments are
 * in finished goods again and ship on a new shipment of the cell (the trigger's cap counts the same).
 */
export async function cellCounts(tx: CommandTx, cellIds: readonly string[]): Promise<Map<string, CellCount>> {
  const ids = [...new Set(cellIds)]
  if (ids.length === 0) return new Map()
  // One query after another (B-W2a-48): a transaction's client has one connection (pg refuses concurrent queries on it).
  const released = await tx.qualityRelease.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: ids } }, _sum: { quantity: true } })
  const reversed = await tx.qualityReleaseReversal.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: ids } }, _sum: { quantity: true } })
  const shipped = await tx.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: ids }, shipment: { status: { not: 'CANCELLED' }, NOT: { status: 'RETURNED', carrierReturnReceivedAt: { not: null } } } }, _sum: { quantity: true } })
  const sumOf = (rows: readonly { workOrderSizeId: string; _sum: { quantity: number | null } }[]) => new Map(rows.map((row) => [row.workOrderSizeId, row._sum.quantity ?? 0]))
  const r = sumOf(released)
  const v = sumOf(reversed)
  const s = sumOf(shipped)
  // Came back, and on a hold place until Quality says that they are good.
  const held = await heldBackOf(tx, ids)
  return new Map(ids.map((id) => [id, { released: r.get(id) ?? 0, reversed: v.get(id) ?? 0, onShipments: s.get(id) ?? 0, onHold: held.get(id)?.garments ?? 0, scrapped: held.get(id)?.scrapped ?? 0 }]))
}

/**
 * owr-ov-d (BLOCKS D22, D45): may the caller ship a batch style's garments before their release (shipping.unreleased.override over
 * the shipment's company, site and customer)?
 */
export function mayShipUnreleased(context: RequestContext, scope: ShipmentScope): boolean {
  return (context.audience === 'office' || context.audience === 'floor') && mayOn(context, SHIPPING_UNRELEASED_OVERRIDE, scope)
}

/** What the release cap says of an act: the checks (one per cell over its releases) and the garments beyond, cell by cell. */
export interface ReleaseCap {
  readonly counts: Map<string, CellCount>
  readonly checks: CheckResult[]
  readonly beyond: { readonly cellId: string; readonly garments: number }[]
}

/**
 * Locks the cells and reads their counts: a cell asked for more than it can still ship is a check of the override kit
 * (SHIP_UNRELEASED, owr-ov-d BLOCKS D22, D45): a warning for a BATCH style when `may` (mayShipUnreleased), else a stop in
 * today's words (409 `check/SHIP_UNRELEASED`); a serial-tracked style's always a stop. The caller passes the checks with the
 * act's other checks (passChecks), before any line is written. `more` maps a cell to the garments the command ADDS to its
 * lines; `labels` names a cell for the message.
 */
export async function releaseCap(tx: CommandTx, tenantId: string, more: ReadonlyMap<string, number>, labels: ReadonlyMap<string, string>, may: boolean): Promise<ReleaseCap> {
  await lockCells(tx, tenantId, more.keys())
  const counts = await cellCounts(tx, [...more.keys()])
  const asked = [...more.entries()].filter(([, garments]) => garments > 0)
  if (asked.every(([cellId, garments]) => beyondReleased(counts.get(cellId)!, garments) === 0)) return { counts, checks: [], beyond: [] }
  const styles = await tx.workOrderSize.findMany({ where: { id: { in: asked.map(([cellId]) => cellId) } }, select: { id: true, workOrder: { select: { style: { select: { garmentTracking: true } } } } } })
  const tracking = new Map(styles.map((row) => [row.id, row.workOrder.style.garmentTracking === 'BATCH' ? ('BATCH' as const) : ('SERIAL' as const)]))
  const checks: CheckResult[] = []
  const beyond: { cellId: string; garments: number }[] = []
  for (const [cellId, garments] of asked) {
    const count = counts.get(cellId)!
    const check = unreleasedCheck({ ...count, label: labels.get(cellId) ?? 'this cell', tracking: tracking.get(cellId) ?? 'SERIAL' }, garments, may)
    if (!check) continue
    checks.push(check)
    beyond.push({ cellId, garments: beyondReleased(count, garments) })
  }
  return { counts, checks, beyond }
}

/**
 * owr-ov-d (BLOCKS D22; the lead, 2026-12-04): a split or a merge of the packing (packing.ts placeLine, the carton bench's
 * moveGarment) writes a new or a grown line of a cell already on the shipment. When that cell is beyond its releases (a batch style's garments put on with SHIP_UNRELEASED), the database's cap counts that
 * line: the shipment's own passed SHIP_UNRELEASED (its audit row) is passed again here with ITS reason — the packer is never asked
 * for a second one. None on the shipment (a release reversed since, say): refused in words, as the cap refuses it.
 *
 * The floor's database role does not read the audit: a floor act brings the reason, read before it (`floorReason`).
 */
export async function passStoredUnreleased(tools: CommandTools, shipmentId: string, cellId: string, floorReason: string | null): Promise<void> {
  const count = (await cellCounts(tools.tx, [cellId])).get(cellId)
  if (!count || !isBeyond(count)) return
  const reason = tools.context.audience === 'floor' ? (floorReason ?? '') : await storedReason(tools.tx, shipmentId)
  const words = said(`Only released garments ship: this line's garments are beyond their releases (${netReleased(count)} released, less reversals; ${count.onShipments} on shipments).`, `Si spediscono solo i capi rilasciati: quelli di questa riga sono più dei rilasci (${netReleased(count)} rilasciati, meno gli storni; ${count.onShipments} in spedizione).`)
  if (reason.length < 3) {
    const message = `${words} No reason on this shipment passed them: ask quality to release them first.`
    throw new DomainError('conflict', message, [{ path: refusalPath('BEYOND_RELEASE'), message }])
  }
  await passChecks(tools, [{ code: SHIP_UNRELEASED, words, overridable: true }], { reason, codes: [SHIP_UNRELEASED] })
}

const isBeyond = (count: CellCount): boolean => count.onShipments > netReleased(count)

/** Whether every garment of these cells on a shipment is released by quality (the bench says so only then). */
export const allReleased = async (db: CommandTx, cellIds: readonly string[]): Promise<boolean> => ![...(await cellCounts(db, cellIds)).values()].some(isBeyond)

/** Of the garments these lines carry, how many are released: a cell beyond its releases takes the garments beyond off this shipment's. */
export async function releasedOnLines(db: CommandTx, lines: readonly { readonly workOrderSizeId: string; readonly quantity: number }[]): Promise<number> {
  const here = new Map<string, number>()
  for (const line of lines) here.set(line.workOrderSizeId, (here.get(line.workOrderSizeId) ?? 0) + line.quantity)
  const counts = await cellCounts(db, [...here.keys()])
  return [...here].reduce((sum, [cellId, garments]) => {
    const count = counts.get(cellId)!
    return sum + garments - Math.min(garments, Math.max(0, count.onShipments - netReleased(count)))
  }, 0)
}

/** The shipment's own last passed SHIP_UNRELEASED: its reason, and nothing else of the audit ('' when it has none). */
async function storedReason(tx: CommandTx, shipmentId: string): Promise<string> {
  const lineIds = (await tx.shipmentLine.findMany({ where: { shipmentId }, select: { id: true } })).map((line) => line.id)
  const rows = await tx.$queryRaw<{ reason: string | null }[]>`
    SELECT a."after"->'overridden'->>'reason' AS reason FROM "AuditLog" a
     WHERE ((a."recordType" = 'Shipment' AND a."recordId" = ${shipmentId}::uuid)
            OR (a."recordType" = 'ShipmentLine' AND (a."recordId" = ANY (${lineIds}::uuid[]) OR a."after"->>'shipmentId' = ${shipmentId})))
       AND (a."after"->'overridden'->'codes') @> '["SHIP_UNRELEASED"]'::jsonb
     ORDER BY a."at" DESC LIMIT 1`
  return rows[0]?.reason?.trim() ?? ''
}

/** Who asks, and the caller's tenant acting as the system (platform/files systemCallerOf; as the marks of cartons/marks.ts read). */
export interface PackCallers {
  readonly caller: CommandCaller
  readonly system: (tenantId: string) => CommandCaller
}

/**
 * For a floor act that may split or join lines (passStoredUnreleased), before its command: the reason that shipment's garments were
 * passed with, read as the tenant's system. Only for a shipment the device itself sees with garments beyond their releases; the
 * office reads it in the command.
 */
export async function floorUnreleasedReason({ caller, system }: PackCallers, shipmentId: string): Promise<string | null> {
  const context = caller.factoryContext
  if (context?.audience !== 'floor') return null
  const counts = await caller.withClient(async (client) => cellCounts(client, (await client.shipmentLine.findMany({ where: { shipmentId }, select: { workOrderSizeId: true } })).map((line) => line.workOrderSizeId)))
  if (![...counts.values()].some(isBeyond)) return null
  return system(tenantOf(context)).withClient((client) => storedReason(client, shipmentId))
}
