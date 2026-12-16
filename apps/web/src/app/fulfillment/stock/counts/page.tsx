import { ToastProvider } from '@/design-system/components/Toast'
import { CountsScreen } from '../_counts/CountsScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Counts (ISR v2 ST-8, boards S07, S07s): cycle counts and the ABC due list. Replaces the old Cycle count page. */
export default function StockCountsPage() {
  return (
    <ToastProvider>
      <CountsScreen />
    </ToastProvider>
  )
}
