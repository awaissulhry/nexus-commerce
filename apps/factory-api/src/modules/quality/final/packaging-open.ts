import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { scannedOperations, standingKey, standingScans, type ScanFact } from '@nexus/factory-domain/production/scans/rules'
import { freshTicks, leavesPackaging, leavesUnpacked, PACKING_TILES, packagingLeavesCheck, pointsTicked, sentBackAt, tileDone, withTiles, type TileStep } from '@nexus/factory-domain/quality/final/tiles'
import { readEdits, readMoves } from '../../production/baskets/store'
import { TICK } from '../../production/checklists/store'
import { readOperationsOf, SCAN_COLUMNS } from '../../production/scans/store'
import { cellCounts } from '../../shipping/cells'
import type { CommandTx } from '../../../core/command'
import { checklistAnswers } from './inspections'

/**
 * The hang tag, the paper for the user and the bag of garments that LEAVE (asked by shipping/ddt when a shipment goes, before it is
 * SHIPPED). A check at the quality step leaves these three to packing; packing ticks them on the phone, or enters its Done with a reason.
 * Garments released and shipped without that step were looked at by nobody: a warning, passed with a reason (the override kit), on the
 * record of the shipment. Nothing is asked of garments whose check answered the packaging itself, nor of ones packed on the phone — the
 * usual way stays without a question.
 *
 *   a serial style   the serial says which basket a garment on the shipment is of: that basket is asked
 *   a batch style    a line says only how many: the garments whose packaging is answered are counted as leaving first, and a shipment is asked of its
 *                    own garments only (leavesUnpacked)
 */
export async function packagingOpenOf(tx: CommandTx, shipmentId: string): Promise<CheckResult | null> {
  const lines = await tx.shipmentLine.findMany({ where: { shipmentId }, select: { workOrderSizeId: true, quantity: true, serials: { select: { bundleId: true } } } })
  const cellIds = [...new Set(lines.map((line) => line.workOrderSizeId))]
  const releases = cellIds.length === 0 ? [] : await tx.qualityRelease.findMany({ where: { workOrderSizeId: { in: cellIds } }, select: { workOrderId: true, workOrderSizeId: true, bundleId: true, quantity: true, inspection: { select: { checklist: true, decidedAt: true } }, reversals: { select: { quantity: true } } } })
  const left = releases.flatMap((release) => {
    const garments = release.quantity - release.reversals.reduce((sum, reversal) => sum + reversal.quantity, 0)
    return garments > 0 && leavesPackaging(checklistAnswers(release.inspection.checklist)) ? [{ ...release, garments }] : []
  })
  if (left.length === 0) return null

  // Which baskets of these cells had their packaging looked at: the three points ticked since the basket last came to packing, or packing reported after the release's check.
  const cells = new Map((await tx.workOrderSize.findMany({ where: { id: { in: cellIds } }, select: { id: true, size: true, colourway: { select: { code: true } } } })).map((cell) => [cell.id, `${cell.colourway.code} ${cell.size}`]))
  const baskets = await tx.bundle.findMany({ where: { workOrderSizeId: { in: [...new Set(left.map((release) => release.workOrderSizeId))] }, status: 'ACTIVE' }, select: { id: true, workOrderId: true, workOrderSizeId: true, quantity: true } })
  const ids = baskets.map((basket) => basket.id)
  const operations = await readOperationsOf(tx, baskets.map((basket) => basket.workOrderId))
  const moves = await readMoves(tx, ids)
  const edits = await readEdits(tx, ids)
  const reports = standingScans((await tx.operationScan.findMany({ where: { bundleId: { in: ids }, kind: { in: ['REPORT', 'CORRECTION', 'UNDO'] } }, select: SCAN_COLUMNS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[])
  const ticks = await tx.operationChecklistResult.findMany({ where: { bundleId: { in: ids } }, select: { ...TICK, bundleId: true, workOrderOperationId: true }, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })
  const tiles = withTiles([], PACKING_TILES, 'en') as TileStep[]
  // A tile beside a photo step of the same name carries `_POINTS`; a plain tick (a photo's) answers no point.
  const pointTicks = ticks.filter((tick) => tick.points.length > 0 || tick.outcome !== 'DONE').map((tick) => ({ ...tick, stepCode: tick.stepCode.replace(/_POINTS$/, '') }))
  const packed = (basket: (typeof baskets)[number], checkedAt: Date | null): boolean => {
    const route = basketRoute(operations.get(basket.workOrderId) ?? [], edits.get(basket.id) ?? [])
    return scannedOperations(route)
      .filter((step) => step.workCentreKind === 'PACKING')
      .some((step) => {
        const report = reports.get(standingKey(basket.id, step.id))
        const own = freshTicks(pointTicks.filter((tick) => tick.bundleId === basket.id && tick.workOrderOperationId === step.id), sentBackAt(moves.get(basket.id) ?? [], route, step.id))
        const answered = pointsTicked(tiles, own, null)
        return (report !== undefined && (checkedAt === null || report.serverTime.getTime() >= checkedAt.getTime())) || tiles.every((tile) => tileDone(tile, answered))
      })
  }

  const released = new Set(releases.flatMap((release) => (release.bundleId ? [release.bundleId] : [])))
  const lotCells = new Set(left.flatMap((release) => (release.bundleId === null ? [release.workOrderSizeId] : [])))
  // Open: a basket released from its own check, or (its check was of the whole lot) one of a cell released that way — and not packed since.
  const openBaskets = new Set([
    ...left.flatMap((release) => {
      const basket = release.bundleId ? baskets.find((entry) => entry.id === release.bundleId) : undefined
      return basket && !packed(basket, release.inspection.decidedAt) ? [basket.id] : []
    }),
    ...baskets.flatMap((basket) => (lotCells.has(basket.workOrderSizeId) && !released.has(basket.id) && !packed(basket, null) ? [basket.id] : [])),
  ])
  const counts = await cellCounts(tx, cellIds)
  const asked = cellIds.flatMap((cellId) => {
    const serials = lines.filter((line) => line.workOrderSizeId === cellId).flatMap((line) => line.serials)
    if (serials.length > 0) return [{ label: cells.get(cellId) ?? '', garments: serials.filter((serial) => serial.bundleId !== null && openBaskets.has(serial.bundleId)).length }]
    const own = left.filter((release) => release.workOrderSizeId === cellId && release.bundleId !== null && openBaskets.has(release.bundleId)).reduce((sum, release) => sum + release.garments, 0)
    // Released with a check of the whole lot: less the garments of the cell's other baskets that were packed on the phone.
    const lot = left.filter((release) => release.workOrderSizeId === cellId && release.bundleId === null).reduce((sum, release) => sum + release.garments, 0)
    const lotPacked = lot === 0 ? 0 : baskets.filter((basket) => basket.workOrderSizeId === cellId && !released.has(basket.id) && !openBaskets.has(basket.id)).reduce((sum, basket) => sum + basket.quantity, 0)
    const count = counts.get(cellId)!
    const here = lines.reduce((sum, line) => sum + (line.workOrderSizeId === cellId ? line.quantity : 0), 0)
    return [{ label: cells.get(cellId) ?? '', garments: leavesUnpacked({ netReleased: count.released - count.reversed, open: own + Math.max(0, lot - lotPacked), onShipments: count.onShipments, here }) }]
  }).filter((cell) => cell.garments > 0)
  return asked.length === 0 ? null : packagingLeavesCheck(asked)
}
