/** The words of a buyer, the same in the list, on the phone and in the window. Pure. */
import type { BuyerDecision, BuyerRow } from '@nexus/shared/buyers'
import type { Tone } from '@nexus/shared/messages'

const month = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }).replace('Sept', 'Sep')
/** "New", "Since Mar 2025"; "New" = their first order is the only one, and not a month old. */
export function sinceWords(row: Pick<BuyerRow, 'orders' | 'firstOrderAt'>, now: Date): string {
  if (!row.firstOrderAt) return 'No order counted'
  return row.orders <= 1 && now.getTime() - Date.parse(row.firstOrderAt) < 30 * 86_400_000 ? 'New' : `Since ${month(row.firstOrderAt)}`
}
export const monthWords = month

export interface BuyerState { tone: Tone; words: string; why: string | null }
/** null = OK: nothing to say. */
export function stateOf(row: Pick<BuyerRow, 'decision' | 'taxMissing' | 'taxOrder' | 'why' | 'returns' | 'orders'>): BuyerState | null {
  const { decision } = row
  if (decision?.id === 'BLOCKED') return { tone: 'danger', words: 'Blocked', why: decision.words.replace(/^This buyer is blocked by /, 'By ') }
  if (decision?.id === 'OLD_MARK') return { tone: 'warning', words: 'Check', why: decision.words }
  if (row.taxMissing.length) return { tone: 'warning', words: 'Tax data missing', why: row.taxOrder ? `The invoice of ${row.taxOrder.number} waits` : null }
  if (decision?.id === 'CHECK') return { tone: 'warning', words: 'Check', why: row.why.join(', ') || (row.returns ? `${row.returns} of ${row.orders} orders came back` : 'Look before you ship') }
  return null
}
/** What the choice does, in one sentence. Only a person blocks; nothing is cancelled by itself. */
export const DECISION_WORDS: Record<BuyerDecision, string> = {
  SAFE: 'New orders go to the ship queue by themselves.',
  CHECK: 'Their orders stand in “Needs you” until you decide.',
  BLOCKED: 'No new label for this buyer. Their open orders wait in “Needs you”: you cancel them, or ship one anyway.',
}
const LANGUAGE = new Intl.DisplayNames(['en'], { type: 'language' })
export const languageWords = (code: string | null): string | null => { if (!code) return null; try { return LANGUAGE.of(code) ?? null } catch { return null } }
