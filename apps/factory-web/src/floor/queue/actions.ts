import { FLOOR_SYNC_KINDS, QUEUED_ACTIONS } from '@nexus/factory-domain/floor-sync/kinds'
import type { ScanIdKind } from '@nexus/factory-domain/numbering/kinds'
import type { FloorMode } from '../model'

/**
 * Which floor actions queue and which wait for the network, as the tablet needs it (factory-domain floor-sync kinds:
 * the one list the API applies too). Queued: operation scans (report, undo, ask a correction), cut log entries and
 * remnants, making a bundle (its ticket numbered from the tablet's own BUNDLE block), garments scanned into cartons
 * (B-W2b-387). Held while offline: goods receipts and their lots, inspections, releases, garment serials (their numbers
 * come from the office at once), closing a carton and Packed.
 */

/** The label kinds this person's tablet numbers offline: a queued kind that prints a label, under a permission they hold. */
export function numberKindsOf(permissions: readonly string[]): ScanIdKind[] {
  const held = new Set(permissions)
  const kinds = new Set<ScanIdKind>()
  for (const kind of FLOOR_SYNC_KINDS) {
    const action = QUEUED_ACTIONS[kind]
    if (action.numbers && held.has(action.permission)) kinds.add(action.numbers)
  }
  return [...kinds]
}

/**
 * What waits for the network at a station of this mode (Home says it while offline), or null when all its work queues.
 * B-W2b-387: at packing, scans into cartons queue (`shipping.carton.scan`); closing a carton, Packed, printing and garment
 * serials wait.
 */
export function heldWorkOf(mode: FloorMode | null): 'receive' | 'inspect' | 'pack' | null {
  switch (mode) {
    case 'warehouse':
      return 'receive'
    case 'inspection':
      return 'inspect'
    case 'packing':
      return 'pack'
    default:
      return null
  }
}

/** The short key of a queued kind in the screen's words (`sync.what.<key>`). */
export const WHAT_KEY = {
  'production.scan.report': 'report',
  'production.scan.undo': 'undo',
  'production.scan.ask': 'ask',
  'production.cut.log': 'cut',
  'production.cut.remnant': 'remnant',
  'production.bundles.make': 'bundle',
  'plant.report': 'machine',
  // B-W2b-67
  'people.clock.record': 'clock',
  // B-W2b-70
  'andon.call.send': 'call',
  'andon.call.answer': 'callAnswer',
  'andon.handover.write': 'handover',
  'production.scan.onBehalf': 'onBehalf',
  // S5 N25: a start for a person (the report's twin).
  'production.scan.onBehalfStart': 'onBehalfStart',
  // B-W2b-69: the operation screen every shift.
  'production.scan.start': 'start',
  'production.scan.pause': 'pause',
  'production.scan.resume': 'resume',
  'production.scan.handBack': 'handBack',
  'production.scan.partial': 'partial',
  'production.checklist.tick': 'tick',
  'production.floorNote.post': 'note',
  'production.offStandard.start': 'noBundleStart',
  'production.offStandard.end': 'noBundleEnd',
  // B-W2b-102: a machine request's progress (Seen, On my way, It works) kept on the tablet.
  'plant.request.progress': 'progress',
  // B-W2b-126: a bundle scanned in or out at a repair station.
  'production.repair.scan': 'repair',
  // B-W2b-137: an incident report with the worker's name (one without a name never queues).
  'safety.incident.report': 'incident',
  // B-W2b-121: the lay at the cutting table and the trolleys to sewing (B-W2b-116, B-W2b-117 kinds).
  'production.lay.roll': 'layRoll',
  'production.lay.undo': 'layUndo',
  'production.lay.count': 'layCount',
  'production.trolley.load': 'trolleyLoad',
  'production.trolley.unload': 'trolleyUnload',
  'production.trolley.send': 'trolleySend',
  'production.trolley.receive': 'trolleyReceive',
  // B-W2b-115: a hide or the plan's checks of an incoming inspection, kept while the network is gone.
  'quality.incoming.record': 'incomingRecord',
  // B-W2b-151: the in-line check (B-W2b-105) and the final inspection's results (B-W2b-109) said in words, not "Action".
  'quality.inprocess.record': 'inlineRecord',
  'quality.inprocess.results': 'inlineResults',
  'quality.final.record': 'finalRecord',
  // B-W2b-214: Seen of a work instruction (the Spec & instructions screen is B-W2b-232's).
  'production.instruction.ack': 'instructionSeen',
  // B-W2b-226: a spec problem reported (its screen is B-W2b-232's "Report a spec problem").
  'product.change.report': 'specProblem',
  // B-W2b-292: a put-away and a move between bins by scan, a warehouse task's steps (the Move & put away screen is B-W2b-308's).
  'inventory.putAway': 'putAway',
  'inventory.binMove': 'binMove',
  'inventory.task.take': 'taskTake',
  'inventory.task.giveBack': 'taskGiveBack',
  'inventory.task.done': 'taskDone',
  // B-W2b-299: a unit scanned into a count and a bin finished (the Count screen is B-W2b-310's).
  'inventory.count.scan': 'countScan',
  'inventory.count.finishBin': 'countFinishBin',
  // B-W2b-298: an issue from the pick list by bin and an approved substitute's issue (the pick screen is B-W2b-310's).
  'inventory.pick.issue': 'pickIssue',
  'inventory.substitute.issue': 'substituteIssue',
  // B-W2b-384: a garment scanned into a carton at the packing bench (the Pack screen in depth is B-W2b-387's).
  'shipping.carton.scan': 'cartonScan',
  // owb-fl-f1c (S5's offline kinds, owb-fl2 / fl3): a basket moved by hand and its Undo, the leader's Do this first and Will be late,
  // Tell the office with the name (one without the name never queues).
  'production.baskets.move': 'basketMove',
  'production.baskets.moveUndo': 'basketMoveUndo',
  'production.baskets.flag': 'basketFlag',
  'production.baskets.late': 'basketLate',
  'floor.suggestion': 'suggestion',
  // owb-fl-lm4 (S5 LM round): the team leader's Team card — People missing today, Ask the office for help.
  'production.team.missing': 'teamMissing',
  'production.team.ask': 'teamAsk',
  // The team leader's share-out: baskets to several people in one press.
  'production.dispatch.give': 'shareOut',
  'andon.handover.seen': 'handoverSeen',
} as const

export type WhatKey = (typeof WHAT_KEY)[keyof typeof WHAT_KEY]
export const WHAT_KEYS = Object.values(WHAT_KEY) as readonly WhatKey[]

export const whatKeyOf = (kind: string): WhatKey | 'other' => (kind in WHAT_KEY ? WHAT_KEY[kind as keyof typeof WHAT_KEY] : 'other')
