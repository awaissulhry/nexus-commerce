'use client'

import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { isOrderLine, type OrderGridLine } from '../../../../lib/lines-grid/order/model'
import type { RowMaterials } from '../../../../lib/lines-grid/order/OrderLinesGrid'
import { fetchProductSizes } from '../../catalogue/product/api'

/** The products of the new lines (typed here, or asked and still changed): the ones whose materials the Material list offers first. */
export const newLineProducts = (rows: readonly OrderGridLine[]): string[] => [...new Set(rows.flatMap((row) => (!isOrderLine(row) && row.product?.id ? [row.product.id] : [])))]

/**
 * The materials a new line's product is made in, by name as its product sheet says them (the customer's own catalogue read, each product
 * once). The ask carries the name; the factory's Confirm finds the leather by it, and with it the agreed price. Not read: own words.
 */
export function useProductMaterials(api: ApiClient, rows: readonly OrderGridLine[]): (row: OrderGridLine) => RowMaterials | null {
  const [known, setKnown] = useState<Readonly<Record<string, readonly string[]>>>({})
  const asked = useRef(new Set<string>())
  const products = newLineProducts(rows).join(',')
  useEffect(() => {
    for (const styleId of products.split(',')) {
      if (styleId === '' || asked.current.has(styleId)) continue
      asked.current.add(styleId)
      fetchProductSizes(api, styleId)
        .then((read) => setKnown((before) => ({ ...before, [styleId]: read.materials ?? [] })))
        .catch(() => undefined)
    }
  }, [api, products])
  return (row) => {
    const names = row.product?.id ? known[row.product.id] : undefined
    // `only` stays empty: the ask says only what the customer picks, so a material nobody picked is not shown as picked.
    return names ? { options: names.map((name) => ({ id: name, name })), only: null } : null
  }
}
