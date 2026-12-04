import type { Order } from '../api'
import { amendHeld } from '../daily-model'
import type { OrderAbilities, RecordTab } from '../model'
import { oneTableModeOf } from './lines-one/adapter'
import { addLineShown } from './add-line' // owr-s2-f2b W7
import type { AddDoor } from '../../../../lib/order-draft/add-door'

/**
 * owr-s2-27 — S4's door (shared-asks 2026-11-30 21:09; the office Prices sheet's "+", prototype sheet.js:127 `sheetAddLine`, core.js:705):
 * `?tab=lines&add=1` opens the order's Lines tab and its "Add a line" window ONCE on load. The query name stays exactly `add=1` with
 * `tab=lines` (S4 links its "+" to it).
 *
 *   open   the order may still change and this person may add lines — the same rule as the Lines tab's own "Add a line" (amendHeld: the
 *          right orders.manage, not final, not shipped, the daily rule; and the tab's editor, not its read-only table)
 *   drop   anything else (another tab, the order shipped or closed, a reader who may not add lines): the tab only — no window, no error
 *   null   no `add=1` asked, or the order is not read yet (decided once it is)
 *
 * Either way the page then drops `add=1` from the address (replace, no history entry): a reload or Back never opens it again.
 */
// owr-s2-fl1: the term, the answer and the address clean-up are the draft pages' too (lib/order-draft/add-door.ts) — ONE definition.
export { ADD_TERM, withoutAddTerm, type AddDoor } from '../../../../lib/order-draft/add-door'

export function addDoorOf(asked: { readonly tab: RecordTab; readonly add: string | null }, order: Order | null, can: OrderAbilities): AddDoor | null {
  if (asked.add === null) return null
  if (asked.add !== '1' || asked.tab !== 'lines') return 'drop'
  if (!order) return null
  // owr-s2-f2b W7 (P rec.js:323): only while the order is CONFIRMED and not printed yet (the same rule as the tab's own door).
  if (amendHeld(order, can) !== null || oneTableModeOf(order, can.manage) !== null || !addLineShown(order, can)) return 'drop'
  return 'open'
}
