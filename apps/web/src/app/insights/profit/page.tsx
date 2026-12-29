import { Suspense } from 'react'
import { ProfitClient } from '../_profit/ProfitClient'

/** Insights › Profit: "What do I keep, and which product loses money?" */
export default function ProfitPage() {
  return <Suspense><ProfitClient /></Suspense>
}
