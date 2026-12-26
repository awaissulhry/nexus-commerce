/**
 * A yes says what stood on the page: the value now, the new one, and the stamp of the card. When it is another one meanwhile the server
 * sends nothing, and answers what it is now (services/advertising/yes-shown.ts): the page draws that in the same line, without its
 * tick, and the next yes is to the new number. Pure.
 */
/** Numbers in cents, or in percent for a place. */
export interface Shown { now?: number | null; next?: number | null; stamp?: string | null }
/** `unit` null: the card itself is another one; it has to be read again. Numbers null: hidden from this person. */
export interface Changed { unit: 'bid' | 'budget' | 'place' | null; now: number | null; next: number | null; stamp: string }

/** What of a question of GET /advertising/suggestions stands on a page. */
interface Asked { proposedAction: unknown; stamp?: string | null; current?: object | null; suggested?: object | null }
const UNIT: Readonly<Record<string, 'bid' | 'budget' | 'place'>> = { bid_apply: 'bid', bid_down: 'bid', bid_up: 'bid', budget_apply: 'budget', adjust_ad_budget: 'budget', set_daily_budget: 'budget', placement_apply: 'place' }
const num = (o: object | null | undefined, k: string): number | null => { const v = (o as Record<string, unknown> | null | undefined)?.[k]; return typeof v === 'number' && Number.isFinite(v) ? v : null }
const cents = (v: number | null) => (v == null ? null : Math.round(v * 100))

/** What a page that draws `current` and `suggested` sends back with its yes. */
export function shownOf(s: Asked): Shown {
  const unit = UNIT[String((s.proposedAction as { type?: unknown } | null)?.type ?? '')], stamp = s.stamp ?? null
  if (unit === 'bid') return { now: num(s.current, 'bidCents'), next: num(s.suggested, 'bidCents'), stamp }
  if (unit === 'budget') return { now: cents(num(s.current, 'dailyBudgetEur')), next: cents(num(s.suggested, 'budgetEur')), stamp }
  return unit === 'place' ? { now: num(s.current, 'placementPct'), next: num(s.suggested, 'placementPct'), stamp } : { stamp }
}
/** The same question with the numbers of the answer. Another card, or numbers this person may not see: as it was, until it is read again. */
export function withChanged<T extends Asked>(s: T, c: Changed | null | undefined): T {
  if (!c?.unit || c.now == null || c.next == null) return s
  const euro = (v: number) => (v / 100).toFixed(2), [now, next, said] = c.unit === 'bid' ? [{ bidCents: c.now }, { bidCents: c.next }, `${c.now}¢ → ${c.next}¢`]
    : c.unit === 'budget' ? [{ dailyBudgetEur: c.now / 100 }, { budgetEur: c.next / 100 }, `€${euro(c.now)} → €${euro(c.next)}`] : [{ placementPct: c.now }, { placementPct: c.next }, `${c.now}% → ${c.next}%`]
  return { ...s, stamp: c.stamp, current: { ...s.current, ...now }, suggested: { ...s.suggested, ...next }, proposedAction: { ...(s.proposedAction as object), wouldChange: said } }
}
/** What a question of eBay sends back with its yes, in the words of its rule: they are compared as they stand. */
export interface EbayShown { now?: string; next?: string; stamp?: string | null }
export const ebayShown = (p: { stamp?: string; proposedAction: { from?: unknown; to?: unknown } }): EbayShown => ({ ...(p.proposedAction.from == null ? {} : { now: String(p.proposedAction.from) }), ...(p.proposedAction.to == null ? {} : { next: String(p.proposedAction.to) }), stamp: p.stamp ?? null })
/** The card itself is another one, or its numbers are hidden from this person: nothing can be drawn, so the list has to be read again. */
export const mustRead = (c: Changed | null | undefined): boolean => !!c && (!c.unit || c.now == null || c.next == null)
/** In its line, beside the new number. */
export const CHANGED = 'Changed since you looked. Nothing was sent'
/** "3 of 40 changed since you looked". */
export const changedSaid = (n: number, of: number): string => `${of > 1 ? `${n} of ${of}` : 'It'} changed since you looked`
