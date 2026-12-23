import type { ApiClient } from '../../lib/api/client'
import type { Locale } from '../../lib/i18n/locales'
import { fetchCatalogue, type StyleCard } from '../customer/catalogue/api'
import { styleName } from '../customer/catalogue/model'
import { productHref } from '../customer/catalogue/product/product-model'
import type { SearchGroupRow } from './view/SearchView'

/** The products the search shows; the Products page has them all. */
const PRODUCTS_MOST = 5

/** The products found, as a group of the search window (null: none). Pure. */
export function productGroupOf(styles: readonly StyleCard[], words: { readonly label: string; readonly prefix: string; readonly locale: Locale }): SearchGroupRow | null {
  if (styles.length === 0) return null
  return {
    group: 'products',
    label: words.label,
    count: styles.length,
    results: styles.slice(0, PRODUCTS_MOST).map((style) => ({ key: `Style:${style.id}`, href: productHref(words.prefix, style.id), theirs: styleName(style, words.locale), ours: style.code, subtitle: null, when: null })),
  }
}

/**
 * The customer's products whose name or code has the words: its own catalogue's answer (the brand wall is the server's). The search of
 * its records goes on without them when they cannot be read.
 */
export async function findProducts(api: ApiClient, q: string, words: { readonly label: string; readonly prefix: string; readonly locale: Locale }): Promise<SearchGroupRow | null> {
  try {
    return productGroupOf((await fetchCatalogue(api, { q })).styles, words)
  } catch {
    return null
  }
}
