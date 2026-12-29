import { inWords, type Issue } from '../../core/errors'
import { MAX_CELL_PIECES, MAX_CELLS } from './cells'
import type { WorkOrderKind, WorkOrderStatus } from './machine'

/**
 * Split a work order (B-W2b-51; MES-010 "Split a work order"; design production.workorders pop wo-split "sizes or
 * quantity to move into a child work order with its own due date; genealogy kept"), pure. apps/factory-api's
 * modules/production/work-orders split.ts makes it in ONE command.
 *
 *   what      a DRAFT size-grid work order gives some of its cells, whole or in part, to a NEW draft work order of the
 *             same style, site, revision and kind, which names it (WorkOrder.splitFromId: set when it is made, never
 *             changed — the genealogy). The order lines' pieces are the same afterwards, only on two work orders: nothing
 *             is made twice or lost.
 *   when      a DRAFT. owr-ov-b4 (BLOCKS B35; the override kit): a RELEASED or IN_PROGRESS one too, with a reason
 *             (SPLIT_RELEASED): its cells were frozen at its release (MES-005), so the split LOWERS them — never below what
 *             is already cut, bundled or on a cut order (the database's cell floor, production's "Lower to the order") —
 *             and the new work order is a DRAFT. A held, completed, closed or cancelled one keeps its cells. A repair (one
 *             garment of a repair order) and a made-to-measure unit (one piece) have nothing to split.
 *   cells     each asked cell of the work order once, from 1 piece to all its pieces; at least one piece moves and at
 *             least one stays.
 *   child     its own due date (default the parent's), priority, rush flag (default the parent's) and note; on no line
 *             yet (the planner allocates it). Its materials are planned from its cells like any draft's, and the parent's
 *             drafted materials go (the release plans them again from the cells it keeps). Stock reserved for the parent,
 *             its kit and its operations on the planning board stay with the parent.
 *   customer  the parent's (B-PR-02, splitParty below): a work order is of one customer; a draft that mixes customers (made
 *             before the rule) gives its cells away one customer at a time.
 */

/** The statuses a work order is split in (owr-ov-b4, B35: an open one with a reason, SPLIT_OPEN). */
export const SPLITTABLE: readonly WorkOrderStatus[] = Object.freeze(['DRAFT', 'RELEASED', 'IN_PROGRESS'])

/** owr-ov-b4 (BLOCKS B35): the statuses whose split lowers the parent and asks a reason (the override kit's SPLIT_RELEASED). */
export const SPLIT_OPEN: readonly WorkOrderStatus[] = Object.freeze(['RELEASED', 'IN_PROGRESS'])

/** owr-ov-b4 (BLOCKS B35): the kit's code of a split of a released or started work order. */
export const SPLIT_RELEASED = 'SPLIT_RELEASED'

/** owr-ov-b4 (BLOCKS B35): the warning of a split of a released or started work order (null: a DRAFT, nothing to ask). */
export function splitOpenWords(parent: Pick<SplitParent, 'number' | 'status'>): string | null {
  if (!SPLIT_OPEN.includes(parent.status)) return null
  return `Work order ${parent.number} is ${parent.status}: its sizes were frozen at its release (MES-005). The split lowers it (never below what is already cut) and makes a new DRAFT with the pieces moved.`
}

export const splitOpenWordsIt = (parent: Pick<SplitParent, 'number'>): string => `L’ordine di lavoro ${parent.number} è già partito: le sue taglie si sono fissate al rilascio. Dividerlo lo abbassa (mai sotto ciò che è già tagliato) e crea una nuova BOZZA con i pezzi spostati.`

/** The work order to split, as the rules read it. */
export interface SplitParent {
  readonly number: string
  readonly status: WorkOrderStatus
  readonly kind: WorkOrderKind
}

/** Why this work order is not split at all, in words (the API's 409), or null. */
export function splitRefusal(parent: SplitParent): string | null {
  if (parent.kind === 'REPAIR') return `Work order ${parent.number} repairs one garment of its repair order: there is nothing to split.`
  if (parent.kind === 'MADE_TO_MEASURE') return `Work order ${parent.number} makes one made-to-measure unit: there is nothing to split.`
  // B-W2b-246 (MES-018): a sample work order belongs to its sample round (WorkOrder.sampleRoundId; the split would lose it).
  if (parent.kind === 'SAMPLE') return `Work order ${parent.number} makes the samples of its sample round: it is not split (make a second sample work order of the round instead).`
  if (!SPLITTABLE.includes(parent.status)) {
    return `Work order ${parent.number} is ${parent.status}; its sizes were frozen at its release (MES-005), so only a DRAFT, RELEASED or IN_PROGRESS one is split. Make a new work order for what is still open on the order lines instead.`
  }
  return null
}

/** One cell of the work order, as the rules read it. */
export interface SplitCell {
  readonly id: string
  /** `BLK 52`: the colourway's code and the size. */
  readonly label: string
  readonly quantity: number
}

/** One cell to move: how many of its pieces go to the new work order. */
export interface SplitAsk {
  readonly cellId: string
  readonly quantity: number
}

