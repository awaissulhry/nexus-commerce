/**
 * The level Portfolios: Nexus' own copy of Amazon's portfolios (it says when it was read; Amazon is not asked) with the sums of
 * their campaigns, and one line for the campaigns in no portfolio. Only Amazon has portfolios.
 *
 * As on the Portfolios page (ads-portfolio.service.ts) a portfolio counts its campaigns that are on or paused; archived ones
 * are only named. `usedPct` is what these campaigns cost in the days of the cap (this month, or its own dates) that are read.
 */
import { ADS_MANAGER_STATUSES, type AdsManagerAnswer, type AdsManagerPortfolioLine } from '@nexus/shared/ads-manager'
import prisma from '../../../db.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { storedPortfolioMarket } from '../ads-portfolio-picker.js'
import { lastCompleteDay } from '../../ads-core/date-range.js'
import { dateOf, dayOf } from '../places/source.js'
import type { SqlLine, SqlTotal } from './line-sql.js'
import { withinOf, type NumbersWindow } from './numbers.js'
import { askLines, frameOf, narrowedBy, totalsOf, type Asked } from './lines.service.js'
import type { ManagerQuery, ManagerRights } from './query.js'
import { managerScope, type ManagerPlace, type ManagerScope } from './scope.js'
import { numbersOf } from './words.js'

const MAX_CAMPAIGNS = 50_000
/** Caps with dates of their own: each pair of dates is one more read. */
const MAX_DATE_CAPS = 6

type Row = Awaited<ReturnType<typeof stored>>[number] & { place: ManagerPlace }
const stored = () => prisma.amazonAdsPortfolio.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] })

export const add = (rows: SqlLine[], key: 'spend' | 'sales' | 'orders' | 'clicks' | 'views') => (rows.every((r) => r[key] == null) && rows.length ? null : rows.reduce((n, r) => n + (r[key] ?? 0), 0))
const sums = (rows: SqlLine[]) => ({ spend: add(rows, 'spend'), sales: add(rows, 'sales'), orders: add(rows, 'orders'), clicks: add(rows, 'clicks'), views: add(rows, 'views') })
const stateOf = (state: string | null) => (state === 'ENABLED' ? 'on' as const : state === 'PAUSED' ? 'paused' as const : state === 'ARCHIVED' ? 'archived' as const : 'unknown' as const)

/** The Amazon campaigns of the chosen places by portfolio, with their numbers of a window. */
export async function campaignsOf(a: Asked, w: NumbersWindow): Promise<Map<string, SqlLine[]>> {
  const { rows } = await askLines(a, w, { sort: 'name', dir: 'asc', limit: MAX_CAMPAIGNS, offset: 0 }, { slim: true })
  const out = new Map<string, SqlLine[]>()
  for (const r of rows ?? []) out.set(r.pf ?? 'none', [...(out.get(r.pf ?? 'none') ?? []), r])
  return out
}

export const live = (rows: SqlLine[] | undefined) => (rows ?? []).filter((r) => r.st !== 'archived' && r.st !== 'ended')

/** The days a cap counts: this month, or the cap's own dates. null: no cap, or a cap whose days Nexus cannot name. */
export function capWindow(p: { budgetPolicy: string | null; startDate: Date | null; endDate: Date | null }, today: string): { from: string; to: string } | null {
  const policy = (p.budgetPolicy ?? '').replace(/[^A-Z]/gi, '').toUpperCase()
  if (policy.startsWith('MONTHLY')) return { from: `${today.slice(0, 7)}-01`, to: today }
  if (policy === 'DATERANGE' && p.startDate) {
    const [from, end] = [dayOf(p.startDate), p.endDate ? dayOf(p.endDate) : today]
    return from <= today ? { from, to: end < today ? end : today } : null
  }
  return null
}

export async function portfolioScope(q: ManagerQuery, opts: { withDaysBefore?: boolean } = {}): Promise<{ scope: ManagerScope; own: ManagerScope }> {
  const scope = await managerScope(q, 'portfolios', opts)
  return { scope, own: { ...scope, places: scope.places.filter((p) => p.channel === 'AMAZON') } }
}

