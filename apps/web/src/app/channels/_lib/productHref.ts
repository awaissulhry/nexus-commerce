import { query } from './api'

/** The cell of the product sheet: the listing's own place. */
export const productHref = (p: { productId: string | null; market: string | null }, channel: string) => (p.productId ? query(`/products/${p.productId}/edit/studio`, { scope: channel, market: p.market === 'GLOBAL' ? null : p.market }) : null)
