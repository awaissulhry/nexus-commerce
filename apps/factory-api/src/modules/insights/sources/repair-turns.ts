import { actingPermission, type AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { repairTurnWords } from '@nexus/factory-domain/insights/words'
import { REPAIR_TURN_RIGHTS, repairTurnOf } from '@nexus/factory-domain/sales/repairs/turn'
import { reworkRoundOf, safetyStateOf, type RepairStage } from '@nexus/factory-domain/sales/repairs/rules'
import { newestOf, type EstimateStatus } from '@nexus/factory-domain/sales/repairs-depth/rules'
import { repairWall } from '../../sales/returns/bar'
import { safetyFactsOf } from '../../sales/repairs/store'
import { capped, partyNames, SOURCE_LIMIT, type Source } from './common'

/**
 * Whose turn is it with a repair: the garment is here, and the next act is ours (factory-domain sales/repairs/turn): one row for each repair, for
 * whoever may do that act. It opens the repair, whose big button is the act, and goes with it. The safety check has a row of its own
 * (./repair-checks.ts). The same walls as the list of repairs.
 */
const MAX_REPAIRS = 1000

export const repairTurns: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const found = await db.repairOrder.findMany({
      where: { AND: [repairWall(viewer.actor), { stage: { in: ['RECEIVED', 'ESTIMATED', 'APPROVED', 'IN_REPAIR', 'REPAIRED'] } }] },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: MAX_REPAIRS,
      select: { id: true, number: true, companyId: true, siteId: true, partyId: true, styleId: true, stage: true, workOrderId: true, returnLineId: true, receivedAt: true, repairedAt: true, createdAt: true, safetyCheckRequired: true, safetyCheckResult: true, safetyCheckedAt: true },
    })
    const ids = found.map((row) => row.id)
    if (ids.length === 0) return { kind: 'REPAIR_TURN', candidates: [], complete: true }
    const orders = new Map((await db.workOrder.findMany({ where: { id: { in: found.flatMap((row) => row.workOrderId ?? []) }, status: { not: 'CANCELLED' } }, select: { id: true, status: true } })).map((row) => [row.id, row]))
    const estimates = await db.repairEstimate.findMany({ where: { repairId: { in: ids } }, select: { repairId: true, revision: true, status: true } })
    const fitted = new Set((await db.fittingResult.findMany({ where: { alterationRepairId: { in: ids } }, select: { alterationRepairId: true } })).map((row) => row.alterationRepairId))
    const moves = new Map((await db.repairStageEvent.findMany({ where: { repairId: { in: ids } }, orderBy: [{ repairId: 'asc' }, { repairVersion: 'desc' }], distinct: ['repairId'], select: { repairId: true, fromStage: true, stage: true, at: true } })).map((row) => [row.repairId, row]))
    const waits = found.flatMap((row) => {
      const last = moves.get(row.id)
      const turn = repairTurnOf({
        stage: row.stage as RepairStage,
        workOrder: row.workOrderId ? (orders.get(row.workOrderId) ?? null) : null,
        safety: safetyStateOf(safetyFactsOf(row)),
        agreed: row.returnLineId !== null || fitted.has(row.id),
        estimate: newestOf(estimates.filter((each) => each.repairId === row.id).map((each) => ({ revision: each.revision, status: each.status as EstimateStatus })))?.status ?? null,
        rework: last ? reworkRoundOf(row.stage as RepairStage, [{ from: last.fromStage as RepairStage | null, to: last.stage as RepairStage }]) : false,
      })
      if (turn === null || turn === 'CHECK') return []
      const scope = { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }
      const act = REPAIR_TURN_RIGHTS[turn]
      return actingPermission(viewer, { kind: 'REPAIR_TURN', scope, act }) === null ? [] : [{ row, turn, scope, act, since: last?.at ?? row.receivedAt ?? row.createdAt }]
    })
    const { rows, complete } = capped(waits, SOURCE_LIMIT)
    const names = await partyNames(db, rows.map((each) => each.row.partyId))
    const styleIds = [...new Set(rows.flatMap((each) => each.row.styleId ?? []))]
    const styles = new Map(styleIds.length > 0 ? (await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, name: true } })).map((style) => [style.id, style.name]) : [])
    const candidates = rows.map(
      ({ row, turn, scope, act, since }): AttentionCandidate => ({
        kind: 'REPAIR_TURN',
        state: turn,
        severity: 'MEDIUM',
        record: { type: 'RepairOrder', id: row.id, label: row.number },
        scope,
        ...repairTurnWords(turn, { number: row.number, garment: (row.styleId && styles.get(row.styleId)) || '—', customer: names.get(row.partyId) ?? '—' }),
        due: null,
        since,
        act,
      }),
    )
    return { kind: 'REPAIR_TURN', candidates, complete: complete && found.length < MAX_REPAIRS }
  })
