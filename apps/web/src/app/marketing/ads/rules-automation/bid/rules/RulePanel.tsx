'use client'

/**
 * The window of a rule before the rule is known: opened from an address while the list is read, or for a rule the list does
 * not hold (another market, or gone) — said, with a way on. The Bids page and Keyword Harvest use it.
 */
import { DetailModal } from '@/design-system/patterns'

export function RuleDetailPending({ loading, error, onRetry, onClose, returnFocusTo }: {
  loading: boolean
  error: string | null
  onRetry(): void
  onClose(): void
  returnFocusTo: () => HTMLElement | null
}) {
  return (
    <DetailModal open onClose={onClose} title="Rule" loading={loading} error={error ?? undefined} onRetry={onRetry} returnFocusTo={returnFocusTo} />
  )
}
