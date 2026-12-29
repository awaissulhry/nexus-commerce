import { z } from 'zod'
import { floorRequestBody } from '@nexus/factory-domain/product/changes/contracts'
import { finishBody, scanBody } from '../../modules/inventory/counts-depth/contract'
import { moveBody as binMoveBody } from '../../modules/inventory/bin-moves/contract'
import { issueContract } from '../../modules/inventory/issue/contract'
import { issueBody as substituteBody } from '../../modules/inventory/substitutions/contract'
import { doneBody, stepBody } from '../../modules/inventory/tasks/contract'
import { queuedClockBody } from '../../modules/people/clock/contract'
import { reportContract } from '../../modules/plant/contract'
import { queuedProgressBody } from '../../modules/plant/requests/contract-depth'
import { flagsBody, lateBody } from '../../modules/production/baskets/signals-contract'
import { askBody, missingBody } from '../../modules/production/baskets/team-day-contract'
import { makeBundlesContract } from '../../modules/production/bundles/contract'
import { queuedAnswerBody, sendContract } from '../../modules/production/calls/contract'
import { tickBody } from '../../modules/production/checklists/contract'
import { cutContract, remnantContract } from '../../modules/production/cutting/contract'
import { loadTrolleyBody, receiveTrolleyBody, sendTrolleyBody, unloadTrolleyBody } from '../../modules/production/cutissue/contract'
import { giveManyContract, writeHandoverBody } from '../../modules/production/dispatch/contract'
import { noteBody, suggestionBody } from '../../modules/production/floornotes/contract'
import { seenBody } from '../../modules/production/instructions/contract'
import { addRollContract, countLayContract, undoRollContract } from '../../modules/production/lays/contract'
import { floorEndContract, floorStartContract } from '../../modules/production/offstandard/contract'
import { onBehalfBody, startForBody } from '../../modules/production/onbehalf/contract'
import { queuedScanBody } from '../../modules/production/repair/contract'
import { batchContract } from '../../modules/production/scans/contract'
import { handBackBody, partialBody, pauseBody, resumeBody, startBody } from '../../modules/production/terminal/contract'
import { openContract } from '../../modules/quality/inprocess/contract'
import { floorReportBody } from '../../modules/safety/incidents/contract'
import { checkPayload, finalPayload, incomingPayload } from '../../modules/quality/queue/contract'
import { moveBody, undoQueuedBody } from '../../modules/production/baskets/contract'
import { scanContract } from '../../modules/shipping/cartons/contract'

/**
 * What the floor keeps while it has no network goes to ONE route, `POST /floor/sync`, as an event of a kind with a payload the route's contract
 * leaves open; platform/floor-sync/kinds.ts reads each kind with its module's own body. The same bodies here, by kind.
 */
type Any = any
const id = z.uuid()
const scan = batchContract.body.shape.items.element
const on = (body: Any, more: Record<string, z.ZodType>): z.ZodType => body.extend(more)
export const LATER: Readonly<Record<string, z.ZodType>> = {
  'production.scan.report': scan,
  'production.scan.undo': scan,
  'production.scan.ask': scan,
  'production.cut.log': on(cutContract.body, { workOrderId: id }),
  'production.cut.remnant': on(remnantContract.body, { workOrderId: id, hideId: id }),
  'production.bundles.make': on(makeBundlesContract.body, { workOrderId: id }),
  'plant.report': reportContract.body,
  'production.offStandard.start': floorStartContract.body,
  'production.offStandard.end': floorEndContract.body,
  'andon.call.send': sendContract.body,
  'andon.call.answer': queuedAnswerBody,
  'andon.handover.write': writeHandoverBody,
  'andon.handover.seen': z.strictObject({ noteId: id, version: z.number().int().positive().optional() }),
  'people.clock.record': queuedClockBody,
  'production.scan.start': startBody,
  'production.scan.pause': pauseBody,
  'production.scan.resume': resumeBody,
  'production.scan.handBack': handBackBody,
  'production.scan.partial': partialBody,
  'production.scan.onBehalf': onBehalfBody,
  'production.scan.onBehalfStart': startForBody,
  'production.checklist.tick': tickBody,
  'production.floorNote.post': on(noteBody, { workOrderId: id }),
  'plant.request.progress': queuedProgressBody,
  'quality.inprocess.record': openContract.body,
  'production.repair.scan': queuedScanBody,
  'safety.incident.report': floorReportBody,
  'production.lay.roll': on(addRollContract.body, { layId: id }),
  'production.lay.undo': on(undoRollContract.body, { layId: id }),
  'production.lay.count': on(countLayContract.body, { layId: id }),
  'production.trolley.load': loadTrolleyBody,
  'production.trolley.unload': unloadTrolleyBody,
  'production.trolley.send': sendTrolleyBody,
  'production.trolley.receive': receiveTrolleyBody,
  'production.instruction.ack': seenBody,
  'product.change.report': floorRequestBody,
  'inventory.putAway': binMoveBody,
  'inventory.binMove': binMoveBody,
  'inventory.task.take': on(stepBody, { taskId: id }),
  'inventory.task.giveBack': on(stepBody, { taskId: id }),
  'inventory.task.done': on(doneBody, { taskId: id }),
  'inventory.count.scan': on(scanBody, { countId: id }),
  'inventory.count.finishBin': on(finishBody, { countId: id, locationId: id }),
  'inventory.pick.issue': on(issueContract.body, { workOrderId: id }),
  'inventory.substitute.issue': on(substituteBody, { substitutionId: id }),
  'shipping.carton.scan': on(scanContract.body, { shipmentId: id }),
  'production.baskets.flag': flagsBody,
  'production.baskets.late': lateBody,
  'floor.suggestion': suggestionBody,
  'production.team.missing': missingBody,
  'production.team.ask': askBody,
  'production.baskets.move': moveBody,
  'production.baskets.moveUndo': undoQueuedBody,
  'quality.final.record': finalPayload,
  'quality.incoming.record': incomingPayload,
  'quality.inprocess.results': checkPayload,
  'production.dispatch.give': giveManyContract.body,
}
/** What the envelope of a kept action adds on the way: never missing in its payload. */
export const FROM_THE_ENVELOPE: ReadonlySet<string> = new Set(['clientEventId', 'clientScanId', 'occurredAt', 'scannedAt', 'at', 'action', 'workerId'])
