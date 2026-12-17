import type { LineRow, NewDesignKind } from '../../order-lines/model'
import type { OrderLinesActions } from '../../order-lines/view/OrderLinesTable'
import type { Sizing } from '../schema'

/**
 * The office's action shape for the lines of a SENT order (its Lines tab: `areas/sales/orders/draft/view/SentLines`), mapped onto the ONE
 * lines table (`lib/order-lines`). A draft's lines are on THE lines grid (`lib/lines-grid/draft`). Do not add to it: new hosts use
 * `OrderLinesActions`.
 */

/** A row's cell typed or picked: `rowId` null = the row "Add a line" drew (not saved yet). */
export interface ProductsTableActions {
  onProduct?: (rowId: string | null, value: { words: string } | { styleId: string }) => void
  onSizing?: (rowId: string | null, sizing: Sizing | null) => void
  onColour?: (rowId: string | null, value: { words: string } | { colourwayId: string }) => void
  onPieces?: (rowId: string) => void
  onOptions?: (rowId: string) => void
  onFiles?: (rowId: string) => void
  onRemove?: (rowId: string) => void
  onAdd?: () => void
}

/** The office's products-table actions on the ONE table (a SENT order): a model is a style or the customer's words. */
export function linesFromTable(table: ProductsTableActions | undefined, rows: readonly LineRow[], kinds: readonly NewDesignKind[]): OrderLinesActions | undefined {
  if (!table) return undefined
  return {
    onModel: (rowId, choice) =>
      choice.kind === 'STYLE' ? table.onProduct?.(rowId, { styleId: choice.styleId }) : table.onProduct?.(rowId, { words: choice.kind === 'NEW' ? (kinds.find((kind) => kind.code === choice.garmentType)?.words ?? choice.garmentType) : '' }),
    onMaterial: (rowId, value) => {
      const row = rows.find((entry) => entry.id === rowId)
      if (row?.material.how === 'COLOURWAY' && value !== '') table.onColour?.(rowId, { colourwayId: value })
      else table.onOptions?.(rowId)
    },
    onAddMaterial: (rowId) => table.onOptions?.(rowId),
    onSizes: (rowId) => table.onPieces?.(rowId),
    onTakeOut: (rowId) => table.onRemove?.(rowId),
    onAdd: () => table.onAdd?.(),
  }
}
