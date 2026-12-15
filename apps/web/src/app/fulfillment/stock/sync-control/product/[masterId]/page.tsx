/**
 * Stock › Stock sync › one product (ISR v2 ST-14, board S17): every listing of this product, one place to pin, hold or
 * follow them, with the main page's rules and confirms. Opened from a product row of the Stock sync page. The old
 * ProductDetailClient stays until ST-18 removes it.
 */
import { SyncProduct } from '../../../_sync/SyncProduct'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function SyncControlProductPage({ params }: { params: Promise<{ masterId: string }> }) {
  const { masterId } = await params
  return <SyncProduct masterId={masterId} />
}
