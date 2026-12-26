/**
 * GET /api/advertising/manager/compare — the change of the lines of a page, and of all lines that fit, against the same number of
 * days right before. A second read on purpose: the list stands first, the changes come after it.
 *
 * As in places/sums.ts: a day counts only when it was read on BOTH sides, so a market that was not read before never looks like
 * growth. The lines are those of the list: filters by a number are judged on the days of the list, not on these.
 */
import { ADS_MANAGER_STATUSES, type AdsManagerChange, type AdsManagerCompareAnswer, type AdsManagerLineCompare } from '@nexus/shared/ads-manager'
import { addDays, daysOf } from '../places/sums.js'
import { searchKey } from './below.js'
import type { SqlLine, SqlTotal } from './line-sql.js'
import { askLines, narrowedBy, sortOf, type Asked } from './lines.service.js'
import { withinOf, type NumbersWindow } from './numbers.js'
import { campaignsOf, live, portfolioScope } from './portfolios.js'
import { familyAds, type FamilyAds } from './products.js'
import type { ManagerQuery, ManagerRights } from './query.js'
import { managerScope, type ManagerScope } from './scope.js'
import { round2 } from './words.js'

type Sums = { spend: number | null; sales: number | null; orders: number | null; clicks: number | null; views: number | null }
const KEYS = ['spend', 'sales', 'orders', 'clicks', 'views'] as const
const change = (now: number | null, before: number | null, whole: boolean): AdsManagerChange => {
  const [a, b] = [now ?? 0, before ?? 0]
  return { now: whole ? Math.round(a) : round2(a), before: whole ? Math.round(b) : round2(b), pct: b > 0 ? round2(((a - b) / b) * 100) : null }
}

export function compared(now: Sums | undefined, before: Sums | undefined, read: AdsManagerLineCompare['read'], sales = true): AdsManagerLineCompare {
  const acos = (s: Sums | undefined) => (s?.sales ? round2(((s.spend ?? 0) / s.sales) * 100) : null)
  const of = (key: (typeof KEYS)[number], whole = true) => change(now?.[key] ?? null, before?.[key] ?? null, whole)
  return { read, spendCents: of('spend'), salesCents: sales ? of('sales') : null, orders: of('orders', false), clicks: of('clicks'), views: of('views'), acos: sales ? { now: acos(now), before: acos(before) } : { now: null, before: null } }
}

/** The days of each place that were read on both sides. */
export function pairedDays(scope: Pick<ManagerScope, 'places' | 'comparison'>): { now: Map<string, string[]>; before: Map<string, string[]> } {
  const c = scope.comparison!
  const now = new Map(scope.places.map((p) => [p.id, daysOf(c.from, c.to).filter((d) => p.readDays.has(d) && p.readDays.has(addDays(d, -c.days)))]))
  return { now, before: new Map([...now].map(([id, days]) => [id, days.map((d) => addDays(d, -c.days))])) }
}

const merge = <T>(rows: T[], key: (r: T) => string, of: (r: T) => Sums): Map<string, Sums> => {
  const out = new Map<string, Sums>()
  for (const r of rows) {
    const at = out.get(key(r)) ?? { spend: null, sales: null, orders: null, clicks: null, views: null }
    const s = of(r)
    for (const k of KEYS) if (s[k] != null) at[k] = (at[k] ?? 0) + s[k]!
    out.set(key(r), at)
  }
  return out
}

