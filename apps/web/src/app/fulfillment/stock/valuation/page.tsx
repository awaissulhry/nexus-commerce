import { ToastProvider } from '@/design-system/components/Toast'
import { ValuationScreen } from '../_valuation/ValuationScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Valuation (ISR v2 ST-11, boards S10, S10b, S10P, S10s): value at cost, turnover, as of a date, cost layers, year-end. */
export default function StockValuationPage() {
  return (
    <ToastProvider>
      <ValuationScreen />
    </ToastProvider>
  )
}
