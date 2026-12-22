import { toUtcIso } from '@nexus/factory-domain/core/time'
import { effectiveMoves } from '@nexus/factory-domain/production/baskets/place'
import { standingScans, type ScanFact } from '@nexus/factory-domain/production/scans/rules'
import { secondPersonReasons } from '@nexus/factory-domain/quality/release/rules'
import { passStepOf, sentBackAt } from '@nexus/factory-domain/quality/final/tiles'
import { standingChecksOf, type StandingCheck } from '../../quality/final/basket-check'
import { ruleInForce } from '../../quality/final/facts'
import { readOperationsOf, SCAN_COLUMNS, type Reader } from '../scans/store'
import { readMoves } from './store'

/** Reads the lists of the final checks share: the phone's home (./home.ts) and the office's Quality check (./check-list.ts). */

/** The check that stands for each of these baskets, signed since it was last sent back. */
export async function standingChecksOfBaskets(db: Reader, baskets: readonly { readonly bundleId: string; readonly workOrderId: string }[]): Promise<Map<string, StandingCheck>> {
  const moves = await readMoves(db, baskets.map((basket) => basket.bundleId))
  const operations = await readOperationsOf(db, [...new Set(baskets.map((basket) => basket.workOrderId))])
  return standingChecksOf(db, baskets.map(({ bundleId, workOrderId }) => ({ bundleId, sentBackAt: sentBackAt(moves.get(bundleId) ?? [], passStepOf(operations.get(workOrderId) ?? [])?.id) })))
}

/** Of these baskets, checked and not released, the ones a second person must release (the release's own rule: quality/release secondPersonReasons). */
export async function needSecondPerson(db: Reader, tenantId: string, baskets: readonly { readonly bundleId: string; readonly workOrderSizeId: string; readonly workOrderId: string; readonly overridden: boolean }[]): Promise<Set<string>> {
  if (baskets.length === 0) return new Set()
  const cells = new Map((await db.workOrderSize.findMany({ where: { id: { in: baskets.map((basket) => basket.workOrderSizeId) } }, select: { id: true, partyId: true, workOrder: { select: { companyId: true } } } })).map((cell) => [cell.id, cell]))
  const rules = new Map<string, Awaited<ReturnType<typeof ruleInForce>>>()
  for (const companyId of new Set([...cells.values()].map((cell) => cell.workOrder.companyId))) rules.set(companyId, await ruleInForce(db, tenantId, companyId))
  return new Set(
    baskets.flatMap((basket) => {
      const cell = cells.get(basket.workOrderSizeId)
      const rule = cell ? rules.get(cell.workOrder.companyId) : undefined
      if (!cell || !rule) return []
      const reasons = secondPersonReasons({ overridden: basket.overridden, rule: rule.rule, customerListed: cell.partyId !== null && rule.partyIds.includes(cell.partyId), conditions: rule.conditions })
      return reasons.length > 0 ? [basket.bundleId] : []
    }),
  )
}

/** The baskets something was reported or moved on after this moment of each (the quick undo of their release is over). */
export async function wentOnSince(db: Reader, baskets: readonly { readonly bundleId: string; readonly since: Date }[]): Promise<Set<string>> {
  const ids = [...new Set(baskets.map((basket) => basket.bundleId))]
  if (ids.length === 0) return new Set()
  const scans = standingScans((await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: { in: ['REPORT', 'CORRECTION', 'UNDO'] } }, select: SCAN_COLUMNS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[])
  const moves = await readMoves(db, ids)
  return new Set(
    baskets.flatMap(({ bundleId, since }) => {
      const later = (at: Date) => at.getTime() > since.getTime()
      const on = [...scans.values()].some((scan) => scan.bundleId === bundleId && later(scan.serverTime)) || effectiveMoves(moves.get(bundleId) ?? []).some((move) => later(move.serverTime))
      return on ? [bundleId] : []
    }),
  )
}

/** The releases of baskets this person made since the moment, that stand, newest first; `undo`: the quick undo is still open. */
export async function ownReleases(db: Reader, by: { readonly workerId: string | null; readonly userId: string | null }, since: Date, take = 50) {
  const rows = await db.qualityRelease.findMany({
    where: { bundleId: { not: null }, releasedAt: { gte: since }, releasedByWorkerId: by.workerId, releasedById: by.userId, reversals: { none: {} } },
    select: { id: true, bundleId: true, quantity: true, releasedAt: true, inspection: { select: { decidedAt: true } }, bundle: { select: { code: true } }, workOrderSize: { select: { size: true } } },
    orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
    take,
  })
  const on = await wentOnSince(db, rows.map((row) => ({ bundleId: row.bundleId!, since: row.inspection.decidedAt ?? row.releasedAt })))
  return rows.map((row) => ({ releaseId: row.id, bundleId: row.bundleId!, code: row.bundle?.code ?? '', size: row.workOrderSize.size, garments: row.quantity, releasedAt: toUtcIso(row.releasedAt), undo: !on.has(row.bundleId!) }))
}
