/** The four lists of the shared filter (portfolio, campaign, ad group, product) as chips of a list. */
import type { FilterDimension } from '@/design-system/patterns'
import { scopeDimensions, type ScopeKey } from '../../_shared/scopeFilter/scopeFilterModel'
import type { ScopeFilter } from '../../_shared/scopeFilter/useScopeFilter'

export function scopeDims(f: ScopeFilter): Record<ScopeKey, FilterDimension> {
  return Object.fromEntries(scopeDimensions(f.picks, f.index, f.state, f.error).map((d) => [d.key, {
    key: d.key, label: d.label, kind: 'multiselect', options: d.options, value: d.value, onChange: (next: string[]) => f.set(d.key, next), placeholder: d.placeholder, searchable: true, heldReason: d.heldReason,
  } satisfies FilterDimension])) as unknown as Record<ScopeKey, FilterDimension>
}
