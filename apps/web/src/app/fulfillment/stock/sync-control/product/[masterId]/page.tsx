/**
 * SCV.2b — dedicated per-product Sync Control page.
 *
 * Opened from a product row of the Stock sync page. Shows ONLY that master's variants → listings, with the full
 * per-listing control surface (and, from SCV.3, its own Excel export/import). Drawn in the Stock frame since ST-13 (the
 * page header is the frame's); ST-14 rebuilds it (S17).
 */

import { StockFrame } from '../../../_shell/StockShell'
import ProductDetailClient from './ProductDetailClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function SyncControlProductPage({ params }: { params: Promise<{ masterId: string }> }) {
  const { masterId } = await params
  return (
    <StockFrame kind="page" title="Stock sync — Product" subtitle="Every listing for this product — modes, quantities, drift">
      <ProductDetailClient masterId={masterId} />
    </StockFrame>
  )
}
