import { REST_WITHOUT_YES, restWithoutYesWords, yesToAnotherVersionWords, type FirstPieceState } from '@nexus/factory-domain/production/one-first/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { thingsChanged } from '@nexus/factory-domain/product/versions/changed'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandTools } from '../../../core/command'
import { readSnapshots, REVISION_COLUMNS } from '../../product/versions/read'
import { livePiece, type PieceRow, type Reader } from './store'

/**
 * Before the series of an order starts, by whatever door (../print-start "Print and start the work" and "Make the rest", ../work-orders the
 * release by hand): is there a first piece, and did the customer say yes to it, as it is made now? A yes is for the version of the piece they
 * saw. When the product was changed since then it counts only while the thing itself is the same (product/versions/changed): else the question
 * says which version they saw and what is different. Once the rest was started nothing is asked any more.
 */
export async function yesMissing(db: Reader, orderId: string): Promise<{ readonly piece: PieceRow; readonly words: Words } | null> {
  const piece = await livePiece(db, orderId)
  if (!piece || (await db.orderPrint.count({ where: { salesOrderId: orderId, kind: 'FIRST' } })) > 0) return null
  if (piece.state !== 'SAID_YES') return { piece, words: restWithoutYesWords(piece.state as FirstPieceState) }
  const words = await seenAnotherVersion(db, piece)
  return words ? { piece, words } : null
}

/** The piece they said yes to is of another version than the order takes now, and different; null: it is the same thing. */
export async function seenAnotherVersion(db: Reader, piece: Pick<PieceRow, 'workOrderId' | 'salesOrderLineId'>): Promise<Words | null> {
  const [made, line] = [
    await db.workOrder.findUnique({ where: { id: piece.workOrderId }, select: { styleRevisionId: true } }),
    await db.salesOrderLine.findUnique({ where: { id: piece.salesOrderLineId }, select: { styleRevisionId: true, styleId: true } }),
  ]
  if (!made?.styleRevisionId || !line) return null
  const next = line.styleRevisionId ?? (await db.styleRevision.findFirst({ where: { styleId: line.styleId, status: 'RELEASED' }, select: { id: true } }))?.id
  if (!next || next === made.styleRevisionId) return null
  const [seen, now] = [
    await db.styleRevision.findUniqueOrThrow({ where: { id: made.styleRevisionId }, select: REVISION_COLUMNS }),
    await db.styleRevision.findUniqueOrThrow({ where: { id: next }, select: REVISION_COLUMNS }),
  ]
  const [before, after] = await readSnapshots(db, [seen, now])
  const changed = thingsChanged(before!, after!, 'PIECE')
  return changed.length === 0 ? null : yesToAnotherVersionWords(seen.revision, now.revision, changed)
}

/** The question as the print lists it: a warning, passed with a reason. */
export async function yesProblems(db: Reader, orderId: string): Promise<ExtraProblem[]> {
  const missing = await yesMissing(db, orderId)
  return missing ? [{ code: REST_WITHOUT_YES, override: REST_WITHOUT_YES, workOrderNumber: null, words: missing.words.en, said: missing.words }] : []
}

/** Went on without the yes: the piece's own history keeps it, beside the reason (the kit's note on every row of the command). */
export async function keepWithoutYes(tools: CommandTools, orderIds: readonly string[]): Promise<void> {
  for (const orderId of orderIds) {
    const piece = await livePiece(tools.tx, orderId)
    if (piece) tools.audit({ recordType: 'FirstPiece', recordId: piece.id, companyId: piece.companyId, siteId: piece.siteId, after: { restWithoutYes: true, state: piece.state } })
  }
}
