import type { ApiClient } from '../../../lib/api/client'
import type { Locale } from '../../../lib/i18n/locales'
import type { ModelStyle } from '../../../lib/order-lines/model'
import { fetchCatalogue, fetchCataloguePictures } from './api'
import { cardStyleIds, picturesOf, styleName } from './model'

/**
 * Session 2 — the customer's own catalogue as the lines grid's Product list (Your designs, The factory's range): its colours, sizes and kind
 * first; `pictures` then gives the same list with each product's small picture (without one the list shows the kind's sign).
 * FR-7 (fix round 2026-12-21, R1 l.107): each product by its name in the reader's language, as the Products page says it (`styleName`:
 * its translation when it has one, else its name); a picked row keeps that name (lib/lines-grid/draft/model.ts takes the list's name).
 */
export async function readModelStyles(api: ApiClient, locale: Locale): Promise<{ readonly currency: string; readonly styles: ModelStyle[]; readonly pictures: () => Promise<(now: readonly ModelStyle[]) => ModelStyle[]> }> {
  const read = await fetchCatalogue(api, {})
  return {
    currency: read.currency,
    styles: read.styles.map((style) => ({ id: style.id, code: style.code, name: styleName(style, locale), ownLabel: style.ownLabel, ...(style.leathers ? { leathers: style.leathers } : {}), colours: style.colours.map((colour) => ({ id: colour.id, name: colour.name })), sizes: style.sizes, productType: style.productType })),
    pictures: async () => {
      const ids = cardStyleIds(read.styles)
      const small = ids.length > 0 ? picturesOf(read.styles, await fetchCataloguePictures(api, ids), true) : {}
      const srcOf = new Map(read.styles.flatMap((style) => (style.picture && small[style.picture.fileId] ? [[style.id, small[style.picture.fileId]!] as const] : [])))
      return (now) => now.map((style) => (srcOf.has(style.id) ? { ...style, picture: srcOf.get(style.id)! } : style))
    },
  }
}
