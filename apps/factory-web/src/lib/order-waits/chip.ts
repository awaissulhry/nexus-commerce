import type { Translate } from '../i18n/messages'
import type { SheetChip } from '../orders-sheet/model'
import type { WaitsSide } from './model'
import type { OrderWaitCounts } from './schema'

/**
 * N14 (pictures 10, 12, 13) — the list's "N for you": the server's count of the SAME rows the order's window shows, amber, the first of
 * "Waits · news", on both doors. `target`: the door's own (the order with its window open). None waits, or an older answer: no chip.
 * Next round 2026-12-18 (B1, Owner Q3 = A): the chip says the order's ONE number (oneNumberOf) — the amber "N for you", else the quiet "N wait
 * on the customer" (office) / "N wait on the factory" (portal), the header's own words — so the page, its card and its list row agree.
 */
export function waitsChipOf(counts: OrderWaitCounts | null | undefined, say: Translate, target: string | null, side: WaitsSide = 'office'): SheetChip[] {
  const door: SheetChip['door'] = target ? { kind: 'page', target } : null
  const mine = counts?.forYou ?? 0
  if (mine > 0) return [{ tone: 'warning', icon: 'hourglass', mark: 'you', words: say('chip', { count: mine }), hint: say('chipHint', { count: mine }), door }]
  const theirs = counts?.onOther ?? 0
  if (theirs <= 0) return []
  const on = side === 'portal' ? 'Factory' : 'Customer'
  return [{ tone: 'neutral', icon: 'hourglass', mark: 'waits', words: say(`on${on}`, { count: theirs }), hint: say(`chip${on}Hint`, { count: theirs }), door }]
}
