import { standingKey, type ScanFact } from '../scans/rules'
import type { MoveReason } from './moves'
import { scannedSteps, type RouteOperation } from './route'

/**
 * Where a basket is (owb- order workflow, S5 fl1; build/briefs/owb-fl2.md step 1 is the spec; LF _owb-fl-common.md § 1 "the
 * place of a basket = its scans + BasketMove rows"). Pure; the other of the pair with ./route.ts: `route` is the basket's own
 * route (basketRoute), `standing` its standing reports (scans/rules standingScans), `moves` its hand moves (BasketMove rows,
 * oldest first).
 *
 *   no move that counts   EXACTLY today: the first scanned step of the route with no standing report (scans/rules
 *                         operationFor with no station); every step reported → null (Ready to ship). `how: 'SCANS'`
 *   a move counts         M = the newest move that counts (an UNDO and the move it undoes count for nothing). Its step
 *                         (`toOperationId`; null = Ready to ship) is the anchor. The place is the first scanned step of the
 *                         route from the anchor on (in route order) with no standing report NEWER than M; none → null
 *                         (Ready to ship). `how: 'MOVE'`
 *
 * So a report older than the move is work done before the basket came back (a BACK from Quality to Stitching: Stitching is
 * done again); a report after the move moves it on (a hand move Cutting → Stitching, then a Stitching report: Quality; Cutting
 * stays unreported, by design). A second Done at a step whose report is older than the move writes a FORWARD move (fl2): the
 * basket goes on without a second scan.
 */

/** One hand move of the basket, as the readers read BasketMove. */
export interface MoveFact {
  readonly id: string
  readonly kind: 'FORWARD' | 'BACK' | 'TAKEN_HERE' | 'UNDO'
  readonly fromOperationId: string | null
  readonly toOperationId: string | null
  /** UNDO: the move it undoes. */
  readonly undoesId: string | null
  readonly serverTime: Date
  /** BACK: why it went back (owr-s5-13 reads REDO: redoMoveOf); absent: not read here; null: no reason. */
  readonly reason?: MoveReason | null | undefined
}

export interface BasketPlace {
  /** The step the basket is at; null: Ready to ship. */
  readonly operationId: string | null
  /** SCANS: from the scans alone, as today; MOVE: from a hand move. */
  readonly how: 'SCANS' | 'MOVE'
}

/** The moves that count: every move but the UNDO rows and the moves they undo, oldest first. */
export function effectiveMoves<Move extends MoveFact>(moves: readonly Move[]): Move[] {
  const undone = new Set(moves.flatMap((move) => (move.kind === 'UNDO' && move.undoesId ? [move.undoesId] : [])))
  return moves.filter((move) => move.kind !== 'UNDO' && !undone.has(move.id)).sort((a, b) => a.serverTime.getTime() - b.serverTime.getTime())
}

/** The newest move that counts, or null. */
export function lastMove<Move extends MoveFact>(moves: readonly Move[]): Move | null {
  return effectiveMoves(moves).at(-1) ?? null
}

/** Where the basket is (see the file's head). */
export function basketPlace(route: readonly RouteOperation[], standing: ReadonlyMap<string, Pick<ScanFact, 'serverTime'>>, bundleId: string, moves: readonly MoveFact[]): BasketPlace {
  const scanned = scannedSteps(route)
  const move = lastMove(moves)
  if (!move) {
    const open = scanned.find((operation) => !standing.has(standingKey(bundleId, operation.id)))
    return { operationId: open?.id ?? null, how: 'SCANS' }
  }
  if (move.toOperationId === null) return { operationId: null, how: 'MOVE' }
  const anchor = route.find((operation) => operation.id === move.toOperationId)
  // The anchor is a step of the work order; skipped for this basket since, the walk starts at the next scanned step after it.
  const from = anchor ? scanned.findIndex((operation) => operation.seq >= anchor.seq) : 0
  const after = move.serverTime.getTime()
  const open = (from < 0 ? [] : scanned.slice(from)).find((operation) => {
    const report = standing.get(standingKey(bundleId, operation.id))
    return !report || report.serverTime.getTime() <= after
  })
  return { operationId: open?.id ?? null, how: 'MOVE' }
}

/**
 * The farthest place the basket was ever at, for who reads its way without its steps back (the customer): where it stood after each report and
 * each move, and the one farthest on its route. An undone move and a report taken back count for nothing: the basket never was there. Null:
 * it never went back, so the farthest is where it is.
 */
