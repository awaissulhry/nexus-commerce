import type { ModelStyle } from '../../order-lines/model'
import type { RowCells } from '../model'

/**
 * Session 2 PR 2 (the lead's point 5) — the product in a row NOW, pure: its line's, or the one just picked or pasted in the row and not
 * saved yet. The Colour list and the offered sizes are that product's, so a row pasted into an empty one ("Race suit No. 27 | Black | 52 |
 * 2") picks its colour. Only a product of the page's list is read: this customer's own, or everybody's (the brand wall).
 */
export interface RowColour {
  readonly id: string
  readonly name: string
}

/** What a row says of its product: the draft's own lines, and a confirmed order's. */
export interface RowProductLine {
  readonly product: { readonly id: string | null; readonly name: string } | null
  readonly colours: readonly RowColour[]
  readonly offered: readonly string[]
}

/** The product's id; null: none, or in words (Other). */
export const productInRow = (line: Pick<RowProductLine, 'product'> | null, cells?: RowCells): string | null => (cells?.product ? (cells.product.kind === 'pick' ? cells.product.value : null) : (line?.product?.id ?? null))

export interface RowProducts {
  readonly colours: (line: RowProductLine | null, cells?: RowCells) => readonly RowColour[]
  /** A read of the product's colours where they are not known yet (the office); null: they are, or there are none to read. */
  readonly ready: (line: RowProductLine | null, cells: RowCells) => Promise<unknown> | null
  /** The product's name and offered sizes; null: no product of the list. */
  readonly offered: (line: RowProductLine | null, cells?: RowCells) => { readonly name: string; readonly sizes: readonly string[] } | null
  /** The leathers the product is offered in; null: not known. */
  readonly leathers: (line: RowProductLine | null, cells?: RowCells) => readonly string[] | null
}

export function createRowProducts(door: { readonly styles: () => readonly ModelStyle[]; readonly read: () => ((styleId: string) => Promise<readonly RowColour[]>) | undefined }): RowProducts {
  const known = new Map<string, readonly RowColour[]>()
  const reading = new Map<string, Promise<unknown>>()
  const styleIn = (line: RowProductLine | null, cells?: RowCells) => {
    const product = productInRow(line, cells)
    return product === null ? undefined : door.styles().find((style) => style.id === product)
  }
  return {
    colours: (line, cells) => {
      if (!cells?.product && line?.colours.length) return line.colours
      const style = styleIn(line, cells)
      return style ? (style.colours ?? known.get(style.id) ?? []) : []
    },
    ready: (line, cells) => {
      const style = styleIn(line, cells)
      const read = door.read()
      if (!style || !read || style.colours || known.has(style.id)) return null
      const now = reading.get(style.id)
      if (now) return now
      const asked = read(style.id)
        .then((colours) => known.set(style.id, colours))
        .catch(() => undefined) // the colour stays in words, as typed
        .finally(() => reading.delete(style.id))
      reading.set(style.id, asked)
      return asked
    },
    leathers: (line, cells) => styleIn(line, cells)?.leathers ?? null,
    offered: (line, cells) => {
      if (!cells?.product && line?.product) return { name: line.product.name, sizes: line.offered }
      const style = styleIn(line, cells)
      return style ? { name: style.name, sizes: style.sizes ?? [] } : null
    },
  }
}
