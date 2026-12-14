import { ToastProvider } from '@/design-system/components/Toast'
import { OverviewScreen } from './_overview/OverviewScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Stock › Overview (ISR v2 ST-2): the rebuilt overview inside the Stock frame. The old workspace (StockWorkspace.tsx)
 * stays in the tree until ST-18 removes it. The toast provider carries the count's "saved · Undo".
 */
export default function StockPage() {
  return (
    <ToastProvider>
      <OverviewScreen />
    </ToastProvider>
  )
}
