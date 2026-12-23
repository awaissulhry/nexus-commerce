import type { Translate } from '../../../../lib/i18n/messages'
import { draftFilesOf, productRowsOf, stillOpenEntries } from '../../../../lib/order-draft/model'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import type { LineFacts } from './model'

/** The pieces and sizes of a Draft or Sent order for "Before the work starts": how many, in which sizes, and the lines that still miss something by name. */
export function requestPiecesOf(request: DraftRecord['request'], t: Translate, mayAddColour = false): LineFacts['pieces'] {
  const rows = productRowsOf(request)
  const sizes = new Map<string, number>()
  for (const row of rows) if (row.pieces.mode === 'SIZES') for (const { size, quantity } of row.pieces.sizes) sizes.set(size, (sizes.get(size) ?? 0) + quantity)
  const open = stillOpenEntries(request.stillOpen, rows, t).filter((entry) => entry.rowId !== null)
  return {
    count: request.summary.pieces,
    lines: rows.length,
    open: open.map((entry) => (entry.what ? `${entry.label}: ${entry.what}` : entry.label)),
    sizes: [...sizes].map(([size, count]) => ({ size, count })),
    asks: confirmAsksOf(request.stillOpen, mayAddColour),
    sheets: sheetsSaid(request),
  }
}

/** Every measurement sheet that came, by its file's name, with the person it is of. */
export function sheetsSaid(request: Pick<DraftRecord['request'], 'files' | 'customLines'>): string[] {
  const people = (request.customLines ?? []).flatMap((line) => line.people)
  return draftFilesOf(request).sheets.flatMap((file) => {
    if (!file.originalName) return []
    const of = people.flatMap((person) => (person.sheet?.id === file.id && person.name.trim() !== '' ? [person.name.trim()] : []))
    return [of.length > 0 ? `${file.originalName} (${of.join(', ')})` : file.originalName]
  })
}

/**
 * What the Confirm window asks of the lines before it can be pressed, by the server's own list: a product none is picked for, pieces nobody
 * counted, and — for who may add no colour to a product — a colour nobody said. Everything else goes on after it.
 */
export function confirmAsksOf(stillOpen: DraftRecord['request']['stillOpen'], mayAddColour: boolean): NonNullable<LineFacts['pieces']['asks']> {
  const open = (stillOpen?.items ?? []).filter((item) => item.lineId !== null && item.confirmNeeds && !item.confirmReady)
  const without = new Set(open.flatMap((item) => (item.kind === 'PRODUCT' ? [item.lineId] : [])))
  const asked = open.filter((item) => item.kind === 'PRODUCT' || (item.kind === 'PIECES' && item.state !== 'DECIDED') || (item.kind === 'COLOUR' && item.state !== 'DECIDED' && !mayAddColour && !without.has(item.lineId)))
  const what = (['PRODUCT', 'COLOUR', 'PIECES'] as const).filter((kind) => asked.some((item) => item.kind === kind))
  return { lines: new Set(asked.map((item) => item.lineId)).size, what }
}
