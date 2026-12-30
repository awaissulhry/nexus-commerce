/**
 * GET /api/advertising/manager/lines — one page of one level of the Ad Manager, over any choice of places. Stored rows only:
 * nothing here calls a shop or changes anything.
 */
import type { AdsManagerAnswer, AdsManagerGap, AdsManagerLevel, AdsManagerLine, AdsManagerSort, AdsManagerTotal } from '@nexus/shared/ads-manager'
import { addDays } from '../places/sums.js'
import { adLines, groupLines, keywordLines, searchLines } from './below.js'
import { campaignLines, withRules } from './campaigns.js'
import { channelsOf, LineSql, reportsOf, type LineInput, type Narrowed, type SqlAnswer, type SqlTotal } from './line-sql.js'
import { readNumbers, withinOf, type NumbersWindow, type Within } from './numbers.js'
import { portfolioAnswer } from './portfolios.js'
import { productAnswer, productIds } from './products.js'
import { ManagerForbidden, MONEY_SORTS, type ManagerFilters, type ManagerQuery, type ManagerRights } from './query.js'
import { read } from './run.js'
import { managerScope, shownPlaces, type ManagerScope } from './scope.js'
import { whoSets } from './setters.js'
import { newOf, numbersOf, ordersOf } from './words.js'

/** Levels a channel has. The rest of Google and Meta stands on their own pages. */
const NOT_THERE: Record<string, (level: AdsManagerLevel) => AdsManagerGap | null> = {
  AMAZON: () => null,
  EBAY: (level) => (level === 'portfolios' ? 'no_such_level' : null),
  GOOGLE: (level) => (level === 'campaigns' ? null : level === 'portfolios' ? 'no_such_level' : 'own_page'),
  META: (level) => (level === 'campaigns' ? null : level === 'portfolios' || level === 'keywords' || level === 'searches' ? 'no_such_level' : 'own_page'),
}

export function gapsOf(scope: ManagerScope, level: AdsManagerLevel): AdsManagerAnswer['leftOut'] {
  return scope.places.flatMap((p) => {
    const why = p.hasAds ? NOT_THERE[p.channel]?.(level) ?? null : 'no_ads'
    return why ? [{ place: p.id, why }] : []
  })
}

/** What this person may sort by. Without a right to see money, the order must not tell it; a filter by money would. */
export function sortOf(q: Pick<ManagerQuery, 'sort' | 'dir' | 'filters'>, rights: ManagerRights): { by: AdsManagerSort; dir: 'asc' | 'desc'; instead?: string } {
  const hidden = (key: string) => (!rights.adSpend && MONEY_SORTS.has(key)) || (key === 'tacos' && !rights.revenue) || (key === 'profit' && !rights.margins)
  const filters = [...Object.keys(q.filters.ranges), ...(q.filters.cap?.includes('over_90') ? ['spend'] : []), ...(q.filters.show?.includes('loses_money') ? ['profit'] : [])].filter(hidden)
  if (filters.length) throw new ManagerForbidden(`you may not see this money, so it cannot be a filter: ${[...new Set(filters)].join(', ')}`)
  if (hidden(q.sort ?? 'spend')) return { by: 'name', dir: 'asc', ...(q.sort ? { instead: q.sort } : {}) }
  const by = q.sort ?? 'spend'
  return { by, dir: q.dir ?? (['name', 'status', 'market'].includes(by) ? 'asc' : 'desc') }
}

/** The filters only a service can answer, as ids. */
export async function narrowedBy(f: ManagerFilters, level: AdsManagerLevel): Promise<Narrowed[]> {
  return Promise.all([
    ...(f.product?.length ? [productIds(f.product).then((x): Narrowed => (level === 'ads' ? { ads: x.ads } : level === 'groups' || level === 'keywords' ? { groups: x.groups, ebayCampaigns: x.ebayCampaigns } : { campaigns: [...x.campaigns, ...x.ebayCampaigns] }))] : []),
    ...(f.who?.length ? [whoSets(f.who, level)] : []),
    ...(f.rule ? [withRules(f.rule).then((campaigns): Narrowed => ({ campaigns }))] : []),
  ])
}

export interface Asked { scope: ManagerScope; level: LineInput['level']; filters: ManagerFilters; narrowed: Narrowed[]; wide: boolean; fresh?: boolean; /** Read only the numbers of these campaigns. */ within?: Within }

