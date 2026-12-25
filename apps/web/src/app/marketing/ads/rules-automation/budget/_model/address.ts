/** What the page Budgets keeps in its address, so a link opens the same thing and Back goes back. Pure. */
export const FILTERS = ['mode', 'portfolio', 'product', 'campaign', 'status'] as const
export type FilterKey = (typeof FILTERS)[number]
export const filterOf = (q: URLSearchParams, key: FilterKey): string[] => (q.get(`f.${key}`) ?? '').split(',').filter(Boolean)
export const isView = (v: string | null): 'rules' | 'schedules' => (v === 'schedules' ? 'schedules' : 'rules')

/** An address of the pages before (`/budget?view=…&market=IT`, `/budget-schedules?q=…`), in today's words; null: it has none. */
export function modernQuery(query: string, from: 'budget' | 'budget-schedules'): string | null {
  const q = new URLSearchParams(query), was = q.toString()
  const market = q.get('market')
  if (market !== null) { q.delete('market'); if (market && market !== 'all' && !q.has('mks')) q.set('mks', market) }
  for (const k of ['section', 'weeks', 'month', 'metric', 'open', 'page', 'line', 'portfolio', 'campaign', 'adGroup']) q.delete(k)
  if (from === 'budget-schedules') q.set('view', 'schedules')
  const next = q.toString()
  return from === 'budget' && next === was ? null : next
}

/** Where the old address of the schedule builder leads (`/builder/budget-schedule?scheduleId=…`). */
export function scheduleAddress(q: Record<string, string | string[] | undefined>): string {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v), id = one(q.scheduleId) ?? one(q.schedule)
  return `/marketing/ads/rules-automation/budget/new-schedule${id ? `?schedule=${encodeURIComponent(id)}` : ''}`
}
