import { Suspense } from 'react'
import { OrdersClient } from '../_orders/OrdersClient'

export const dynamic = 'force-dynamic'

/** Replenishment › Purchase orders: every order to a supplier and its next step. */
export default function PurchaseOrdersPage() {
  return <Suspense><OrdersClient /></Suspense>
}
