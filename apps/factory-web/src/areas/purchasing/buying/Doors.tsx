'use client'

import { useSearchParams } from 'next/navigation'
import { useOfficeSession } from '../../../lib/session/context'
import { OrdersPage } from '../orders/list/OrdersPage'
import { RequestsPage } from '../requests/RequestsPage'
import { opensLongList } from './long-list'
import { OrderedPage } from './OrderedPage'
import { BuyingPageTabs } from './PageTabs'
import { ToBuyPage } from './ToBuyPage'

/**
 * The two addresses of Buying that had a page before: without a question they open the tab, with one (a filter, a saved view, one record,
 * the whole history) the long list that answers it, so every old link and bookmark still opens what it always did.
 */
export function ToBuyOrAll() {
  const params = useSearchParams()
  const { permissions } = useOfficeSession()
  // Somebody who only asks for things sees their own requests, as before.
  if (permissions.includes('purchasing.view') && !opensLongList('toBuy', params)) return <ToBuyPage />
  return (
    <>
      <BuyingPageTabs on="toBuy" />
      <RequestsPage />
    </>
  )
}

export function OrderedOrAll() {
  const params = useSearchParams()
  if (!opensLongList('ordered', params)) return <OrderedPage />
  return (
    <>
      <BuyingPageTabs on="ordered" />
      <OrdersPage />
    </>
  )
}