/** The statement of a level with the numbers of a window. */
export async function askLines(a: Asked, w: NumbersWindow, page: Pick<LineInput, 'sort' | 'dir' | 'limit' | 'offset'>, only: Pick<LineInput, 'ids' | 'allIds' | 'slim'> = {}): Promise<SqlAnswer> {
  if (!a.scope.places.some((p) => channelsOf(a.level).includes(p.channel))) return { totals: null, hidden: null, rows: null, ids: null }
  const reports = reportsOf(a.level, a.scope.places.map((p) => p.channel))
  const numbers = Object.fromEntries(await Promise.all(reports.map(async (r) => [r, await readNumbers(r, { ...w, within: a.within }, { wide: a.wide, fresh: a.fresh })])))
  const { text, values } = new LineSql({
    level: a.level, places: a.scope.places, allAmazon: a.scope.allAmazon, numbers, from: w.from, to: w.to, onlyDays: w.only?.days,
    filters: a.filters, narrowed: a.narrowed, ...only, withOrders: a.wide, withNew: a.wide, ...page,
  }).build()
  return (await read<SqlAnswer>(text, values))[0]!
}

export function totalsOf(totals: SqlTotal[] | null, q: Pick<ManagerQuery, 'level' | 'sets'>, rights: ManagerRights): AdsManagerTotal[] {
  return (totals ?? []).sort((a, b) => (rights.adSpend ? (b.spend ?? -1) - (a.spend ?? -1) : 0) || a.ch.localeCompare(b.ch) || (a.cur ?? '').localeCompare(b.cur ?? '')).map((t) => ({
    channel: t.ch, currency: t.cur, lines: Number(t.n), numbers: numbersOf(t), ...(q.level === 'campaigns' ? { budgetsCents: Math.round(t.budgets ?? 0) } : {}),
    ...(q.sets.includes('orders') ? { orders: ordersOf(t) } : {}), ...(q.sets.includes('new') && q.level === 'campaigns' ? { new: newOf(t) } : {}),
  }))
}

export function frameOf(scope: ManagerScope, level: AdsManagerLevel): Pick<AdsManagerAnswer, 'level' | 'window' | 'choice' | 'places' | 'channels' | 'leftOut' | 'otherWindows'> {
  return { level, window: scope.window, choice: scope.choice, places: shownPlaces(scope), channels: scope.cards, leftOut: gapsOf(scope, level), otherWindows: [] }
}

/** eBay's searches are a sum of 30 days that ends on the newest day it was read. */
const EBAY_SEARCH_DAYS = 30

export async function managerLines(q: ManagerQuery & { fresh?: boolean }, rights: ManagerRights): Promise<AdsManagerAnswer> {
  const sorted = sortOf(q, rights)
  if (q.level === 'products') return productAnswer(q, sorted, rights)
  if (q.level === 'portfolios') return portfolioAnswer(q, sorted, rights)
  const level = q.level
  const [scope, narrowed] = await Promise.all([managerScope(q, level), narrowedBy(q.filters, level)])
  // Keywords have the same report columns of what was sold; new buyers are counted for campaigns only.
  const wide = (level === 'campaigns' && (q.sets.includes('orders') || q.sets.includes('new'))) || (level === 'keywords' && q.sets.includes('orders'))
  const { rows, totals, hidden } = await askLines({ scope, level, filters: q.filters, narrowed, wide, fresh: q.fresh, within: withinOf(q.filters) }, scope.window, { sort: sorted.by, dir: sorted.dir, limit: q.size, offset: (q.page - 1) * q.size })
  const lines: AdsManagerLine[] = !rows ? []
    : level === 'campaigns' ? await campaignLines(rows, scope, q.sets) : level === 'groups' ? await groupLines(rows, scope)
    : level === 'keywords' ? await keywordLines(rows, scope, q.sets, rights.adSpend) : level === 'searches' ? await searchLines(rows, scope) : await adLines(rows, scope)
  const all = totalsOf(totals, q, rights)
  const count = all.reduce((n, t) => n + t.lines, 0)
  const newest = level === 'searches' && scope.places.some((p) => p.channel === 'EBAY') ? await newestEbaySearches(scope) : null
  return {
    ...frameOf(scope, level), page: { number: q.page, size: q.size, pages: Math.max(1, Math.ceil(count / q.size)), lines: count }, sorted, lines, totals: all,
    hidden: { lines: (hidden ?? []).reduce((n, h) => n + Number(h.n), 0), cost: (hidden ?? []).flatMap((h) => (h.cur && h.spend != null ? [{ currency: h.cur, spendCents: Math.round(h.spend) }] : [])) },
    otherWindows: newest ? [{ channel: 'EBAY', from: addDays(newest, 1 - EBAY_SEARCH_DAYS), to: newest }] : [],
  }
}

async function newestEbaySearches(scope: ManagerScope): Promise<string | null> {
  const rows = await read<{ day: string | null }>(`SELECT MAX(p.date)::text AS day FROM "EbayAdsDailyPerformance" p WHERE p."entityType" = 'SEARCH_QUERY' AND p.date BETWEEN $1::date AND $2::date AND p.marketplace = ANY($3::text[])`,
    [scope.window.from, scope.window.to, scope.places.filter((p) => p.channel === 'EBAY').flatMap((p) => p.raws)])
  return rows[0]?.day ?? null
}
