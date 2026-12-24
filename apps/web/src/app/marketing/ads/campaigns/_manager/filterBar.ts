/** The filters of a level as the design system's bar takes them, with the names of products, portfolios and campaigns. */
import type { AdsManagerChoices, AdsManagerLevel } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { FilterDimension } from '@/design-system/patterns'
import { FILTERS, type ManagerFilter } from './levels'
import type { ManagerView } from './view'

/** A list of names is offered in parts: a thousand campaigns in one menu help nobody. */
const MOST = 60
export function filterBar(level: AdsManagerLevel, view: ManagerView, names: AdsManagerChoices | null, typed: Record<string, string>, on: { pick: (key: string, values: string[]) => void; range: (key: string, range: string) => void; type: (key: string, words: string) => void }): { chips: FilterDimension[]; more: FilterDimension[] } {
  const dimension = (f: ManagerFilter): FilterDimension => {
    if (f.kind === 'range') {
      const [min = '', max = ''] = (view.ranges[f.key] ?? '').split('..')
      return { key: f.key, label: f.label, kind: 'range', unit: f.unit, min, max, onChange: (a, b) => { const n = (s: string) => s.trim().replace(',', '.'); const x = n(a), y = n(b), ok = (s: string) => s === '' || /^-?\d+(\.\d+)?$/.test(s); if (ok(x) && ok(y)) on.range(f.key, x || y ? `${x}..${y}` : '') } }
    }
    const value = view.filters[f.key] ?? []
    if (f.one) return { key: f.key, label: f.label, kind: 'select', value: value[0] ?? '', options: [{ value: '', label: 'All' }, ...(f.options as ReadonlyArray<readonly [string, string]>).map(([v, label]) => ({ value: v, label }))], onChange: (v) => on.pick(f.key, v ? [v] : []) }
    if (typeof f.options !== 'string') return { key: f.key, label: f.label, kind: 'multiselect', value, options: f.options.map(([v, label]) => ({ value: v, label })), onChange: (v) => on.pick(f.key, v) }
    const every = !names ? [] : f.options === 'products' ? names.products.map((p) => ({ value: p.id, label: p.name, count: p.campaigns, searchText: `${p.name} ${p.sku}` }))
      : f.options === 'portfolios' ? [{ value: 'none', label: 'No portfolio' }, ...names.portfolios.map((p) => ({ value: p.id, label: p.name, count: p.market ? adsMarketName(p.market) : undefined }))]
        : names.campaigns.map((c) => ({ value: c.id, label: c.name, count: c.market ? adsMarketName(c.market) : undefined }))
    const words = (typed[f.key] ?? '').toLowerCase(), fits = every.filter((o) => ('searchText' in o ? String(o.searchText) : o.label).toLowerCase().includes(words))
    const shown = [...every.filter((o) => value.includes(o.value)), ...fits.filter((o) => !value.includes(o.value)).slice(0, MOST)]
    return { key: f.key, label: f.label, kind: 'multiselect', searchable: true, value, options: shown, heldReason: names ? null : 'Reading the names', onChange: (v) => on.pick(f.key, v), ...(every.length > MOST ? { onSearch: (w: string) => on.type(f.key, w) } : {}) }
  }
  return { chips: FILTERS[level].chips.map(dimension), more: FILTERS[level].more.map(dimension) }
}
