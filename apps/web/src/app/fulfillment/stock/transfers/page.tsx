import { ToastProvider } from '@/design-system/components/Toast'
import { TransfersScreen } from '../_transfers/TransfersScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Stock › Transfers (ISR v2 ST-6 / ST-7): the rebuilt transfers page inside the Stock frame (boards S06*). The W2-3
 * transfer orders: draft → ready (reserved at the source) → in transit → received, closed short or cancelled.
 */
export default function TransfersPage() {
  return (
    <ToastProvider>
      <TransfersScreen />
    </ToastProvider>
  )
}
