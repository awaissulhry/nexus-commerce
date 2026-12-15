import { ToastProvider } from '@/design-system/components/Toast'
import { ImportScreen } from '../_import/ImportScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Stock › Import / export (ISR v2 ST-16): the rebuilt import page inside the Stock frame (boards S11*). Upload → Map →
 * Resolve → Preview → Apply, the import History with Revert, the SKU aliases and the stock export, on
 * `?tab=import|history|aliases|export`. The old ImportClient stays until ST-18 removes it.
 */
export default function ImportPage() {
  return (
    <ToastProvider>
      <ImportScreen />
    </ToastProvider>
  )
}
