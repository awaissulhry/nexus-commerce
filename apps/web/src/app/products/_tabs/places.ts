/** The addresses of the tabs, in one place; the old addresses lead here (`next.config.js`). Pure. */
export const PRODUCTS = '/products'
export const UNFINISHED = '/products?view=unfinished'
export const FAMILIES = '/catalog/organize'
export const FAMILIES_FOUND = '/catalog/organize?view=found'
export const FAMILIES_DONE = '/catalog/organize?view=done'
export const TEXTS = '/products/texts'
export const LISTINGS = '/listings'
export const PROBLEMS = '/listings?view=problems'
export const MISSING = '/listings?view=missing'
export const studio = (id: string) => `/products/${id}/edit/studio`
/** AI texts for some products only, and at a place where they are not listed yet. */
export const textsFor = (ids: readonly string[], place?: string) => `${TEXTS}?${new URLSearchParams({ products: ids.join(','), ...(place ? { place } : {}) })}`

export const CHANNEL_NAME: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const marketWord = (market: string) => (market === 'GLOBAL' || market === 'DEFAULT' ? '' : market)
export const placeWord = (channel: string, market: string) => [CHANNEL_NAME[channel] ?? channel, marketWord(market)].filter(Boolean).join(' ')
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