export function farthestPlace(route: readonly RouteOperation[], standing: ReadonlyMap<string, Pick<ScanFact, 'serverTime'>>, bundleId: string, moves: readonly MoveFact[]): { readonly operationId: string | null } | null {
  const counted = effectiveMoves(moves)
  if (counted.length === 0) return null // reports alone only walk on
  const scanned = scannedSteps(route)
  const own = scanned.flatMap((operation) => {
    const report = standing.get(standingKey(bundleId, operation.id))
    return report ? [{ key: standingKey(bundleId, operation.id), report }] : []
  })
  const times = [...new Set([...counted.map((move) => move.serverTime.getTime()), ...own.map(({ report }) => report.serverTime.getTime())])].sort((a, b) => a - b)
  let far = -1
  let back = false
  for (const time of times) {
    const at = basketPlace(route, new Map(own.filter(({ report }) => report.serverTime.getTime() <= time).map(({ key, report }) => [key, report])), bundleId, counted.filter((move) => move.serverTime.getTime() <= time)).operationId
    const index = at === null ? scanned.length : scanned.findIndex((operation) => operation.id === at)
    if (index < far) back = true
    far = Math.max(far, index)
  }
  return back ? { operationId: scanned[far]?.id ?? null } : null
}

/**
 * owr-s5-ov-c3 (BLOCKS.md C38): whether a hand move had put the basket INTO `report`'s step when that report was taken — basketPlace as
 * of just before it (only the moves and the standing reports older than it). The report was then judged as moved in (production/guards
 * GuardFacts.movedInto: no step before it skipped, no earlier report capping it); a correction of that report is judged the same way.
 */
export function movedIntoAt(
  route: readonly RouteOperation[],
  standing: ReadonlyMap<string, Pick<ScanFact, 'id' | 'serverTime'>>,
  bundleId: string,
  moves: readonly MoveFact[],
  report: Pick<ScanFact, 'id' | 'workOrderOperationId' | 'serverTime'>,
): boolean {
  const at = report.serverTime.getTime()
  const before = new Map([...standing].filter(([, scan]) => scan.id !== report.id && scan.serverTime.getTime() < at))
  const place = basketPlace(route, before, bundleId, moves.filter((move) => move.serverTime.getTime() < at))
  return place.how === 'MOVE' && place.operationId === report.workOrderOperationId
}

// ---- owr-s5-13: "Work again" opens the steps it went back over ------------------------------------------------------------------

/**
 * owr-s5-13 (look row W-93, design walk 93; the Owner's yes of 2026-11-30: "After Work again, the step may start again. The worker taps
 * Start, then Done … Moved by mistake stays blocked") — the REDO move that opens steps for a new round: the newest BACK move that counts
 * (not an UNDO, not undone by one), when its reason is REDO. A later BACK for another reason (Moved by mistake, Other), and the Undo of
 * the REDO move, close them again: null. The database holds the same rule (…_production_redo_start_guards,
 * factory_operation_scan_timing_check). The round's second Dones are FORWARD moves, so the round goes on over every step it went back
 * over.
 */
export function redoMoveOf<Move extends MoveFact>(moves: readonly Move[]): Move | null {
  const back = effectiveMoves(moves)
    .filter((move) => move.kind === 'BACK')
    .at(-1)
  return back !== undefined && back.reason === 'REDO' ? back : null
}

/**
 * The basket came back to be worked again, and that is what counts: the newest move that counts is a BACK for a REDO, and the basket does not
 * stand at the quality step again (`atCheck`). `note`: what Quality wrote ("Not good"); null: the team leader's "Work again", which has no
 * words. A later move on, or its Undo, ends it. Null: it did not come back.
 */
export function sentBackOf<Move extends MoveFact & { readonly note: string | null }>(moves: readonly Move[], atCheck: boolean): { readonly note: string | null } | null {
  const newest = atCheck ? undefined : effectiveMoves(moves).at(-1)
  return newest?.kind === 'BACK' && newest.reason === 'REDO' ? { note: newest.note?.trim() || null } : null
}

/**
 * Whether the REDO move reopens a standing report of `operationId` for a new round: it went back to this step or an earlier one (by the
 * work order's operation seq, as the database compares them) and the report is not newer than the move (basketPlace's rule: a report at
 * the move's moment is older).
 */
export function reopenedByRedo(operations: readonly Pick<RouteOperation, 'id' | 'seq'>[], redo: MoveFact | null, operationId: string, report: Pick<ScanFact, 'serverTime'>): boolean {
  if (redo === null || redo.toOperationId === null) return false
  const back = operations.find((operation) => operation.id === redo.toOperationId)
  const here = operations.find((operation) => operation.id === operationId)
  return back !== undefined && here !== undefined && back.seq <= here.seq && report.serverTime.getTime() <= redo.serverTime.getTime()
}

/**
 * The standing reports a START is judged on (owr-s5-13; the terminal's START, apps/factory-api terminal/timing.ts): the bundle's
 * standing reports without the ones its REDO move reopened. With no REDO move: the same reports (today's answers).
 */
export function standingForStart<Fact extends Pick<ScanFact, 'bundleId' | 'workOrderOperationId' | 'serverTime'>>(
  operations: readonly Pick<RouteOperation, 'id' | 'seq'>[],
  standing: ReadonlyMap<string, Fact>,
  bundleId: string,
  moves: readonly MoveFact[],
): Map<string, Fact> {
  const redo = redoMoveOf(moves)
  if (redo === null) return new Map(standing)
  return new Map([...standing].filter(([, fact]) => !(fact.bundleId === bundleId && reopenedByRedo(operations, redo, fact.workOrderOperationId, fact))))
}
