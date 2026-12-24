'use client'
import { EmptyState } from '@/design-system/components'
import { Skeleton } from '@/design-system/primitives'
import { useStudioProduct, useStudioScope } from '../contracts'
import { ShopifyLinkedWorkspace } from './ShopifyLinkedWorkspace'
import styles from './linked.module.css'

export function ShopifyLinkedRoute({ view }: { view: 'family' | 'content' }) {
  const product = useStudioProduct(), { accountId, listingId, destination, scopeError, accounts, locale } = useStudioScope()
  if (scopeError) return <EmptyState title="This page cannot open the store" description={scopeError} />
  if (destination.status !== 'ready') return <div className={styles.workspace} role="status" aria-label="Opening the store"><Skeleton height={18} width="30%" /><Skeleton height={16} width="60%" /></div>
  if (!accountId) return <EmptyState title="Choose a store" description="Choose the Shopify store in the bar above." />
  const query = new URLSearchParams({ accountId, market: 'GLOBAL', ...(listingId ? { listingId } : {}), ...(locale ? { locale } : {}) })
  const path = `/api/products/${encodeURIComponent(product.id)}/shopify-linked?${query}`
  const selectedAccount = accounts.find(a => a.id === accountId)
  return <ShopifyLinkedWorkspace key={path} path={path} accountLabel={selectedAccount?.label == null ? 'Shopify store' : selectedAccount.label} view={view} />
}
export function ShopifyFamilyTab() { return <ShopifyLinkedRoute view="family" /> }
export function ShopifyMetafieldsTab() { return <ShopifyLinkedRoute view="content" /> }