/** The problems of an ask, one per path (`body/cells/<i>`): an unknown or repeated cell, a quantity out of range, nothing moved or nothing left. */
export function splitProblems(cells: readonly SplitCell[], asked: readonly SplitAsk[], path = 'body/cells'): Issue[] {
  const problems: Issue[] = []
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  const seen = new Set<string>()
  if (asked.length === 0) problems.push({ path, ...inWords('Choose at least one size to move.', 'Scegli almeno una taglia da spostare.') })
  if (asked.length > MAX_CELLS) problems.push({ path, ...inWords(`Move up to ${MAX_CELLS} cells at once.`, `Sposta al massimo ${MAX_CELLS} taglie alla volta.`) })
  asked.forEach((ask, index) => {
    const at = `${path}/${index}`
    const cell = byId.get(ask.cellId)
    if (!cell) {
      problems.push({ path: `${at}/cellId`, ...inWords('Not a cell of this work order.', 'Questa taglia non è di questo ordine di lavoro: rileggi la pagina.') })
      return
    }
    if (seen.has(cell.id)) problems.push({ path: `${at}/cellId`, ...inWords(`${cell.label} is named twice.`, `${cell.label} c’è due volte: lasciala una volta sola.`) })
    seen.add(cell.id)
    if (!Number.isInteger(ask.quantity) || ask.quantity < 1 || ask.quantity > MAX_CELL_PIECES) problems.push({ path: `${at}/quantity`, ...inWords('Move at least one piece.', 'Sposta almeno un pezzo.') })
    else if (ask.quantity > cell.quantity) problems.push({ path: `${at}/quantity`, ...inWords(`${cell.label} has ${cell.quantity} piece(s): move at most ${cell.quantity}.`, `${cell.label} ha ${cell.quantity} pezzi: spostane al massimo ${cell.quantity}.`) })
  })
  if (problems.length > 0) return problems
  const moved = asked.reduce((sum, ask) => sum + ask.quantity, 0)
  const total = cells.reduce((sum, cell) => sum + cell.quantity, 0)
  if (moved >= total) problems.push({ path, ...inWords('Keep at least one piece on this work order: moving everything is not a split (change the due date, priority or rush flag instead).', 'Lascia almeno un pezzo in questo ordine di lavoro. Per spostare tutto cambia la data, la priorità o l’urgenza.') })
  return problems
}

/** What the split does to the cells: what each parent cell keeps (or that it goes), and what the new work order gets. */
export interface SplitPlan {
  /** Parent cells that keep part of their pieces: their new quantity. */
  readonly keep: readonly { readonly cellId: string; readonly quantity: number }[]
  /** Parent cells that move whole: they go from the parent. */
  readonly remove: readonly string[]
  /** The new work order's cells: from which parent cell, how many pieces. */
  readonly move: readonly { readonly fromCellId: string; readonly quantity: number }[]
  /** Pieces that move, and pieces that stay on the parent. */
  readonly moved: number
  readonly kept: number
}

/** The plan of an ask with no problems (splitProblems first). */
export function splitPlan(cells: readonly SplitCell[], asked: readonly SplitAsk[]): SplitPlan {
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  const keep: { cellId: string; quantity: number }[] = []
  const remove: string[] = []
  const move: { fromCellId: string; quantity: number }[] = []
  for (const ask of asked) {
    const cell = byId.get(ask.cellId)!
    move.push({ fromCellId: cell.id, quantity: ask.quantity })
    if (ask.quantity === cell.quantity) remove.push(cell.id)
    else keep.push({ cellId: cell.id, quantity: cell.quantity - ask.quantity })
  }
  const moved = move.reduce((sum, entry) => sum + entry.quantity, 0)
  const total = cells.reduce((sum, cell) => sum + cell.quantity, 0)
  return { keep, remove, move, moved, kept: total - moved }
}

// ── B-PR-02 (production plan: one customer per work order) ────────────────────────────────────────────────────────────
/** A cell's customer as the split reads it (WorkOrderSize.partyId: its order line's customer). */
export interface SplitPartyCell {
  readonly id: string
  readonly partyId: string | null
}

/** Cells of several customers asked to move together, in words that name none of them. */
export const ONE_CUSTOMER_SPLIT_WORDS: Readonly<{ en: string; it: string }> = Object.freeze({
  en: "These sizes are of more than one customer: move one customer's sizes at a time (one customer per work order).",
  it: 'Queste taglie sono di più clienti: sposta le taglie di un cliente alla volta (un solo cliente per ordine di lavoro).',
})

/**
 * The customer of the new work order (its WorkOrder.partyId, set when it is made): a split keeps its parent's. A draft that
 * mixes customers (made before the rule: it names none) gives its cells away ONE customer at a time, and the new work
 * order is that customer's: the database's guard lets cells LEAVE such a draft into single-customer children, never join
 * it. Cells of another customer than the parent's, or of several when the parent names none, move nowhere (problems at
 * `path`). An ask of an unknown cell is splitProblems' to name; it decides nothing here.
 */
export function splitParty(parent: { readonly partyId: string | null }, cells: readonly SplitPartyCell[], asked: readonly SplitAsk[], path = 'body/cells'): { readonly partyId: string | null; readonly problems: Issue[] } {
  const partyOf = new Map(cells.map((cell) => [cell.id, cell.partyId]))
  const moving = new Set(asked.filter((ask) => partyOf.has(ask.cellId)).map((ask) => partyOf.get(ask.cellId)!))
  if (parent.partyId !== null) moving.add(parent.partyId)
  if (moving.size > 1) return { partyId: null, problems: [{ path, ...inWords(ONE_CUSTOMER_SPLIT_WORDS.en, ONE_CUSTOMER_SPLIT_WORDS.it) }] }
  return { partyId: parent.partyId ?? [...moving][0] ?? null, problems: [] }
}
// ── end B-PR-02 ───────────────────────────────────────────────────────────────────────────────────────────────────────
