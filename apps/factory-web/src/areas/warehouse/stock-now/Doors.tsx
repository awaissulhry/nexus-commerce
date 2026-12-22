'use client'

import { useSearchParams } from 'next/navigation'
import { ReceiptsPage } from '../receipts/list/ReceiptsPage'
import { DeliveriesPage } from './deliveries/DeliveriesPage'
import { opensStockList } from './model'
import { StockPageTabs } from './PageTabs'

/**
 * The addresses of Stock that had a page before: without a question they open the tab, with one (a filter, a saved view, one record, all of
 * it) the long list that answers it, so every old link and bookmark still opens what it always did.
 */
export function DeliveriesOrAll() {
  const params = useSearchParams()
  if (!opensStockList('deliveries', params)) return <DeliveriesPage />
  return (
    <>
      <StockPageTabs on="deliveries" />
      <ReceiptsPage />
    </>
  )
}
