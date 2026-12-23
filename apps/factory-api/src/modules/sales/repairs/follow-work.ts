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
 * complete → "repaired". As the system, by the rules of the hand (stages.ts moveRepair). What a hand may not do now stays as it is and is looked at again when
 * the garment arrives or the customer says yes to the estimate: work can begin before both. Each move is made once for one work order: a repair that somebody
 * put back into repair is moved by its next work order, never again by the old one.
 */
const BY_WORK: Readonly<Record<string, readonly HandMove[]>> = Object.freeze({ IN_PROGRESS: ['IN_REPAIR'], COMPLETED: ['IN_REPAIR', 'REPAIRED'], CLOSED: ['IN_REPAIR', 'REPAIRED'] })
const NAME = 'repairs.followWork'

/** Nothing to move now: the command leaves nothing behind, so the next event asks again. */
class NotNow extends Error {}

/** `cause`: what happened (the event's id): the same one twice moves nothing twice. */
export async function repairFollowsWork(caller: CommandCaller, of: { readonly workOrderId: string } | { readonly repairId: string }, cause: string): Promise<RepairStage[]> {
  const where = 'repairId' in of ? { id: of.repairId } : { workOrderId: of.workOrderId }
  const seen = await caller.withClient(async (db) => {
    const repair = await db.repairOrder.findFirst({ where, select: { id: true, workOrderId: true } })
    return repair?.workOrderId ? { repairId: repair.id, workOrder: await db.workOrder.findUnique({ where: { id: repair.workOrderId }, select: { id: true, number: true, status: true, createdAt: true } }) } : null
  })
  if (!seen?.workOrder) return []
  const { repairId, workOrder } = seen
  const moved: RepairStage[] = []
  for (const to of BY_WORK[workOrder.status] ?? []) {
    try {
      const { replayed } = await command(caller, { name: NAME, idempotencyKey: `repair-follows:${cause}:${to}`, input: { repairId, workOrderId: workOrder.id, to }, causationId: cause }, async (tools) => {
        const repair = await lockRepair(tools, repairId, undefined)
        const now = await workOrderOf(tools.tx, repair)
        if (now.any?.id !== workOrder.id || stageMoveProblems(to, { number: repair.number, stage: repair.stage as RepairStage, workOrder: now.live }).length > 0) throw new NotNow()
        if (await estimateHoldInCommand(tools.tx, repair, to)) throw new NotNow()
        // Whoever moved it since this work order was made, a person or the work: it was there once with this work order, and somebody put it back.
        const before = await tools.tx.repairStageEvent.findFirst({ where: { repairId: repair.id, stage: to, at: { gte: workOrder.createdAt } }, select: { id: true } })
        if (before) throw new NotNow()
        await moveStageInCommand(tools, repair, to, {
          data: to === 'REPAIRED' ? { repairedAt: tools.now } : {},
          note: null,
          audit: { workOrder: workOrder.number, workOrderStatus: now.any.status, byWork: true, ...(to === 'REPAIRED' ? { repairedAt: toUtcIso(tools.now) } : {}) },
        })
        return { to }
      })
      if (!replayed) moved.push(to)
    } catch (error) {
      if (error instanceof NotNow) continue
      // Sent back or cancelled meanwhile: it changes no more.
      if (error instanceof InvalidStateError) return moved
      throw error
    }
  }
  return moved
}

/** The stages from which work that began already goes on: the garment is here, the customer said yes. */
const GOES_ON: readonly string[] = Object.freeze(['RECEIVED', 'APPROVED'])

/** Listed in background.ts HANDLERS for the worker. */
export function repairFollowsHandler(): EventHandler {
  return defineHandler({
    name: 'sales.repairFollowsWork',
    events: ['workorder.status_changed', 'repair.stage_changed'],
    async handle(event, { caller }) {
      const payload = event.payload as { workOrderId: string | null; repairId?: string; to: string }
      if (event.type === 'repair.stage_changed') {
        if (payload.repairId && GOES_ON.includes(payload.to)) await repairFollowsWork(caller, { repairId: payload.repairId }, event.eventId)
      } else if (payload.workOrderId) await repairFollowsWork(caller, { workOrderId: payload.workOrderId }, event.eventId)
    },
  })
}
