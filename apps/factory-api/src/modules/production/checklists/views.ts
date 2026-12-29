import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { openSteps, standingTicks, type ChecklistOutcome, type ChecklistStep } from '@nexus/factory-domain/production/checklists/rules'
// B-W2b-214: a step of a work instruction carries its icon and critical point (WI1:02).
import type { MarkedStep } from '@nexus/factory-domain/production/instructions/rules'
import { isOwn, type Viewer } from '@nexus/factory-domain/production/scans/rules'
import type { LookTile } from '@nexus/factory-domain/quality/final/tiles'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { workerGateFor } from '../../people/privacy/worker-gate'
import { floorOf, scanWorkOrder } from '../scans/access'
import { readEdits, readMoves } from '../baskets/store'
import { workStationOf, readHeader, readOperations, readStations, workerNames, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { bundleState } from '../terminal/views'
import type { BundleRef } from '../terminal/timing'
import { readBundleTicks, readTicks, stepsOfOperation, type TickRow } from './store'
import { basketStepsAt, firstLookAt, ticksThatCount, tileOfCode } from './tiles'

/**
 * The steps of a bundle at an operation (B-W2b-47; MES-102: "each with who and when"). The tablet: the steps, what stands
 * for each (when, whether it is the viewer's own), how many required ones are open. Another person's tick says "another
 * person" (no name) on an operator's tablet, the name on a team leader's where the site names workers (floor.lead), as a
 * refusal's words do. The office: one bundle's ticks, all of them, inside the work order record (Owner answer W1: names
 * only inside one record, never a list, filter or total; a site that records stations has no name to show).
 */

export function checklistView(steps: readonly (ChecklistStep & Partial<Pick<MarkedStep, 'icon' | 'critical'>>)[], ticks: readonly TickRow[], viewer: Viewer, names: ReadonlyMap<string, string>) {
  const standing = standingTicks(ticks)
  return {
    steps: steps.map((step) => {
      const tick = standing.get(step.code)
      return { code: step.code, words: step.words, required: step.required, icon: step.icon ?? null, critical: step.critical ?? false, tick: tick ? { outcome: tick.outcome as ChecklistOutcome, at: toUtcIso(tick.serverTime), mine: isOwn(tick, viewer), by: tick.workerId ? (names.get(tick.workerId) ?? null) : null } : null }
    }),
    open: openSteps(steps, ticks).length,
  }
}
export type ChecklistView = ReturnType<typeof checklistView>
/** With what a Done at a Quality step asks somebody to look at (./tiles.ts firstLookAt); null: nothing. */
export type BasketChecklistView = ChecklistView & { readonly look: LookTile[] | null }

/** The names a viewer sees on these ticks: their own, or all of them for a team leader. */
export async function tickNames(db: Reader, ticks: readonly TickRow[], viewer: Viewer, lead: boolean): Promise<Map<string, string>> {
  return workerNames(db, ticks.map((tick) => tick.workerId).filter((workerId) => workerId !== null && (lead || workerId === viewer.workerId)))
}

export const floorViewerOf = async (db: Reader, context: { readonly actorId: string; readonly deviceId: string; readonly siteId: string }): Promise<Viewer> => {
  const scanSubject = await scanSubjectFor(db, context.siteId)
  return { scanSubject, workerId: scanSubject === 'WORKER' ? context.actorId : null, stationId: await workStationOf(db, context.deviceId) }
}

/**
 * One basket's steps at an operation as a tablet shows them: the operation's own, and packing's tiles of the final check, which hold its
 * Finish. The nine points of the check itself are signed on the basket's page (`check`); what a Done asks of them is `look`, one press here.
 */
export async function basketChecklist(db: Reader, input: { readonly bundleId: string; readonly operationId: string; readonly viewer: Viewer; readonly lead: boolean; readonly locale?: string | null | undefined; readonly check?: boolean | undefined }): Promise<BasketChecklistView> {
  const { workOrderId } = (await db.bundle.findUnique({ where: { id: input.bundleId }, select: { workOrderId: true } }))!
  const moves = (await readMoves(db, [input.bundleId])).get(input.bundleId) ?? []
  const route = basketRoute(await readOperations(db, workOrderId), (await readEdits(db, [input.bundleId])).get(input.bundleId) ?? [])
  const at = await basketStepsAt(db, { workOrder: (await readHeader(db, workOrderId))!, route, operationId: input.operationId, bundleId: input.bundleId, moves }, input.locale)
  const ticks = ticksThatCount(at, await readTicks(db, input.bundleId, input.operationId))
  const look = firstLookAt(at, ticks)?.tiles ?? null
  const steps = at.way === null || input.check ? at.steps : at.steps.filter((step) => !step.tile)
  return { ...checklistView(steps, ticks, input.viewer, await tickNames(db, ticks, input.viewer, input.lead)), look }
}

/** GET /production/checklists/state: the operation as the operation screen decides it (terminal's state), and its steps. */
export async function checklistState(caller: CommandCaller, query: BundleRef) {
  const context = floorOf(caller)
  const state = await bundleState(caller, query)
  return caller.withClient(async (db) => {
    const viewer = await floorViewerOf(db, context)
    // B-W2b-214: the steps in the signed-in worker's language (MES-120).
    const locale = (await db.worker.findUnique({ where: { id: context.actorId }, select: { locale: true } }))?.locale ?? null
    return { bundle: { id: state.bundle.id, code: state.bundle.code }, operation: state.operation, ...(await basketChecklist(db, { bundleId: state.bundle.id, operationId: state.operation.id, viewer, lead: holds(actorOf(context), 'floor.lead'), locale })) }
  })
}

/** GET /production/checklists/work-orders/:workOrderId?bundleId: one bundle's steps, operation by operation, with every tick. */
export async function workOrderChecklists(caller: CommandCaller, workOrderId: string, bundleId: string) {
  const workOrder = await scanWorkOrder(caller, workOrderId, 'workorders.view')
  return caller.withClient(async (db) => {
    const bundle = isUuid(bundleId) ? await db.bundle.findFirst({ where: { id: bundleId, workOrderId: workOrder.id }, select: { id: true, code: true } }) : null
    if (!bundle) throw new NotFoundError('Bundle not found.', 'Fascio non trovato.')
    const ticks = await readBundleTicks(db, bundle.id)
    const who = await workerGateFor(db, workOrder.siteId)
    const names = await workerNames(db, who.lookup(ticks.map((tick) => tick.workerId)))
    const stations = await readStations(db, ticks.map((tick) => tick.stationId))
    const operations = []
    for (const operation of await readOperations(db, workOrder.id)) {
      const steps = await stepsOfOperation(db, operation.id)
      const own = ticks.filter((tick) => tick.workOrderOperationId === operation.id)
      if (steps.length === 0 && own.length === 0) continue
      operations.push({
        operation: { id: operation.id, seq: operation.seq, code: operation.code, name: operation.name },
        // A tick on a tile of the final check is no step of the routing: its word goes beside them.
        steps: [
          ...steps.map((step) => ({ code: step.code, words: step.words, required: step.required })),
          ...[...new Set(own.map((tick) => tick.stepCode))].flatMap((code) => (steps.some((step) => step.code === code) ? [] : [{ code, words: tileOfCode(code)?.words.en ?? code, required: false }])),
        ],
        open: openSteps(steps, own).length,
        ticks: own.map((tick) => ({ id: tick.id, stepCode: tick.stepCode, outcome: tick.outcome as ChecklistOutcome, points: [...tick.points], at: toUtcIso(tick.serverTime), deviceTime: tick.deviceTime ? toUtcIso(tick.deviceTime) : null, by: who.name(tick.workerId, names), byHidden: who.hidden(tick.workerId), station: tick.stationId ? (stations.get(tick.stationId)?.code ?? null) : null })),
      })
    }
    return { bundle, operations }
  })
}
