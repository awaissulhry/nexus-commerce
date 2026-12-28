'use client'

/**
 * What a cell of the products grid may do. The page provides it once (React context: AG draws its React cells inside the
 * page's tree), so a cell never needs a new column definition to reach the page's current tags or rights.
 */
import { createContext, useContext } from 'react'
import type { ProductRow, Tag } from '../../_types'
import type { CatalogStatus } from '../quickChangeModel'

export interface ProductCellActions {
  tags: readonly Tag[]
  /** Why the person may not change the product here (no permission); null when they may. */
  editHeld: string | null
  /** Why the person may not set a count; null when they may. */
  stockHeld: string | null
  setStatus: (row: ProductRow, status: CatalogStatus) => void
  setTag: (row: ProductRow, tag: Tag, on: boolean) => void
  /** The tag window on this one product: new tags, colours, several at once. */
  openTags: (row: ProductRow) => void
  openPhotos: (row: ProductRow) => void
  /** The stock window: every location, cases, notes. */
  openStock: (row: ProductRow) => void
  /** A count set in the cell is on the server: the row shows it and offers Undo. */
  stockSaved: (row: ProductRow, change: { locationId: string; code: string; before: number; after: number }) => void
  /** Reads a family's variations before it is opened. */
  prepareFamily: (parentId: string) => void
}

const nothing = () => {}
export const ProductCellActionsContext = createContext<ProductCellActions>({
  tags: [], editHeld: 'Loading…', stockHeld: 'Loading…',
  setStatus: nothing, setTag: nothing, openTags: nothing, openPhotos: nothing, openStock: nothing, stockSaved: nothing, prepareFamily: nothing,
})
export const useProductCellActions = () => useContext(ProductCellActionsContext)
