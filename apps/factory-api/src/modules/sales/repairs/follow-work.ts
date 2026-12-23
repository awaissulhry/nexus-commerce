import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { stageMoveProblems, type HandMove, type RepairStage } from '@nexus/factory-domain/sales/repairs/rules'
import { command, type CommandCaller } from '../../../core/command'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { estimateHoldInCommand } from '../repairs-depth/hold'
import { lockRepair, moveStageInCommand } from './stages'
import { workOrderOf } from './store'

/**
 * The repair follows its work, so nobody presses the same twice: its work order started (the first scan, or the office) → "in repair"; its work order
 * complete → "repaired". Each once for one work order (its key names both), as the system, by the rules of the hand (stages.ts moveRepair): what a hand may
 * not do now, this leaves as it is: the garment is not here yet, the customer has not answered the estimate, somebody moved it already, or it went back into
 * repair after this work order.
 */
const BY_WORK: Readonly<Record<string, readonly HandMove[]>> = Object.freeze({ IN_PROGRESS: ['IN_REPAIR'], COMPLETED: ['IN_REPAIR', 'REPAIRED'] })

export async function repairFollowsWork(caller: CommandCaller, workOrderId: string, status: string, causationId?: string): Promise<RepairStage[]> {
  const moved: RepairStage[] = []
  for (const to of BY_WORK[status] ?? []) {
    const seen = await caller.withClient((db) => db.repairOrder.findFirst({ where: { workOrderId }, select: { id: true } }))
    if (!seen) return moved
    try {
      const { result, replayed } = await command(caller, { name: 'repairs.followWork', idempotencyKey: `repair-follows:${workOrderId}:${to}`, input: { workOrderId, to }, ...(causationId ? { causationId } : {}) }, async (tools) => {
        const repair = await lockRepair(tools, seen.id, undefined)
        const workOrder = await workOrderOf(tools.tx, repair)
        if (repair.workOrderId !== workOrderId || stageMoveProblems(to, { number: repair.number, stage: repair.stage as RepairStage, workOrder: workOrder.live }).length > 0 || (await estimateHoldInCommand(tools.tx, repair, to))) return { moved: false }
        await moveStageInCommand(tools, repair, to, {
          data: to === 'REPAIRED' ? { repairedAt: tools.now } : {},
          note: null,
          audit: { workOrder: workOrder.any?.number ?? null, workOrderStatus: workOrder.any?.status ?? null, byWork: true, ...(to === 'REPAIRED' ? { repairedAt: toUtcIso(tools.now) } : {}) },
        })
        return { moved: true }
      })
      if (result.moved && !replayed) moved.push(to)
    } catch (error) {
      // Sent back or cancelled meanwhile: it changes no more.
      if (error instanceof InvalidStateError) return moved
      throw error
    }
  }
  return moved
}

/** Listed in background.ts HANDLERS for the worker. */
export function repairFollowsHandler(): EventHandler {
  return defineHandler({
    name: 'sales.repairFollowsWork',
    events: ['workorder.status_changed'],
    async handle(event, { caller }) {
      const payload = event.payload as { workOrderId: string; to: string }
      await repairFollowsWork(caller, payload.workOrderId, payload.to, event.eventId)
    },
  })
}
