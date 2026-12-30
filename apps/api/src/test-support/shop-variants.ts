/**
 * A made-up Shopify store that KEEPS state: its variants with price and crossed-out price (compare-at), as a buyer reads them. For
 * `vi.mock('…/shopify/admin-client.js')`: both faces of the client (`shopifyAdmin`, `shopifyAdminReader`) speak to it. It can also fail in the
 * middle: `trouble` answers before a change, `lost` after the change was done.
 */
export interface ShopVariant { id: string; sku: string; price: string; compareAtPrice: string | null; productId: string }

export function shopVariants() {
  const LOCATION = 'gid://shopify/Location/1'
  const shop = {
    variants: new Map<string, ShopVariant>(),
    /** Every change that reached the store: "SKU 80.00 (100.00)". */
    writes: [] as string[],
    reads: 0,
    timezone: 'Europe/Rome',
    trouble: null as null | (() => never),
    lost: null as null | (() => never),
    /** What somebody does at the moment the store is asked for its prices (once). */
    meanwhile: null as null | (() => Promise<unknown>),
    /** The store takes the price and leaves the crossed-out price as it is. */
    forgetsCompareAt: false,
    add(n: number, sku: string, price: string, compareAtPrice: string | null = null) {
      const id = `gid://shopify/ProductVariant/${n}`
      shop.variants.set(id, { id, sku, price, compareAtPrice, productId: `gid://shopify/Product/9${n}` })
      return { variantId: String(n), inventoryItemId: `5${n}`, shopifyProductId: `9${n}`, inventoryLocationId: LOCATION }
    },
    /** What a buyer reads: the price, and the one crossed out beside it (a store shows it only when it is higher). */
    buyerSees(sku: string): string {
      const v = [...shop.variants.values()].find((one) => one.sku === sku)!
      return v.compareAtPrice !== null && Number(v.compareAtPrice) > Number(v.price) ? `${v.price} (was ${v.compareAtPrice})` : v.price
    },
    reset() { shop.variants.clear(); shop.writes.length = 0; shop.reads = 0; shop.trouble = null; shop.lost = null; shop.meanwhile = null; shop.forgetsCompareAt = false; shop.timezone = 'Europe/Rome' },
  }
  const node = (v: ShopVariant | undefined) => v && {
    id: v.id, sku: v.sku, price: v.price, compareAtPrice: v.compareAtPrice, product: { id: v.productId, identity: null },
    inventoryItem: { id: `gid://shopify/InventoryItem/5${v.id.split('/').pop()}`, inventoryLevel: { quantities: [{ name: 'available', quantity: 5 }] } },
  }
  const answer = async (query: string, variables: any = {}): Promise<any> => {
    if (/^\s*mutation/.test(query)) {
      shop.trouble?.()
      if (!query.includes('productVariantsBulkUpdate')) throw new Error(`unexpected change: ${query.slice(0, 60)}`)
      for (const change of variables.variants) {
        const v = shop.variants.get(change.id)
        if (!v || v.productId !== variables.productId) return { productVariantsBulkUpdate: { productVariants: [], userErrors: [{ field: ['variants'], message: 'Product variant does not exist' }] } }
        v.price = change.price
        if ('compareAtPrice' in change && !shop.forgetsCompareAt) v.compareAtPrice = change.compareAtPrice
        shop.writes.push(`${v.sku} ${v.price} (${v.compareAtPrice ?? 'none'})`)
      }
      shop.lost?.()
      return { productVariantsBulkUpdate: { productVariants: [], userErrors: [] } }
    }
    shop.reads++
    if (shop.meanwhile) { const act = shop.meanwhile; shop.meanwhile = null; await act() }
    if (/\bnodes\s*\(ids/.test(query)) return { shop: { ianaTimezone: shop.timezone }, nodes: variables.ids.map((id: string) => node(shop.variants.get(id)) ?? null) }
    if (/productVariant\s*\(id/.test(query)) return { productVariant: node(shop.variants.get(variables.id)) ?? null }
    throw new Error(`unexpected question: ${query.slice(0, 60)}`)
  }
  const client = {
    shopifyAdmin: async () => ({ graphql: answer, domain: 'made-up.myshopify.com' }),
    shopifyAdminReader: async () => ({ domain: 'made-up.myshopify.com', grantedScopes: [], read: async (query: string, variables?: Record<string, unknown>) => ({ data: await answer(query, variables), errors: [], cost: null }) }),
  }
  return { shop, client }
}
