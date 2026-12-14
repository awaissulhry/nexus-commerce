import { ToastProvider } from '@/design-system/components/Toast'
import { MovementsScreen } from '../_movements/MovementsScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Movements (ISR v2 ST-5, boards S04, S04b, S04P): the stock ledger, and "as of a date" (`?asOf=`). */
export default function StockMovementsPage() {
  return (
    <ToastProvider>
      <MovementsScreen />
    </ToastProvider>
  )
}
