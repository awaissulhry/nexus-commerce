/** What the page Placements keeps in its address, so a link opens the same thing and Back goes back. Pure. */

export const FILTERS = ['who', 'bad', 'product', 'portfolio', 'campaign', 'status', 'mode'] as const
export type FilterKey = (typeof FILTERS)[number]
export const filterOf = (q: URLSearchParams, key: FilterKey): string[] => (q.get(`f.${key}`) ?? '').split(',').filter(Boolean)

const LANE: Record<string, string> = { top: 'top', rest: 'rest', product: 'page' }, DAYS: Record<string, string> = { last7: '7', last30: '30', last60: '60', '7d': '7', '30d': '30', '60d': '60' }
/** An address of the page before (`?market=IT&campaign=…&lane=product&flag=…&preset=…`) in the words of this one; null: it has none. */
export function modernQuery(query: string): string | null {
  const q = new URLSearchParams(query), was = q.toString(), move = (from: string, to: string, f: (v: string) => string | null = (v) => v) => { const v = q.get(from); if (v === null) return; q.delete(from); const next = f(v); if (next && !q.has(to)) q.set(to, next) }
  move('market', 'mks', (v) => (v === 'all' ? null : v)); move('campaign', 'f.campaign'); move('portfolio', 'f.portfolio'); move('line', 'f.product'); move('preset', 'days', (v) => DAYS[v] ?? null)
  move('lane', 'f.bad', (v) => (q.get('flag') ? LANE[v] ?? null : null)); move('flag', 'locked', (v) => (/pin|lock/i.test(v) ? '1' : null))
  for (const k of ['start', 'end', 'sort', 'dir', 'q', 'bulk', 'edit', 'page']) q.delete(k)
  const next = q.toString()
  return next === was ? null : next
}
