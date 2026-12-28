'use client'

import { PublishDialog } from './PublishDialog'
import { useBusinessDestinations } from './useBusinessDestinations'

/**
 * The products list's Publish dialog: the shared dialog in many-product mode, fed with the business's own markets and
 * connected accounts (the products list has no studio to borrow them from). The Listings window opens it on its own
 * destination (`initialKeys`); the delete question opens it on ending the listings (`stopSelling`).
 */
export function ProductsPublishDialog({ productIds, familyCount, initialKeys, exact, forSale, stopSelling, onClose }: { productIds: string[]; familyCount: number; initialKeys?: readonly string[]; /** Only `initialKeys`, no other market. */ exact?: boolean; /** Not on these places yet: new listings start for sale at once. */ forSale?: boolean; stopSelling?: boolean; onClose(): void }) {
  const { destinations, loading, failed, retry } = useBusinessDestinations(true)
  return <PublishDialog mode="many" productIds={productIds} familyCount={familyCount} destinations={destinations}
    loadingDestinations={loading} discoveryFailed={failed} onRetryDestinations={retry} initialKeys={initialKeys} exact={exact} forSale={forSale} stopSelling={stopSelling} onClose={onClose} />
}
