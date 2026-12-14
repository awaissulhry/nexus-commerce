import { ToastProvider } from '@/design-system/components/Toast'
import { CountSessionScreen } from '../../_counts/CountSessionScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Counts › one count (ISR v2 ST-8, boards S07a, S07P, S07s). Replaces `/cycle-count/[id]`. */
export default async function StockCountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <ToastProvider>
      <CountSessionScreen countId={id} />
    </ToastProvider>
  )
}
