import type { Translate } from '../../../../lib/i18n/messages'
import { draftFilesOf, productRowsOf, stillOpenEntries } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import type { LineFacts } from './model'

/** The pieces and sizes of a Draft or Sent order for "Before the work starts": how many, in which sizes, and the lines that still miss something by name. */
export function requestPiecesOf(request: DraftRecord['request'], t: Translate): LineFacts['pieces'] {
  const rows = productRowsOf(request)
  const sizes = new Map<string, number>()
  for (const row of rows) if (row.pieces.mode === 'SIZES') for (const { size, quantity } of row.pieces.sizes) sizes.set(size, (sizes.get(size) ?? 0) + quantity)
  const open = stillOpenEntries(request.stillOpen, rows, t).filter((entry) => entry.rowId !== null)
  return {
    count: request.summary.pieces,
    lines: rows.length,
    open: open.map((entry) => (entry.what ? `${entry.label}: ${entry.what}` : entry.label)),
    sizes: [...sizes].map(([size, count]) => ({ size, count })),
    sheet: draftFilesOf(request).sheets[0]?.originalName ?? null,
  }
}
