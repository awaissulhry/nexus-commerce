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

/** How many letters a drawn cell has in its longest line. What stands under one another counts by its longest, what stands beside one another counts together; a time that draws itself ("3 hours ago", "25 Dec 2026, 05:46") counts as one. */
export function longest(node: unknown): number {
  // capitals and digits are wider than the other letters
  if (typeof node === 'string' || typeof node === 'number') { const t = String(node); return Math.ceil(t.length + (t.match(/[A-Z0-9]/g)?.length ?? 0) * 0.15) }
  if (Array.isArray(node)) return node.reduce((n: number, x) => n + longest(x), 0)
  const el = node as { type?: unknown; props?: { children?: unknown; className?: string } } | null
  if (!el?.props) return 0
  if (el.props.children === undefined) return typeof el.type === 'string' ? 0 : 18
  const parts = Array.isArray(el.props.children) ? el.props.children.map(longest) : [longest(el.props.children)]
  return /status|two/.test(el.props.className ?? '') ? Math.max(0, ...parts) : parts.reduce((a, b) => a + b, 0)
}
/** A column has room for its head and for its longest cell; only what is longer than two hundred and sixty points of words (a long name) gets less. */
export const widthFor = (head: string, letters: number): number => Math.round(Math.min(264, Math.max(112, head.length * 8 + 34, letters * 7.4 + 36)))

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
