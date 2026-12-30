import type { PassRow } from '@nexus/factory-domain/production/baskets/pass'
import { firstPieceHold, firstPieceRefusal, heldOperations, OUTCOME_WORDS, type FirstPieceRefusal, type InProcessStatus } from '@nexus/factory-domain/quality/inprocess/rules'
import type { CommandTx } from '../../../core/command'
import { begunOperations, firstPieceRows } from '../../quality/inprocess/store'

/**
 * The first-piece hold on the operation screen (B-W2b-99; QHS-039; design floor.operation "Waiting first-piece approval
 * (held)", floor.inline "First piece approved → the operation screens of that run lift their hold"; B-W2b-69's note: a flag in
 * BundleFacts, a hold in workHold). The database's OperationScan_awaits_first_piece is the last word; these say it first, in
 * words, so a scan or a start is refused as a 409 (`refusal/FIRST_PIECE` with its one fix), never a 500 from the trigger.
 *
 *   firstPieceRefusalAt   the hook of every write of work (the scans' report, the terminal's start, resume and pieces so
 *                         far, an outside operation's report): null, or the refusal. Stopping and mending work (pause,
 *                         hand back, undo, correction) never asks it, as the trigger.
 *   firstPieceCardOf      the bundle card's flag (GET /production/scans/card): which operations of the work order wait,
 *                         whether this bundle is a first piece's own (it goes through), the newest first piece and the words.
 *
 * Read in the caller's scope (a floor device at its own site, the office): the work order's in-process checks.
 */

type Reader = Pick<CommandTx, 'inProcessCheck' | 'workOrder' | 'bundle' | 'holdPass' | 'operationScan'>

/**
 * owr-s5-c15-fold (BLOCKS.md C19): the FIRST_PIECE passes of a work order ("Run on, first piece pending", factory-db HoldPass with no
 * basket): the first pieces they name.
 */
export async function firstPiecePassesOf(db: Pick<CommandTx, 'holdPass'>, workOrderId: string): Promise<(PassRow & { readonly givenAt: Date })[]> {
  const rows = await db.holdPass.findMany({ where: { workOrderId, kind: 'FIRST_PIECE', bundleId: null }, select: { recordId: true, bundleId: true, reason: true, givenAt: true } })
  return rows.map((row) => ({ ...row, kind: 'FIRST_PIECE' as const }))
}

interface HeldScan {
  readonly workOrderId: string
  readonly bundleId: string
  readonly workOrderOperationId: string
  /** When queued work was done, by the server's clock (factory-domain scans/worked-at): a first piece asked later does not hold it. */
  readonly workedAt?: Date | null | undefined
}

/** Does this bundle's run wait for its first piece at this operation? The refusal in words, or null. */
export async function firstPieceRefusalAt(db: Reader, scan: HeldScan, options: { readonly passes?: boolean } = {}): Promise<FirstPieceRefusal | null> {
  return (await firstPieceAt(db, scan, options)).refusal
}

/**
 * The first-piece hold of this bundle's run at this operation: the refusal in words (null: it goes on), and — owr-s5-c15-fold (C19) —
 * the passes that let a waiting run go on (every first piece holding it is passed): what the act declares (baskets/pass-declare).
 */
export async function firstPieceAt(db: Reader, scan: HeldScan, options: { readonly passes?: boolean } = {}): Promise<{ readonly refusal: FirstPieceRefusal | null; readonly covering: readonly (PassRow & { readonly givenAt: Date })[] }> {
  const rows = await firstPieceRows(db, scan.workOrderId)
  if (rows.length === 0) return { refusal: null, covering: [] }
  // `passes: false` (an act no pass is for: the office's outside report): the run waits, as before the passes.
  const passes = options.passes === false ? [] : await firstPiecePassesOf(db, scan.workOrderId)
  const begun = (await begunOperations(db, scan.bundleId)).has(scan.workOrderOperationId)
  const hold = firstPieceHold(rows, { ...scan, begun }, new Set(passes.map((pass) => pass.recordId)))
  if (hold.passed) return { refusal: null, covering: passes.filter((pass) => hold.holdingIds.includes(pass.recordId)) }
  if (!hold.held) return { refusal: null, covering: [] }
  const workOrder = await db.workOrder.findUnique({ where: { id: scan.workOrderId }, select: { number: true } })
  const first = hold.check?.bundleId ? await db.bundle.findUnique({ where: { id: hold.check.bundleId }, select: { code: true } }) : null
  return { refusal: firstPieceRefusal({ workOrderNumber: workOrder?.number ?? '', firstBundleCode: first?.code ?? null, rejected: hold.check?.outcome === 'REJECTED' }), covering: [] }
}

export interface FirstPieceCard {
  /** Operations of the work order where this bundle waits for a first piece (its own, and one begun there before, do not). */
  readonly heldOperationIds: string[]
  /** This bundle is a first piece's own: it is worked to be checked. */
  readonly firstBundle: boolean
  /** The newest first piece of the work order not cancelled. */
  readonly check: { readonly id: string; readonly status: InProcessStatus; readonly outcome: string | null; readonly outcomeWords: { readonly it: string; readonly en: string } | null; readonly workOrderOperationId: string | null } | null
  /** The hold in words, when an operation of this bundle waits. */
  readonly message: string | null
  readonly fix: string | null
}

/** The bundle card's first-piece flag, or null when nobody asked a first piece of the work order. */
export async function firstPieceCardOf(db: Reader, bundle: { readonly id: string; readonly workOrderId: string; readonly code: string }, operationIds: readonly string[], workOrderNumber: string): Promise<FirstPieceCard | null> {
  const rows = await firstPieceRows(db, bundle.workOrderId)
  const standing = rows.filter((row) => row.status !== 'CANCELLED')
  if (standing.length === 0) return null
  const firstBundle = standing.some((row) => row.bundleId === bundle.id)
  // owr-s5-c15-fold (C19): a run passed ("Run on, first piece pending") does not wait.
  const passedIds = new Set((await firstPiecePassesOf(db, bundle.workOrderId)).map((pass) => pass.recordId))
  const held = firstBundle ? [] : heldOperations(rows, operationIds, passedIds, await begunOperations(db, bundle.id))
  // The first piece the screen shows: the newest that holds one of this bundle's operations, else the newest of all.
  const holding = standing.filter((row) => row.outcome !== 'APPROVED' && (row.workOrderOperationId === null ? held.length > 0 : held.includes(row.workOrderOperationId)))
  const newest = [...(holding.length > 0 ? holding : standing)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!
  const first = newest.bundleId && newest.bundleId !== bundle.id ? await db.bundle.findUnique({ where: { id: newest.bundleId }, select: { code: true } }) : null
  const words = held.length > 0 ? firstPieceRefusal({ workOrderNumber, firstBundleCode: first?.code ?? (newest.bundleId === bundle.id ? bundle.code : null), rejected: newest.outcome === 'REJECTED' }) : null
  return {
    heldOperationIds: held,
    firstBundle,
    check: { id: newest.id, status: newest.status, outcome: newest.outcome, outcomeWords: newest.outcome ? OUTCOME_WORDS[newest.outcome] : null, workOrderOperationId: newest.workOrderOperationId },
    message: words?.message ?? null,
    fix: words?.fix ?? null,
  }
}
