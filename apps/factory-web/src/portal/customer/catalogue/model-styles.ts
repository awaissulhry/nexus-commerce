import type { ApiClient } from '../../../lib/api/client'
import type { ModelStyle } from '../../../lib/order-lines/model'
import { fetchCatalogue, fetchCataloguePictures } from './api'
import { cardStyleIds, picturesOf } from './model'

/**
 * Session 2 — the customer's own catalogue as the lines grid's Product list (Your designs, The factory's range): its colours, sizes and kind
 * first; `pictures` then gives the same list with each product's small picture (without one the list shows the kind's sign).
 */
export async function readModelStyles(api: ApiClient): Promise<{ readonly currency: string; readonly styles: ModelStyle[]; readonly pictures: () => Promise<(now: readonly ModelStyle[]) => ModelStyle[]> }> {
  const read = await fetchCatalogue(api, {})
  return {
    currency: read.currency,
    styles: read.styles.map((style) => ({ id: style.id, code: style.code, name: style.name, ownLabel: style.ownLabel, colours: style.colours.map((colour) => ({ id: colour.id, name: colour.name })), sizes: style.sizes, productType: style.productType })),
    pictures: async () => {
      const ids = cardStyleIds(read.styles)
      const small = ids.length > 0 ? picturesOf(read.styles, await fetchCataloguePictures(api, ids), true) : {}
      const srcOf = new Map(read.styles.flatMap((style) => (style.picture && small[style.picture.fileId] ? [[style.id, small[style.picture.fileId]!] as const] : [])))
      return (now) => now.map((style) => (srcOf.has(style.id) ? { ...style, picture: srcOf.get(style.id)! } : style))
    },
  }
}
