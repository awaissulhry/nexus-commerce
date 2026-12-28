/**
 * ISR v2 ST-10 — Stock › Amazon FBA: its reads. An Amazon FBA quantity is never changed from Nexus (Owner O8): this file holds
 * GET routes only. The page's one press, "Ask Amazon now" (`AskAmazon.tsx`), asks for a fresh READ.
 *
 *   FBA_READS.*                    the `/api/…` reads the page polls (useAreaLive adds the backend URL)
 *   readFbaProducts(fbaIds)        per FBA location, every page of GET /api/stock/by-product?locationId= (200 a page, up
 *                                  to FBA_PRODUCT_PAGES pages a location); null when a page failed
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { ApiProduct, ByProductAnswer } from './fbaModel'

export const FBA_READS = {
  locations: '/api/stock/locations',
  shipments: '/api/fulfillment/fba/shipments',
  centres: '/api/stock/fba-centres',
  compare: '/api/stock/fba-compare',
  readNow: '/api/stock/fba-read',
  syncStatus: '/api/stock/sync-status',
} as const

/** Pages of 200 read per FBA location (2,000 products); past it the page says the list is cut. */
export const FBA_PRODUCT_PAGES = 10
const PAGE = 200

function byProductUrl(locationId: string, page: number): string {
  const q = new URLSearchParams({ locationId, page: String(page), pageSize: String(PAGE) })
  return `${getBackendUrl()}/api/stock/by-product?${q.toString()}`
}

/** Every product with a level at one of the FBA locations (each with all its levels). null = a read failed. */
export async function readFbaProducts(fbaLocationIds: readonly string[], signal?: AbortSignal): Promise<{ products: ApiProduct[]; cut: boolean } | null> {
  const products: ApiProduct[] = []
  let cut = false
  for (const id of fbaLocationIds) {
    for (let page = 1; ; page++) {
      if (page > FBA_PRODUCT_PAGES) { cut = true; break }
      let body: ByProductAnswer
      try {
        const res = await fetch(byProductUrl(id, page), { cache: 'no-store', signal })
        if (!res.ok) return null
        body = (await res.json()) as ByProductAnswer
      } catch {
        return null
      }
      products.push(...(body.products ?? []))
      if (page >= (body.totalPages ?? 1)) break
    }
  }
  return { products, cut }
}
