import { Suspense } from 'react'
import { SalesClient } from '../_sales/SalesClient'

/** Insights › Sales: "What sells, where, in which size?" */
export default function SalesPage() {
  return <Suspense><SalesClient /></Suspense>
}
