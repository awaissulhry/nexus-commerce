import type { LineShipTo } from '../../order-draft/schema'
import type { ProductFace } from '../../product-cell/model'
import { AS_ORDER, MTM_VALUE, shipToWords, shownShipTo, TYPED_ADDRESS } from '../draft/model'
import type { CellChange, CellInput, RowCells, RowTone } from '../model'
import { typedText } from '../view/cells'
import { isOrderLine, type OrderGridLine } from './model'
import { isNewKey, isTypedOut, type TypedLine } from './typed'
import { sized } from '../../size'

/**
 * Session 2 PR 4 (design 3 and 4) — what a cell of a confirmed order's Lines tab says, pure: the line's own value, what the customer asks
 * of it, what is typed on it here. One reading for the grid, the phone's cards and the "before → after" of the Review window.
 */
type Words = (key: string, params?: Record<string, string | number>) => string
export type OrderCell = 'product' | 'material' | 'colour' | 'size' | 'pieces' | 'note' | 'deliver'

const deliverWords = (address: LineShipTo | null, t: Words): string => (address ? shipToWords(address) : t('deliver.asOrder'))

/** The line's own value in words; '': nothing. A delivery address the reader is not told, or that is hidden from it (N22: the column
 *  says "Hidden by …" itself), says nothing (never "as the order"). */
export function ownWordsOf(row: OrderGridLine, cell: OrderCell, t: Words): string {
  switch (cell) {
    case 'product':
      return row.product?.name ?? row.words ?? ''
    case 'material':
      return row.material ?? ''
    case 'colour':
      return row.colour?.name ?? row.colourText ?? ''
    case 'size':
      return row.size === MTM_VALUE ? t('draft.toMeasure') : (sized(row.size) ?? (row.madeToMeasure ? t('draft.toMeasure') : ''))
    case 'pieces':
      return row.pieces === null ? '' : String(row.pieces)
    case 'note':
      return row.note ?? ''
    case 'deliver': {
      const shipTo = shownShipTo(row.shipTo)
      return shipTo === undefined ? '' : deliverWords(shipTo, t)
    }
  }
}

/** What the customer asks of the cell and waits; null: nothing. */
function askedWordsOf(row: OrderGridLine, cell: OrderCell, t: Words): string | null {
  const { asked } = row
  if (cell === 'deliver') return asked.deliver === undefined ? null : deliverWords(asked.deliver, t)
  if (cell === 'product') return null
  const value = asked[cell]
  return value === undefined ? null : cell === 'size' ? sized(String(value)) : String(value)
}

/** A typed cell in words, as the cell will read. */
export const typedWordsOf = (input: CellInput, t: Words): string => (input.kind === 'pick' && input.value === AS_ORDER ? t('deliver.asOrder') : typedText(input))

/**
 * A cell that does not say the line's own value: what is typed here (the customer's: an ask still to go; the office's: not saved yet), else
 * what waits. A row typed under the lines has only its own values. "As the order" is no value that is struck.
 */
export function changeOf(row: TypedLine, cell: OrderCell, door: 'office' | 'portal', t: Words): CellChange | null {
  if (isNewKey(row.id)) return null
  const typed = row.typed[cell]
  const asked = askedWordsOf(row, cell, t)
  if (typed === undefined && asked === null) return null
  const own = ownWordsOf(row, cell, t)
  return {
    tone: typed === undefined || door === 'portal' ? 'asked' : 'mine',
    before: cell === 'deliver' && !row.shipTo ? '' : own,
    after: typed === undefined ? asked! : typedWordsOf(typed, t),
  }
}

/** The Deliver-to cell's own value for its editor; a hidden address (N22) is none: it is never copied or sent back. */
function deliverNowOf(row: TypedLine): CellInput | null {
  const shipTo = shownShipTo(row.shipTo)
  if (row.shipToAddressId) return { kind: 'pick', value: row.shipToAddressId, label: shipTo ? shipToWords(shipTo) : '' }
  return shipTo ? { kind: 'pick', value: TYPED_ADDRESS, label: shipToWords(shipTo), data: shipTo } : null
}

/** What the cell holds now, for its editor, a copy and a paste: typed, else — for the customer, whose ask it is — what it asks, else the line's own. */
export const nowWordsOf = (row: TypedLine, cell: OrderCell, door: 'office' | 'portal', t: Words): string => {
  const typed = row.typed[cell]
  if (typed !== undefined && !isNewKey(row.id)) return typedWordsOf(typed, t)
  if (cell === 'size' && row.madeToMeasure) return t('draft.mtm')
  return (door === 'portal' ? askedWordsOf(row, cell, t) : null) ?? ownWordsOf(row, cell, t)
}

/** The row's colour: a new line asked and waiting · a row typed here · one refused, or just taken out here. A line of the order has none: its cells do. */
export function toneOf(row: OrderGridLine & { readonly typed?: RowCells }): RowTone | null {
  if (isNewKey(row.id)) return 'mine'
  if (isTypedOut(row)) return 'struck'
  return isOrderLine(row) ? null : row.state === 'REFUSED' ? 'struck' : 'asked'
}

export function productFaceOfRow(row: OrderGridLine | null): ProductFace {
  if (!row) return { kind: 'none' }
  if (row.product) return { kind: 'product', name: row.product.name, type: row.kind, kindName: row.kindName, own: row.product.own, picture: row.picture }
  return row.words ? { kind: 'other', words: row.words, type: row.kind, picture: row.picture } : { kind: 'none' }
}

/** A row copied as a new one ("the next size", ⌘D): what it says now, in the cells of the grid; a person's line gives no person away. */
export function copiedCellsOf(row: TypedLine, t: Words): RowCells {
  const words = (value: string | null): CellInput | null => (value ? { kind: 'words', text: value } : null)
  const now: Record<string, CellInput | null> = {
    product: row.product?.id ? { kind: 'pick', value: row.product.id, label: row.product.name } : words(row.product?.name ?? row.words),
    material: words(row.material),
    colour: row.colour?.id ? { kind: 'pick', value: row.colour.id, label: row.colour.name } : words(row.colour?.name ?? row.colourText),
    size: row.madeToMeasure || row.size === MTM_VALUE ? { kind: 'pick', value: MTM_VALUE, label: t('draft.mtm') } : words(row.size),
    pieces: row.pieces === null ? null : { kind: 'number', value: row.madeToMeasure ? 1 : row.pieces },
    note: words(row.note),
    deliver: deliverNowOf(row),
    ...row.typed,
  }
  return Object.fromEntries(Object.entries(now).filter((entry): entry is [string, CellInput] => entry[1] !== null && entry[1].kind !== 'clear' && !entry[0].startsWith('own:') && !entry[0].startsWith('price:')))
}
