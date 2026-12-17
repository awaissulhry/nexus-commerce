import type { Translate } from '../i18n/messages'
import type { SheetChip } from '../orders-sheet/model'
import type { OrderWaitCounts } from './schema'

/**
 * N14 (pictures 10, 12, 13) — the list's "N for you": the server's count of the SAME rows the order's window shows, amber, the first of
 * "Waits · news", on both doors. `target`: the door's own (the order with its window open). None waits, or an older answer: no chip.
 */
export function waitsChipOf(counts: OrderWaitCounts | null | undefined, say: Translate, target: string | null): SheetChip[] {
  const count = counts?.forYou ?? 0
  return count > 0 ? [{ tone: 'warning', icon: 'hourglass', mark: 'you', words: say('chip', { count }), hint: say('chipHint', { count }), door: target ? { kind: 'page', target } : null }] : []
}
