import { FIRST_YES_WAITS, firstYesWaitsWords, linesToStart, noPieceWithYesWords, REST_WITHOUT_YES, restWithoutYesWords, sameThing, whichPieceWords, yesToAnotherVersionWords, type FirstPieceState } from '@nexus/factory-domain/production/one-first/rules'
import type { ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { thingsChanged } from '@nexus/factory-domain/product/versions/changed'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { readSnapshots, REVISION_COLUMNS } from '../../product/versions/read'
import { draftGroupsOf, workOrdersOf, type PrintLine, type PrintOrder } from '../print-start/store'
import { answeredPieces, linesWithoutWork, restStarted, type PieceRow, type Reader } from './store'

/**
 * Before the series of an order starts, by whatever door (../print-start "Print and start the work" and "Make the rest", ../work-orders the
 * release by hand): is there a first piece, and did the customer say yes to it, as it is made now? A yes is for the version of the piece they
 * saw. When the product was changed since then it counts only while the thing itself is the same (product/versions/changed): else the question
 * says which version they saw and what is different. A first piece speaks for its own product in its own colour, and once the rest of it was
 * started nothing is asked any more.
 */
export async function piecesWithoutYes(db: Reader, orderId: string): Promise<{ readonly piece: PieceRow; readonly words: Words }[]> {
  const pieces = await answeredPieces(db, [orderId])
  const started = await restStarted(db, pieces)
  const out: { piece: PieceRow; words: Words }[] = []
  for (const piece of pieces.filter((one) => !started.has(one.id))) {
    // The other one that was made in its place was taken back: what the customer said stands.
    const words = piece.state === 'REPLACED' ? noPieceWithYesWords(piece.note) : piece.state === 'SAID_YES' ? await seenAnotherVersion(db, piece) : restWithoutYesWords(piece.state as FirstPieceState)
    if (words) out.push({ piece, words })
  }
  return out
}

/** Of an order: the lines this press starts, the ones that wait for their own yes (with their pieces), and the pieces to ask about. */
export interface AtStart {
  readonly lines: readonly PrintLine[]
  readonly left: readonly { readonly line: PrintLine; readonly pieces: number; readonly words: Words }[]
  readonly ask: readonly { readonly piece: PieceRow; readonly words: Words }[]
  /** Nothing of the order is left to start. */
  readonly over: boolean
  /** Something was never started, and has no size yet. */
  readonly noSize: boolean
}
export async function linesAtStart(db: Reader, order: Pick<PrintOrder, 'id' | 'companyId'>, lines: readonly PrintLine[], printed: boolean, anyway = false): Promise<AtStart> {
  const pieces = await answeredPieces(db, [order.id])
  // Pieces that stayed without work when the others were started: they had no size then, or their line came later.
  const missed = printed ? await linesWithoutWork(db, lines.map((line) => line.id)) : new Set<string>()
  if (pieces.length === 0 && missed.size === 0) return { lines: printed ? [] : lines, left: [], ask: [], over: printed, noSize: false }
  const started = await restStarted(db, pieces)
  const without = await piecesWithoutYes(db, order.id)
  const drafts = (await workOrdersOf(db, lines.map((line) => line.id))).filter((workOrder) => workOrder.status === 'DRAFT')
  const groups = await draftGroupsOf(db, order, lines)
  const open = new Map<string, number>()
  const add = (lineId: string | null, count: number) => (lineId ? open.set(lineId, (open.get(lineId) ?? 0) + count) : undefined)
  for (const cell of drafts.flatMap((draft) => draft.cells)) add(cell.salesOrderLineId, cell.quantity)
  for (const line of groups.flatMap((group) => group.lines)) for (const size of line.sizes) add(line.salesOrderLineId, size.quantity)
  const lineOf = new Map(lines.map((line) => [line.id, line]))
  const plan = linesToStart({
    lines: lines.map((line) => ({ id: line.id, thing: sameThing(line), open: (open.get(line.id) ?? 0) > 0 })),
    waits: new Set(without.map(({ piece }) => sameThing(piece.line))),
    asked: new Set(pieces.filter((piece) => !started.has(piece.id)).map((piece) => sameThing(piece.line))),
    missed,
    together: drafts.map((draft) => [...new Set(draft.cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))]),
    printed,
    anyway,
  })
  const wordsOf = (line: PrintLine): Words => without.find(({ piece }) => sameThing(piece.line) === sameThing(line))?.words ?? without[0]!.words
  const asked = new Set(plan.ask.map((id) => sameThing(lineOf.get(id)!)))
  return {
    lines: lines.filter((line) => plan.starts.includes(line.id)),
    left: lines.filter((line) => plan.left.includes(line.id)).map((line) => ({ line, pieces: open.get(line.id) ?? 0, words: wordsOf(line) })),
    ask: without.filter(({ piece }) => asked.has(sameThing(piece.line))),
    over: printed && !plan.starts.some((id) => (open.get(id) ?? 0) > 0),
    noSize: [...missed].some((id) => (open.get(id) ?? 0) === 0),
  }
}
/** What the print lists of it: the question of what starts without a yes, and one line for what does not start with it. */
export const startProblems = (at: Pick<AtStart, 'ask' | 'left'>): ExtraProblem[] => [
  ...yesProblemsOf(at.ask),
  ...at.left.map(({ line, pieces }): ExtraProblem => ({ code: FIRST_YES_WAITS, workOrderNumber: null, words: firstYesWaitsWords(line.seq, pieces).en, said: firstYesWaitsWords(line.seq, pieces), params: { line: line.seq, count: pieces } })),
]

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

/** The question as the print lists it: a warning, passed with a reason. Of several pieces each different sentence once. */
export function yesProblemsOf(asked: readonly { readonly words: Words }[]): ExtraProblem[] {
  if (asked.length === 0) return []
  const said = (['en', 'it'] as const).map((locale) => [...new Set(asked.map(({ words }) => words[locale]))].join(' '))
  return [{ code: REST_WITHOUT_YES, override: REST_WITHOUT_YES, workOrderNumber: null, words: said[0]!, said: { en: said[0]!, it: said[1]! } }]
}

/** The same for a work order released by hand: only the pieces that speak for the lines it makes. */
export async function piecesAskedFor(db: Reader, orderId: string, lineIds: readonly string[]): Promise<{ readonly piece: PieceRow; readonly words: Words }[]> {
  const without = await piecesWithoutYes(db, orderId)
  if (without.length === 0) return []
  const things = new Set((await db.salesOrderLine.findMany({ where: { id: { in: [...lineIds] }, orderId }, select: { styleId: true, colourwayId: true } })).map(sameThing))
  return without.filter(({ piece }) => things.has(sameThing(piece.line)))
}

/**
 * The first pieces of these orders, held until the command ends: the rest never starts on a yes that is taken back in the same second. Who
 * answers waits, and then reads that the rest is started.
 */
export async function holdFirstPieces(tx: CommandTx, orderIds: readonly string[]): Promise<void> {
  if (orderIds.length > 0) await tx.$queryRaw`SELECT id FROM "FirstPiece" WHERE "salesOrderId" = ANY(${[...orderIds]}::uuid[]) ORDER BY id FOR SHARE`
}

/** Went on without the yes: the piece's own history keeps it, beside the reason (the kit's note on every row of the command). */
export function keepWithoutYes(tools: CommandTools, pieces: readonly PieceRow[]): void {
  for (const piece of pieces) tools.audit({ recordType: 'FirstPiece', recordId: piece.id, companyId: piece.companyId, siteId: piece.siteId, after: { restWithoutYes: true, state: piece.state } })
}
