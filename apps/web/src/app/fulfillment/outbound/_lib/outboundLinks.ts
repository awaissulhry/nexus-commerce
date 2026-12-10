/**
 * Outbound v2 — the links that leave the Outbound area (P1 §2f, O99Links). One map, so a board's `#play-<Board>` link
 * and an "Opens … in Nexus" link land on the same real page everywhere. `OpensInNexus` draws them with the board words.
 *
 * Board → real page while only Outbound is rebuilt (R5 §2): S05Holds → stock holds, S03ProductDetail → the stock list
 * searched by SKU, S09AmazonFba → FBA Pan-EU, R08FbaSend → Replenishment. Pages outside every canvas (R-9) keep their
 * own address. `outboundLinks.vitest.test.ts` pins that every target is a page on disk.
 *
 * Framework-free: the tests import it in Node. Addresses are workspace-free; the app's Link adds `/w/<id>`.
 */

const enc = encodeURIComponent

export interface CrossLink {
  /** The board the canvas linked to, or 'outside (R-9)' for a Nexus page no canvas draws. */
  board: string
  /** The words the link carries on the boards. */
  words: string
  to: (arg?: string) => string
}

export const CROSS_LINKS = {
  stockHolds: { board: 'S05Holds', words: 'Holds', to: () => '/fulfillment/stock/reservations' },
  stockProduct: { board: 'S03ProductDetail', words: 'On hand', to: (sku?: string) => `/fulfillment/stock?search=${enc(sku ?? '')}` },
  stockFba: { board: 'S09AmazonFba', words: 'FBA stock', to: () => '/fulfillment/stock/fba-pan-eu' },
  replenishFba: { board: 'R08FbaSend', words: 'FBA restock', to: () => '/fulfillment/replenishment' },
  product: { board: 'outside (R-9)', words: 'Opens Product in Nexus', to: (id?: string) => `/products/${enc(id ?? '')}` },
  order: { board: 'outside (R-9)', words: 'Opens Orders in Nexus', to: (id?: string) => `/orders/${enc(id ?? '')}` },
  returns: { board: 'outside (R-9)', words: 'Opens Returns in Nexus', to: (id?: string) => (id ? `/fulfillment/returns?id=${enc(id)}` : '/fulfillment/returns') },
  ordersTrash: { board: 'outside (R-9)', words: 'Opens Trash in Nexus', to: () => '/orders?showDeleted=true' },
} as const satisfies Record<string, CrossLink>

export type CrossLinkId = keyof typeof CROSS_LINKS

/** The workspace-free address of a cross link. */
export function crossLinkHref(id: CrossLinkId, arg?: string): string {
  return CROSS_LINKS[id].to(arg)
}
