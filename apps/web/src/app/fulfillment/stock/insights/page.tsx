import { ToastProvider } from '@/design-system/components/Toast'
import { InsightsScreen } from '../_insights/InsightsScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Insights (ISR v2 ST-12, boards S15, S15b, S15P, S15s): stockouts, slow movers, write-offs. */
export default function StockInsightsPage() {
  return (
    <ToastProvider>
      <InsightsScreen />
    </ToastProvider>
  )
}