export async function portfolioAnswer(q: ManagerQuery & { fresh?: boolean }, sorted: AdsManagerAnswer['sorted'], rights: ManagerRights): Promise<AdsManagerAnswer<AdsManagerPortfolioLine>> {
  const { scope, own } = await portfolioScope(q)
  // `about` speaks about campaigns; the others about the portfolio itself, which can have none.
  const { status, ranges: _ranges, q: words, portfolio, cap, show, ...about } = q.filters
  const asked: Asked = { scope: own, level: 'campaigns', filters: { ...about, status: [...ADS_MANAGER_STATUSES], ranges: {} }, narrowed: await narrowedBy(q.filters, 'campaigns'), wide: false, fresh: q.fresh, within: withinOf({ portfolio }) }
  const [portfolios, connections, campaigns, rules] = await Promise.all([
    stored(), prisma.amazonAdsConnection.findMany({ select: { profileId: true, marketplace: true } }), own.places.length ? campaignsOf(asked, scope.window) : new Map<string, SqlLine[]>(),
    prisma.automationRule.findMany({ where: { domain: 'advertising', enabled: true, scopePortfolioId: { not: null } }, select: { id: true, name: true, scopePortfolioId: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] }),
  ])
  const markets = new Map(connections.map((c) => [c.profileId, c.marketplace]))
  const narrowed = Object.values(about).some((v) => v !== undefined)
  const rows: Row[] = portfolios.flatMap((p) => {
    // A portfolio belongs to the market of its profile; without one, to the market its campaigns are in.
    const market = storedPortfolioMarket(p.profileId, markets)
    const inUse = campaigns.get(p.externalPortfolioId)
    const place = own.places.find((x) => (market ? x.market === adsMarketCode(market) : x.id === inUse?.[0]?.place))
    return place && !(narrowed && !inUse) ? [{ ...p, place }] : []
  })

  // What the capped portfolios cost in the days of their cap.
  const today = lastCompleteDay()
  const windows = new Map(rows.flatMap((p) => { const w = p.budgetAmount == null ? null : capWindow(p, today); return w && w.from <= w.to ? [[p.externalPortfolioId, w] as const] : [] }))
  const spans = [...new Map([...windows.values()].map((w) => [`${w.from}|${w.to}`, w])).entries()].slice(0, MAX_DATE_CAPS)
  const everything: Asked = { ...asked, filters: { status: [...ADS_MANAGER_STATUSES], ranges: {} }, narrowed: [] }
  const spent = new Map(await Promise.all(spans.map(async ([key, w]) => [key, await campaignsOf(everything, w)] as const)))
  const usedOf = (p: Row): number | null => {
    const w = windows.get(p.externalPortfolioId)
    const of = w && spent.get(`${w.from}|${w.to}`)
    if (!of || !Number(p.budgetAmount)) return null
    const cost = add(of.get(p.externalPortfolioId) ?? [], 'spend') ?? 0
    return Math.round((cost / (Number(p.budgetAmount) * (1e6 / p.place.microsPerMinor))) * 10_000) / 100
  }

  const counts = (all: SqlLine[] | undefined) => ({ all: live(all).length, on: live(all).filter((r) => r.st === 'on' || r.st === 'sleeping').length, archived: (all?.length ?? 0) - live(all).length, mayWrite: live(all).filter((r) => r.may === 'yes').length })
  const money = (all: SqlLine[] | undefined, place: ManagerPlace | undefined) => {
    const l = live(all)
    const s = l.length ? sums(l) : { spend: 0, sales: 0, orders: 0, clicks: 0, views: 0 }
    return { numbers: numbersOf(s), sums: s, notRead: s.spend == null ? 'not_in_window' as const : null, currency: l.find((r) => r.cur)?.cur ?? place?.currency ?? null, budgetsCents: Math.round(l.filter((r) => r.st === 'on' || r.st === 'sleeping').reduce((n, r) => n + (r.budget ?? 0), 0)) }
  }
  const lines = [
    ...rows.map((p) => {
      const all = campaigns.get(p.externalPortfolioId)
      const { sums: s, ...m } = money(all, p.place)
      const policy = capWindow(p, today) && (p.budgetPolicy ?? '').toUpperCase().startsWith('MONTHLY') ? 'month' as const : /DATE/i.test(p.budgetPolicy ?? '') ? 'dates' as const : 'other' as const
      const line: AdsManagerPortfolioLine = {
        level: 'portfolios', key: `amazon:${p.externalPortfolioId}`, id: p.externalPortfolioId, channel: 'AMAZON', market: p.place.market, place: p.place.id, name: p.name, ...m,
        portfolio: { state: stateOf(p.state), atShop: !p.externalPortfolioId.startsWith('local-pf-'), readAt: p.lastSyncedAt?.toISOString() ?? null },
        cap: p.budgetAmount == null ? null : {
          amountCents: Math.round(Number(p.budgetAmount) * (1e6 / p.place.microsPerMinor)), currency: p.budgetCurrencyCode ?? p.place.currency ?? '', policy,
          from: p.startDate ? dayOf(p.startDate) : null, to: p.endDate ? dayOf(p.endDate) : null, usedPct: usedOf(p), reached: !p.inBudget,
        },
        campaigns: counts(all), rules: rules.filter((r) => r.scopePortfolioId === p.externalPortfolioId).map((r) => ({ id: r.id, name: r.name })),
        access: { mayWrite: p.place.access === 'write' ? 'yes' : 'read', why: p.place.whyReadOnly },
      }
      return { line, sums: s }
    }),
    // The campaigns in no portfolio, one line for each market: money of two currencies is never one line.
    ...own.places.flatMap((place) => {
      const all = campaigns.get('none')?.filter((r) => r.place === place.id)
      if (!all?.length) return []
      const { sums: s, ...m } = money(all, place)
      const line: AdsManagerPortfolioLine = {
        level: 'portfolios', key: `amazon:none:${place.market}`, id: 'none', channel: 'AMAZON', market: place.market, place: place.id, name: 'No portfolio', ...m, portfolio: null, cap: null, campaigns: counts(all), rules: [],
        access: { mayWrite: place.access === 'write' ? 'yes' : 'read', why: place.whyReadOnly },
      }
      return [{ line, sums: s }]
    }),
  ]
  const fits = ({ line }: (typeof lines)[number]) =>
    (!words || line.name.toLowerCase().includes(words.toLowerCase())) && (!portfolio?.length || portfolio.includes(line.id)) && (!show?.includes('only_in_nexus') || line.portfolio?.atShop === false)
    && (!cap?.length || cap.some((c) => (c === 'has' ? line.cap : c === 'none' ? !line.cap && line.portfolio : (line.cap?.usedPct ?? 0) >= 90)))
    && Object.entries(q.filters.ranges).every(([key, r]) => {
      const n = line.numbers
      const v = { spend: n.spendCents, sales: n.salesCents, acos: n.acos, roas: n.roas, orders: n.orders, clicks: n.clicks, cpc: n.cpcCents, ctr: n.ctr, cvr: n.cvr, views: n.views, budget: line.budgetsCents }[key as string]
      const unit = ['spend', 'sales', 'cpc', 'budget'].includes(key) ? 1e6 / (own.places.find((p) => p.id === line.place)?.microsPerMinor ?? 10_000) : 1
      return v != null && (r!.min == null || v >= r!.min * unit) && (r!.max == null || v <= r!.max * unit)
    })
  const wanted = lines.filter(fits)
  const gone = ({ line }: (typeof lines)[number]) => line.portfolio?.state === 'archived'
  const shown = status?.length ? wanted.filter(({ line }) => status.includes((line.portfolio?.state ?? 'on') as 'on')) : wanted.filter((l) => !gone(l))
  const value = ({ line }: (typeof lines)[number]): number | string | null => {
    const n = line.numbers
    return ({ name: line.name.toLowerCase(), status: line.portfolio?.state ?? '', market: line.place, budget: line.budgetsCents, spend: n.spendCents, sales: n.salesCents, acos: n.acos, roas: n.roas, orders: n.orders, clicks: n.clicks, views: n.views, cpc: n.cpcCents, ctr: n.ctr, cvr: n.cvr, cpa: n.cpaCents, aov: n.aovCents } as Record<string, number | string | null>)[sorted.by] ?? null
  }
  shown.sort((a, b) => compareValues(value(a), value(b), sorted.dir) || a.line.name.localeCompare(b.line.name) || a.line.key.localeCompare(b.line.key))
  const byCurrency = new Map<string | null, SqlTotal>()
  for (const { line, sums: s } of shown) {
    const at = byCurrency.get(line.currency) ?? { ch: 'AMAZON', cur: line.currency, n: 0, spend: null, sales: null, orders: null, clicks: null, views: null, budgets: 0 }
    at.n++
    at.budgets! += line.budgetsCents
    for (const k of ['spend', 'sales', 'orders', 'clicks', 'views'] as const) if (s[k] != null) at[k] = (at[k] ?? 0) + s[k]!
    byCurrency.set(line.currency, at)
  }
  const hidden = status?.length ? [] : wanted.filter(gone)
  return {
    ...frameOf(scope, 'portfolios'), page: { number: q.page, size: q.size, pages: Math.max(1, Math.ceil(shown.length / q.size)), lines: shown.length }, sorted,
    lines: shown.slice((q.page - 1) * q.size, q.page * q.size).map((x) => x.line),
    totals: totalsOf([...byCurrency.values()], { level: 'campaigns', sets: [] }, rights), hidden: { lines: hidden.length, cost: [] },
  }
}

/** Nothing (null) stands last, in both directions. */
export function compareValues(a: number | string | null, b: number | string | null, dir: 'asc' | 'desc'): number {
  if (a == null || b == null) return Number(a == null) - Number(b == null)
  const n = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : a - b
  return dir === 'asc' ? n : -n
}
