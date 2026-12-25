/** The words and the first columns of the Google and Meta lists, and their order. Pure (`lookRules.vitest.test.ts`). */

/** By the column's key: the same number has the same name in every list of the Ad Manager. */
const LABELS: Record<string, string> = {
  cost: 'Spend', spend: 'Spend', value: 'Sales it counts', roas: 'Back for 1 spent', conversions: 'Orders it counts', purchases: 'Sales, number', cpa: 'Cost of an order', cpp: 'Cost of a sale', impressions: 'Views', ctr: 'Clicks of 100 views',
  cpc: 'Price of a click', cpm: 'Cost of 1,000 views', budget: 'Budget', bidding: 'How it bids', objective: 'Goal', goal: 'Aims at', since: 'Since', review: 'Looked at by the channel', auto: 'Does it by itself',
}
export const lookLabel = (c: { key: string; label: string }): string => LABELS[c.key] ?? c.label

/** These stand in "Columns" until somebody ticks them: all of them together would push the money off the screen. */
const LATER = new Set(['type', 'impressions', 'ctr', 'cpc', 'cpa', 'cpp', 'cpm', 'bidding'])
export function NEAR_COLUMNS(columns: ReadonlyArray<{ key: string; defaultHidden?: boolean }>): string[] {
  const keys = columns.filter((c) => !c.defaultHidden).map((c) => c.key)
  return keys.length <= 8 ? keys : keys.filter((k) => !LATER.has(k))
}

/** What somebody chose here, else what they chose in the older grid under the same name. */
export function lookPrefs(storageKey: string, known: readonly string[], store: Pick<Storage, 'getItem'> | null = typeof window === 'undefined' ? null : window.localStorage): string[] | null {
  const read = (key: string): unknown => { try { return JSON.parse(store?.getItem(key) ?? 'null') } catch { return null } }
  const mine = read(`nexus.ads.look.${storageKey}`), old = read(storageKey) as { visibleColumns?: unknown } | null
  const list = Array.isArray(mine) ? mine : Array.isArray(old?.visibleColumns) ? old.visibleColumns : null
  const keys = list?.filter((k): k is string => typeof k === 'string' && known.includes(k)) ?? []
  return keys.length ? keys : null
}

/** What is not known stands last, up or down. */
export function lookSort<T>(rows: readonly T[], by: (row: T) => string | number | null | undefined, dir: 'asc' | 'desc'): T[] {
  const up = dir === 'asc' ? 1 : -1
  return rows.map((row) => ({ row, v: by(row) })).sort((a, b) => {
    const none = (x: unknown) => x == null || x === '' || (typeof x === 'number' && Number.isNaN(x))
    if (none(a.v) || none(b.v)) return Number(none(a.v)) - Number(none(b.v))
    return up * (typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v)))
  }).map((x) => x.row)
}
