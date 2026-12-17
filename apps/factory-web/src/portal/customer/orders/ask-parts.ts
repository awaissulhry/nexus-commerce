import { shipToWords } from '../../../lib/lines-grid/draft/model'
import type { ChangeRequest } from './api'

/** One thing a change asks of one line, with what the line said when it was asked. `null` words: nothing (no note), or "as the order" (DELIVER). */
export type AskPart =
  | { readonly kind: 'PIECES'; readonly seq: number; readonly size: string | null; readonly from: number; readonly to: number }
  | { readonly kind: 'COLOUR' | 'NOTE' | 'MATERIAL' | 'DELIVER'; readonly seq: number; readonly from: string | null; readonly to: string | null }

/**
 * Session 2 PR 4 (pr4-list 6) — what a change of the order's lines asks, part by part: the pieces per size, then each line's colour, note,
 * material and own address. A change that asks no pieces says its part, never "0 changes". Pieces that stay as they are say nothing.
 */
export function askPartsOf(request: Pick<ChangeRequest, 'cells' | 'lineFields'>): AskPart[] {
  const pieces = request.cells.flatMap((cell): AskPart[] => (cell.before === cell.asked ? [] : [{ kind: 'PIECES', seq: cell.seq, size: cell.size, from: cell.before, to: cell.asked }]))
  const coloured = new Map(request.cells.flatMap((cell) => (cell.askedColourway ? [[cell.lineId, cell] as const] : [])))
  const colours = [...coloured.values()].map((cell): AskPart => ({ kind: 'COLOUR', seq: cell.seq, from: cell.colourway?.name ?? null, to: cell.askedColourway!.name }))
  const fields = (request.lineFields ?? []).flatMap((line): AskPart[] => [
    ...(line.note ? [{ kind: 'NOTE' as const, seq: line.seq, from: line.note.now, to: line.note.asked || null }] : []),
    ...(line.materialText ? [{ kind: 'MATERIAL' as const, seq: line.seq, from: line.materialText.now, to: line.materialText.asked }] : []),
    ...(line.shipTo ? [{ kind: 'DELIVER' as const, seq: line.seq, from: line.shipTo.now ? shipToWords(line.shipTo.now) : null, to: line.shipTo.asked ? shipToWords(line.shipTo.asked) : null }] : []),
  ])
  return [...pieces, ...colours, ...fields]
}