/** `keys`: the keys of the lines on the page. */
export async function managerCompare(q: ManagerQuery & { keys: string[]; fresh?: boolean }, rights: ManagerRights): Promise<AdsManagerCompareAnswer> {
  sortOf(q, rights) // the same refusals as the list
  const scope = q.level === 'portfolios' ? (await portfolioScope(q, { withDaysBefore: true })).own : await managerScope(q, q.level, { withDaysBefore: true })
  const c = scope.comparison
  if (!c || !scope.places.length) return { level: q.level, comparison: c, lines: {}, totals: [] }
  const days = pairedDays(scope)
  const window = (side: 'now' | 'before'): NumbersWindow => ({ from: side === 'now' ? c.from : c.previousFrom, to: side === 'now' ? c.to : c.previousTo, only: { places: scope.places, days: days[side] } })
  const readOf = (places: string[]) => ({ days: places.reduce((n, id) => n + (days.now.get(id)?.length ?? 0), 0), of: places.length * c.days })
  const channelRead = (channel: string) => readOf(scope.places.filter((p) => p.channel === channel && p.hasAds).map((p) => p.id))
  const totals = (now: Map<string, Sums>, before: Map<string, Sums>): AdsManagerCompareAnswer['totals'] =>
    [...new Set([...now.keys(), ...before.keys()])].map((key) => { const [channel, currency] = key.split('|') as [string, string]; return { channel, currency: currency || null, ...compared(now.get(key), before.get(key), channelRead(channel)) } })
      .filter((t) => t.read.days > 0).sort((a, b) => (rights.adSpend ? b.spendCents.now - a.spendCents.now : 0) || a.channel.localeCompare(b.channel))
  const both = <T>(ask: (w: NumbersWindow) => Promise<T>) => Promise.all([ask(window('now')), ask(window('before'))])
  const lines: AdsManagerCompareAnswer['lines'] = {}

  if (q.level === 'products') {
    const [now, before] = await both((w) => familyAds(q, scope, w))
    const byCurrency = (rows: FamilyAds[]) => merge(rows, (r) => `${r.family}|${r.cur}`, (r) => r)
    const [a, b] = [byCurrency(now), byCurrency(before)]
    for (const key of q.keys) {
      // The currency most is paid in: one line has one change.
      const own = [...new Set([...a.keys(), ...b.keys()])].filter((k) => k.startsWith(`${key}|`)).sort((x, y) => ((a.get(y)?.spend ?? 0) + (b.get(y)?.spend ?? 0)) - ((a.get(x)?.spend ?? 0) + (b.get(x)?.spend ?? 0)))[0]
      const places = [...new Set([...now, ...before].filter((r) => r.family === key).map((r) => r.place))]
      const read = readOf(places)
      if (own && read.days) lines[key] = compared(a.get(own), b.get(own), read, false)
    }
    const byTotal = (rows: FamilyAds[]) => merge(rows.filter((r) => r.family), (r) => `${r.ch}|${r.cur ?? ''}`, (r) => r)
    return { level: q.level, comparison: c, lines, totals: totals(byTotal(now), byTotal(before)) }
  }

  const base: Asked = { scope, level: q.level === 'portfolios' ? 'campaigns' : q.level, filters: q.filters, narrowed: await narrowedBy(q.filters, q.level), wide: false, fresh: q.fresh, within: q.level === 'portfolios' ? undefined : withinOf(q.filters) }
  if (q.level === 'portfolios') {
    const { status: _status, ranges: _ranges, q: _words, portfolio: _portfolio, cap: _cap, show: _show, ...about } = q.filters
    const [now, before] = await both((w) => campaignsOf({ ...base, filters: { ...about, status: [...ADS_MANAGER_STATUSES], ranges: {} } }, w))
    const flat = (m: Map<string, SqlLine[]>) => [...m].flatMap(([id, rows]) => live(rows).map((r) => ({ key: id === 'none' ? `amazon:none:${scope.places.find((p) => p.id === r.place)?.market}` : `amazon:${id}`, r })))
    const [a, b] = [merge(flat(now), (x) => x.key, (x) => x.r), merge(flat(before), (x) => x.key, (x) => x.r)]
    const placeOf = new Map([...flat(now), ...flat(before)].map((x) => [x.key, x.r.place]))
    for (const key of q.keys) { const read = readOf(placeOf.has(key) ? [placeOf.get(key)!] : []); if (read.days) lines[key] = compared(a.get(key), b.get(key), read) }
    const sum = (m: Map<string, SqlLine[]>) => merge(flat(m), (x) => `AMAZON|${x.r.cur ?? ''}`, (x) => x.r)
    return { level: q.level, comparison: c, lines, totals: totals(sum(now), sum(before)) }
  }

  const page = { sort: 'name' as const, dir: 'asc' as const, offset: 0 }
  // A filter by a number means the days of the list: the lines that fit there are the lines that are compared.
  const byNumber = Object.keys(q.filters.ranges).some((k) => !['budget', 'bid', 'target'].includes(k)) || !!q.filters.job
  const fits = byNumber ? ((await askLines(base, scope.window, { ...page, limit: 0 }, { allIds: true })).ids ?? []).map((id) => (q.level === 'searches' ? searchKey(id) : id)) : undefined
  const filters = byNumber ? { ...q.filters, ranges: {}, job: undefined } : q.filters
  const ids = q.keys.map((key) => key.slice(key.indexOf(':') + 1))
  const everything: Asked = { ...base, filters: { status: [...ADS_MANAGER_STATUSES], ranges: {} }, narrowed: [] }
  const [[nowAll, beforeAll], [nowPage, beforePage]] = await Promise.all([
    both((w) => askLines({ ...base, filters }, w, { ...page, limit: 0 }, { ids: fits })),
    ids.length ? both((w) => askLines(q.level === 'searches' ? { ...everything, filters: { ranges: {} } } : everything, w, { ...page, limit: ids.length }, { ids })) : [null, null],
  ])
  const of = (rows: SqlLine[] | null | undefined) => new Map((rows ?? []).map((r) => [`${r.ch.toLowerCase()}:${r.id}`, r]))
  const [a, b] = [of(nowPage?.rows), of(beforePage?.rows)]
  for (const key of q.keys) {
    const line = a.get(key) ?? b.get(key)
    const read = line ? readOf([line.place]) : { days: 0, of: 0 }
    if (read.days) lines[key] = compared(a.get(key), b.get(key), read)
  }
  const sum = (t: SqlTotal[] | null) => new Map((t ?? []).map((x) => [`${x.ch}|${x.cur ?? ''}`, x as Sums]))
  return { level: q.level, comparison: c, lines, totals: totals(sum(nowAll.totals), sum(beforeAll.totals)) }
}
