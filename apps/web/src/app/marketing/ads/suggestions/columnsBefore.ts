/**
 * The table of the page before had a memory for each of its lists. The columns that a person switched on there stand in the new list
 * too, until they choose its columns themselves (then `ListCard` keeps their choice). Only what differs from that table's own start is a
 * wish of theirs; widths, order and what they hid are not taken over.
 */
const HIDDEN: Readonly<Record<string, readonly string[]>> = {
  bids: ['roas', 'impr', 'clicks', 'ctr', 'cvr', 'orders', 'tacos'], negatives: ['scope'], 'new-keywords': ['roas', 'cvr', 'impr'], budget: ['impr', 'clicks'], placement: ['impr', 'clicks', 'ctr', 'cvr', 'orders', 'cpc'], other: ['roas', 'impr', 'clicks'],
}
const NOW: Readonly<Record<string, string>> = { roas: 'roas', impr: 'views', clicks: 'clicks', ctr: 'ctr', cvr: 'cvr', cpc: 'cpc', orders: 'orders', tacos: 'goal', scope: 'scope' }
/** `stored`: the kept columns of an old list by its name, as text; null when it has none. Pure. */
export function switchedOn(stored: (list: string) => string | null): Set<string> {
  const out = new Set<string>()
  for (const [list, hidden] of Object.entries(HIDDEN)) {
    let visible: unknown
    try { visible = (JSON.parse(stored(list) ?? 'null') as { visible?: unknown } | null)?.visible } catch { continue }
    if (Array.isArray(visible)) for (const k of hidden) if (visible.includes(k)) out.add(NOW[k]!)
  }
  return out
}
export function columnsBefore(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try { return switchedOn((list) => window.localStorage.getItem(`suggestions-grid-${list}-v1`)) } catch { return new Set() }
}
