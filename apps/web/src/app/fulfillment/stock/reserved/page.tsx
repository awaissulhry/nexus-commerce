import { ToastProvider } from '@/design-system/components/Toast'
import { ReservedScreen } from '../_reserved/ReservedScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Reserved (ISR v2 ST-5, boards S05, S05P): units kept back from sale. Replaces the old Reservations tab. */
export default function StockReservedPage() {
  return (
    <ToastProvider>
      <ReservedScreen />
    </ToastProvider>
  )
}
