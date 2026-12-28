/** The filters of a level as the design system's bar takes them, with the names of products, portfolios and campaigns. */
import type { AdsManagerChoices, AdsManagerLevel } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { FilterDimension } from '@/design-system/patterns'
import { FILTERS, GROUP, NAMES_ITSELF, type ManagerFilter } from './levels'
import type { Scope } from './LevelList'
import type { ManagerView } from './view'

/** A list of names is offered in parts: a thousand campaigns in one menu help nobody. */
const MOST = 60
/** Filters that ask for something eBay does not have: portfolios, very low bids, and how a search came in. With only eBay chosen every answer would be empty. */
const NOT_AT_EBAY: ReadonlySet<string> = new Set(['portfolio', 'low'])
export const atEbay = (level: AdsManagerLevel, f: Pick<ManagerFilter, 'key'>): boolean => !NOT_AT_EBAY.has(f.key) && !(level === 'searches' && f.key === 'match')
export function filterBar(level: AdsManagerLevel, view: ManagerView, names: AdsManagerChoices | null, typed: Record<string, string>, on: { pick: (key: string, values: string[]) => void; range: (key: string, range: string) => void; type: (key: string, words: string) => void }, scope?: Scope, onlyEbay = false): { chips: FilterDimension[]; more: FilterDimension[] } {
  const dimension = (f: ManagerFilter): FilterDimension => {
    if (f.kind === 'range') {
      const [min = '', max = ''] = (view.ranges[f.key] ?? '').split('..')
      return { key: f.key, label: f.label, kind: 'range', unit: f.unit, min, max, onChange: (a, b) => { const n = (s: string) => s.trim().replace(',', '.'); const x = n(a), y = n(b), ok = (s: string) => s === '' || /^-?\d+(\.\d+)?$/.test(s); if (ok(x) && ok(y)) on.range(f.key, x || y ? `${x}..${y}` : '') } }
    }
    const value = view.filters[f.key] ?? []
    if (f.one) return { key: f.key, label: f.label, kind: 'select', value: value[0] ?? '', options: [{ value: '', label: 'All' }, ...(f.options as ReadonlyArray<readonly [string, string]>).map(([v, label]) => ({ value: v, label }))], onChange: (v) => on.pick(f.key, v ? [v] : []) }
    if (typeof f.options !== 'string') return { key: f.key, label: f.label, kind: 'multiselect', value, options: f.options.map(([v, label]) => ({ value: v, label })), onChange: (v) => on.pick(f.key, v) }
    const every = f.options === 'groups' ? (scope?.groups ?? []).map((g) => ({ value: g.id, label: g.name })) : !names ? [] : f.options === 'products' ? names.products.map((p) => ({ value: p.id, label: p.name, count: p.campaigns, searchText: `${p.name} ${p.sku}` }))
      : f.options === 'portfolios' ? [{ value: 'none', label: 'No portfolio' }, ...names.portfolios.map((p) => ({ value: p.id, label: p.name, count: p.market ? adsMarketName(p.market) : undefined }))]
        : names.campaigns.map((c) => ({ value: c.id, label: c.name, count: c.market ? adsMarketName(c.market) : undefined }))
    const words = (typed[f.key] ?? '').toLowerCase(), fits = every.filter((o) => ('searchText' in o ? String(o.searchText) : o.label).toLowerCase().includes(words))
    // A picked name stays in its place: it went to the top of the list, so the line that was pressed jumped away from under the hand.
    const near = new Set(fits.filter((o) => !value.includes(o.value)).slice(0, MOST)), shown = every.filter((o) => value.includes(o.value) || near.has(o))
    return { key: f.key, label: f.label, kind: 'multiselect', searchable: true, value, options: shown, heldReason: names || (f.options === 'groups' && scope?.groups) ? null : 'Reading the names', onChange: (v) => on.pick(f.key, v), ...(every.length > MOST ? { onSearch: (w: string) => on.type(f.key, w) } : {}) }
  }
  const here = (f: ManagerFilter) => !onlyEbay || atEbay(level, f)
  if (!scope) return { chips: FILTERS[level].chips.filter(here).map(dimension), more: FILTERS[level].more.filter(here).map(dimension) }
  // Inside one campaign the bar offers what tells its lines apart: first its ad groups, when there is more than one.
  const known = new Set(NAMES_ITSELF[scope.in]), left = (f: ManagerFilter) => !known.has(f.key), below = level === 'keywords' || level === 'searches' || level === 'ads'
  const chips = [...(scope.in === 'campaign' && below && (scope.groups?.length ?? 2) > 1 ? [GROUP] : []), ...FILTERS[level].chips.filter(left)], early = level === 'keywords' ? FILTERS.keywords.more.filter((f) => f.key === 'status' || f.key === 'low') : []
  return { chips: [...chips, ...early].map(dimension), more: FILTERS[level].more.filter((f) => left(f) && !early.includes(f)).map(dimension) }
}
