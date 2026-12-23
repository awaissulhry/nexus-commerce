import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { repairTurnWords } from '@nexus/factory-domain/insights/words'
import { can } from '@nexus/factory-domain/core/permissions'
import { REPAIR_TURN_RIGHTS, repairTurnOf, reworkWaitsFor, turnCalls } from '@nexus/factory-domain/sales/repairs/turn'
import { reworkRoundOf, safetyStateOf, type RepairStage } from '@nexus/factory-domain/sales/repairs/rules'
import { newestOf, type EstimateStatus } from '@nexus/factory-domain/sales/repairs-depth/rules'
import { wipForWorkOrders } from '../../production/scans/progress'
import { repairWall } from '../../sales/returns/bar'
import { safetyFactsOf } from '../../sales/repairs/store'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Whose turn is it with a repair: the garment is here, and the next act is ours (factory-domain sales/repairs/turn): one row for each repair, for
 * whoever has every right that act takes. It opens the repair, whose big button is the act, and goes with it. The safety check has a row of its own
 * (./repair-checks.ts). The same walls as the list of repairs.
 */
const MAX_REPAIRS = 1000

export const repairTurns: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.repairOrder.findMany({
      where: { AND: [repairWall(viewer.actor), { stage: { in: ['AWAITING_GOODS', 'RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR', 'REPAIRED'] } }] },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: MAX_REPAIRS,
      select: { id: true, number: true, companyId: true, siteId: true, partyId: true, styleId: true, stage: true, workOrderId: true, returnLineId: true, receivedAt: true, repairedAt: true, createdAt: true, safetyCheckRequired: true, safetyCheckResult: true, safetyCheckedAt: true },
    })
    const ids = found.map((row) => row.id)
    if (ids.length === 0) return { kind: 'REPAIR_TURN', candidates: [], complete: true }
    const orders = new Map((await db.workOrder.findMany({ where: { id: { in: found.flatMap((row) => row.workOrderId ?? []) }, status: { not: 'CANCELLED' } }, select: { id: true, status: true, number: true, createdAt: true, updatedAt: true } })).map((row) => [row.id, row]))
    // Has the floor finished every piece? Asked only of work orders in work that this reader completes.
    const inWork = found.flatMap((row) => {
      const order = row.stage === 'IN_REPAIR' && row.workOrderId ? orders.get(row.workOrderId) : undefined
      const mine = REPAIR_TURN_RIGHTS.COMPLETE.every((right) => can(viewer.actor, right, { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }))
      return order?.status === 'IN_PROGRESS' && mine ? [{ id: order.id, siteId: row.siteId }] : []
    })
    const works = inWork.length > 0 ? await wipForWorkOrders(db, inWork) : new Map()
    const estimates = await db.repairEstimate.findMany({ where: { repairId: { in: ids } }, select: { repairId: true, revision: true, status: true } })
    const fitted = new Set((await db.fittingResult.findMany({ where: { alterationRepairId: { in: ids } }, select: { alterationRepairId: true } })).map((row) => row.alterationRepairId))
    const moves = new Map((await db.repairStageEvent.findMany({ where: { repairId: { in: ids } }, orderBy: [{ repairId: 'asc' }, { repairVersion: 'desc' }], distinct: ['repairId'], select: { repairId: true, fromStage: true, stage: true, at: true } })).map((row) => [row.repairId, row]))
    const waits = found.flatMap((row) => {
      const last = moves.get(row.id)
      const order = row.workOrderId ? (orders.get(row.workOrderId) ?? null) : null
      const round = last ? reworkRoundOf(row.stage as RepairStage, [{ from: last.fromStage as RepairStage | null, to: last.stage as RepairStage }]) : false
      const turn = repairTurnOf({
        stage: row.stage as RepairStage,
        workOrder: order && { status: order.status, finished: works.get(order.id)?.allFinished === true },
        safety: safetyStateOf(safetyFactsOf(row)),
        agreed: row.returnLineId !== null || fitted.has(row.id),
        estimate: newestOf(estimates.filter((each) => each.repairId === row.id).map((each) => ({ revision: each.revision, status: each.status as EstimateStatus })))?.status ?? null,
        rework: reworkWaitsFor(round, order?.createdAt ?? null, last?.at ?? null),
      })
      // The check has a row of its own.
      if (turn === null || turn === 'CHECK' || !turnCalls(turn, order && { status: order.status, changedAt: order.updatedAt }, viewer.now)) return []
      const scope = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
      const rights = REPAIR_TURN_RIGHTS[turn]
      if (!rights.every((right) => can(viewer.actor, right, scope))) return []
      return [{ row, turn, scope, act: rights.slice(0, 1), order, since: last?.at ?? row.receivedAt ?? row.createdAt }]
    })
    const { rows, complete } = capped(waits, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((each) => each.row.partyId))
    const styleIds = [...new Set(rows.flatMap((each) => each.row.styleId ?? []))]
    const styles = new Map(styleIds.length > 0 ? (await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]) : [])
    const candidates = rows.map(
      ({ row, turn, scope, act, order, since }): AttentionCandidate => ({
        kind: 'REPAIR_TURN',
        state: turn,
        severity: 'MEDIUM',
        // A work order is released and completed where it stands.
        record: (turn === 'RELEASE' || turn === 'COMPLETE') && order ? { type: 'WorkOrder', id: order.id, label: order.number } : { type: 'RepairOrder', id: row.id, label: row.number },
        scope,
        ...repairTurnWords(turn, { number: row.number, garment: (row.styleId && styles.get(row.styleId)) || '—', customer: names.get(row.partyId) ?? '—' }),
        due: null,
        since,
        act,
      }),
    )
    return { kind: 'REPAIR_TURN', candidates, complete: complete && found.length < MAX_REPAIRS }
  })
