import { noPieceWithYesWords, REST_WITHOUT_YES, restWithoutYesWords, whichPieceWords, yesToAnotherVersionWords, type FirstPieceState } from '@nexus/factory-domain/production/one-first/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { thingsChanged } from '@nexus/factory-domain/product/versions/changed'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { readSnapshots, REVISION_COLUMNS } from '../../product/versions/read'
import { answeredPiece, livePiece, type PieceRow, type Reader } from './store'

/**
 * Before the series of an order starts, by whatever door (../print-start "Print and start the work" and "Make the rest", ../work-orders the
 * release by hand): is there a first piece, and did the customer say yes to it, as it is made now? A yes is for the version of the piece they
 * saw. When the product was changed since then it counts only while the thing itself is the same (product/versions/changed): else the question
 * says which version they saw and what is different. Once the rest was started nothing is asked any more.
 */
export async function yesMissing(db: Reader, orderId: string): Promise<{ readonly piece: PieceRow; readonly words: Words } | null> {
  const live = await livePiece(db, orderId)
  const piece = live ?? (await answeredPiece(db, orderId))
  if (!piece || (await db.orderPrint.count({ where: { salesOrderId: orderId, kind: 'FIRST' } })) > 0) return null
  // The other one that was made in its place was taken back: what the customer said stands.
  if (!live) return { piece, words: noPieceWithYesWords(piece.note) }
  if (piece.state !== 'SAID_YES') return { piece, words: restWithoutYesWords(piece.state as FirstPieceState) }
  const words = await seenAnotherVersion(db, piece)
  return words ? { piece, words } : null
}

interface Difference {
  readonly seen: { readonly id: string; readonly revision: number }
  readonly now: { readonly id: string; readonly revision: number; readonly styleId: string }
  readonly changed: readonly Words[]
}
type VersionedPiece = Pick<PieceRow, 'workOrderId' | 'salesOrderLineId' | 'styleRevisionId'>

/** What is different between the piece (the version it was changed to, else the one of its work order) and what its order takes now; null: it is the same thing. */
async function differenceOf(db: Reader, piece: VersionedPiece): Promise<Difference | null> {
  const made = piece.styleRevisionId ?? (await db.workOrder.findUnique({ where: { id: piece.workOrderId }, select: { styleRevisionId: true } }))?.styleRevisionId
  const line = await db.salesOrderLine.findUnique({ where: { id: piece.salesOrderLineId }, select: { styleRevisionId: true, styleId: true } })
  if (!made || !line) return null
  const next = line.styleRevisionId ?? (await db.styleRevision.findFirst({ where: { styleId: line.styleId, status: 'RELEASED' }, select: { id: true } }))?.id
  if (!next || next === made) return null
  const [seen, now] = [
    await db.styleRevision.findUniqueOrThrow({ where: { id: made }, select: REVISION_COLUMNS }),
    await db.styleRevision.findUniqueOrThrow({ where: { id: next }, select: REVISION_COLUMNS }),
  ]
  const [before, after] = await readSnapshots(db, [seen, now])
  const changed = thingsChanged(before!, after!, 'PIECE')
  return changed.length === 0 ? null : { seen: { id: seen.id, revision: seen.revision }, now: { id: now.id, revision: now.revision, styleId: line.styleId! }, changed }
}

/** The piece they said yes to is of another version than the order takes now, and different; null: it is the same thing. */
export async function seenAnotherVersion(db: Reader, piece: VersionedPiece): Promise<Words | null> {
  const found = await differenceOf(db, piece)
  return found ? yesToAnotherVersionWords(found.seen.revision, found.now.revision, found.changed) : null
}

/** What to ask when they say yes: is the piece changed to the version the order takes now? null: nothing to ask. */
export async function whichPiece(db: Reader, piece: VersionedPiece): Promise<{ readonly styleId: string; readonly revisionId: string; readonly revision: number; readonly words: Words } | null> {
  const found = await differenceOf(db, piece)
  return found ? { styleId: found.now.styleId, revisionId: found.now.id, revision: found.now.revision, words: whichPieceWords(found.now.revision, found.changed) } : null
}

/** The question as the print lists it: a warning, passed with a reason. */
export async function yesProblems(db: Reader, orderId: string): Promise<ExtraProblem[]> {
  const missing = await yesMissing(db, orderId)
  return missing ? [{ code: REST_WITHOUT_YES, override: REST_WITHOUT_YES, workOrderNumber: null, words: missing.words.en, said: missing.words }] : []
}

/**
 * The first pieces of these orders, held until the command ends: the rest never starts on a yes that is taken back in the same second. Who
 * answers waits, and then reads that the rest is started.
 */
export async function holdFirstPieces(tx: CommandTx, orderIds: readonly string[]): Promise<void> {
  if (orderIds.length > 0) await tx.$queryRaw`SELECT id FROM "FirstPiece" WHERE "salesOrderId" = ANY(${[...orderIds]}::uuid[]) ORDER BY id FOR SHARE`
}

/** Went on without the yes: the piece's own history keeps it, beside the reason (the kit's note on every row of the command). */
export async function keepWithoutYes(tools: CommandTools, orderIds: readonly string[]): Promise<void> {
  for (const orderId of orderIds) {
    const piece = (await livePiece(tools.tx, orderId)) ?? (await answeredPiece(tools.tx, orderId))
    if (piece) tools.audit({ recordType: 'FirstPiece', recordId: piece.id, companyId: piece.companyId, siteId: piece.siteId, after: { restWithoutYes: true, state: piece.state } })
  }
}
