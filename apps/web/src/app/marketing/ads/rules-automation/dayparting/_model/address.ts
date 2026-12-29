/**
 * The address of the Hourly bids page, and what the addresses of the page before it meant. Links in reports, other pages and
 * bookmarks go on working: they are read here once, and the page writes only the new words. Pure.
 *
 *   view=campaigns   the campaigns, not the plans       plan=<id>&tab=<tab>   the window of one plan
 *   f.<filter>=a,b   a filter chip, bare=1 a plan without painted hours       from, to, number, of   the map of hours
 */
export type PlanTab = 'week' | 'next' | 'did' | 'camps' | 'special' | 'versions'
export const PLAN_TABS: readonly PlanTab[] = ['week', 'next', 'did', 'camps', 'special', 'versions']
export type FilterKey = 'mode' | 'works' | 'portfolio' | 'product' | 'campaign' | 'rest' | 'plan' | 'now' | 'cap' | 'state' | 'status'
export const FILTER_KEYS: readonly FilterKey[] = ['mode', 'works', 'portfolio', 'product', 'campaign', 'rest', 'plan', 'now', 'cap', 'state', 'status']

const DRAWER: Record<string, PlanTab> = { next24: 'next', activity: 'did', changes: 'did' }
const WORKS: Record<string, string[]> = { bad: ['Refused'], ok: ['Works'], muted: ['Off', 'Not yet'], warn: ['Nexus may not', 'Out of budget', 'At your limit', 'No campaigns', 'Another plan', 'Not checked'] }
const CAP: Record<string, string> = { 'base-alone': 'over', binding: 'held', under: 'free', none: 'none' }
const many = (v: string | null) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)

/** The address in new words; null when it holds nothing old. */
export function modernAddress(search: string): string | null {
  const q = new URLSearchParams(search)
  let old = false
  const move = (from: string, to: (values: string[]) => void) => { if (q.has(from)) { old = true; const v = many(q.get(from)); q.delete(from); if (v.length) to(v) } }
  const add = (key: string) => (v: string[]) => { if (!q.has(`f.${key}`)) q.set(`f.${key}`, v.join(',')) }
  // The bar "Where" reads channels and markets from `chs` and `mks`.
  move('market', (v) => { const codes = v.filter((m) => /^[A-Z]{2}$/i.test(m)); if (codes.length && !q.has('mks')) { q.set('mks', codes.map((m) => m.toUpperCase()).join(',')); if (!q.has('chs')) q.set('chs', 'amazon') } })
  move('grain', (v) => { if (v[0] === 'campaigns' || v[0] === 'campaign') q.set('view', 'campaigns') })
  move('row', (v) => { if (!q.has('plan')) q.set('plan', v[0]!) })
  move('drawer', (v) => { if (DRAWER[v[0]!]) q.set('tab', DRAWER[v[0]!]!) })
  move('tile', () => {})
  move('windows', (v) => { if (v[0] === 'none') q.set('bare', '1') })
  move('portfolio', add('portfolio')); move('line', add('product')); move('product', add('product')); move('campaign', add('campaign')); move('baseline', add('rest')); move('schedule', add('plan'))
  for (const k of ['mode', 'signal', 'converge', 'fresh']) move(k, () => {})
  move('status', (v) => add('mode')(v.map((x) => (x === 'active' ? 'AUTO' : 'OFF'))))
  move('health', (v) => { const w = v.flatMap((x) => WORKS[x.toLowerCase()] ?? []); if (w.length) add('works')(w) })
  move('ceiling', (v) => { const c = v.flatMap((x) => CAP[x] ?? []); if (c.length) add('cap')(c) }); move('cstatus', (v) => add('status')(v.map((x) => x.toLowerCase())))
  // A plan was named to look at its campaigns, or a campaign to find its plan: the list that holds them.
  if (old && q.has('f.plan') && !q.has('view')) q.set('view', 'campaigns')
  return old ? q.toString() : null
}
export const filterValues = (q: URLSearchParams, key: FilterKey) => many(q.get(`f.${key}`))

/** The page of one plan, from the address the builder had: `?groupId=` a plan, `?scheduleId=` a schedule of before the plans. */
export function planAddress(asked: Record<string, string | string[] | undefined>): string {
  const one = (k: string) => { const v = asked[k]; return (Array.isArray(v) ? v[0] : v) ?? '' }, q = new URLSearchParams()
  if (one('groupId')) q.set('plan', one('groupId'))
  else if (one('scheduleId')) q.set('scheduleId', one('scheduleId'))
  if (one('campaigns') || one('campaign')) q.set('campaigns', one('campaigns') || one('campaign'))
  return `/marketing/ads/rules-automation/dayparting/new${q.size ? `?${q}` : ''}`
}
