import { ToastProvider } from '@/design-system/components/Toast'
import { LotsScreen } from '../_lots/LotsScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Lots & recalls (ISR v2 ST-9, boards S08, S08b, S08P, S08s): lots, recalls and serials on one page. */
export default function StockLotsPage() {
  return (
    <ToastProvider>
      <LotsScreen />
    </ToastProvider>
  )
}
