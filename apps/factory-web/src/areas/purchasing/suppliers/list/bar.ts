import { SUPPLIER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { withAsk } from '@nexus/factory-domain/views/filters/spec'
import { addressBar, listFilter, termOfAddress, valuesIn } from '../../../../list-frame/filters/model'
import type { PartyAddress, SideBar } from '../../../parties/_shared/model'

/**
 * N33: the suppliers' filter bar and the address. A view of one status shows as the bar's status (and one status is that view); the older
 * `?kind=` and `?taxMode=` read into the bar. Suppliers, Subcontractors and Carriers filter beside it.
 */
export const SUPPLIERS_BAR = addressBar<typeof SUPPLIER_FILTERS, PartyAddress>(SUPPLIER_FILTERS, {
  views: { key: 'view', field: 'status', states: { active: 'ACTIVE', prospects: 'PROSPECT', blocked: 'BLOCKED', archived: 'ARCHIVED' }, all: 'all', base: 'open' },
  older: { kind: (address) => address.kind, taxMode: (address) => address.taxMode },
  cleared: { kind: null, taxMode: null },
})

type Words = Readonly<Record<'status' | 'supplierKind' | 'documents' | 'kind' | 'taxMode', (value: string) => string>>
export const suppliersBar = (words: Words): SideBar => ({
  term: SUPPLIERS_BAR.term,
  change: SUPPLIERS_BAR.change,
  view: SUPPLIERS_BAR.view,
  counts: SUPPLIERS_BAR.counts,
  filter: (term, onTerm) => listFilter(SUPPLIER_FILTERS, { term, onTerm, words }),
})

/** The tile "Documents expiring in 30 days": its pick put into the bar, or taken out again. */
export const expiringTerm = (term: string, on = true): string => withAsk(term, 'documents', on ? { kind: 'choice', values: ['EXPIRING'] } : null)
export const onlyExpiring = (term: string): boolean => valuesIn(SUPPLIER_FILTERS, term, 'documents').join() === 'EXPIRING'

/** The older `?docs=expiring` as the address says it now. */
export function withExpiring(params: URLSearchParams): string {
  const next = new URLSearchParams(params.toString())
  next.delete('docs')
  next.set('f', expiringTerm(termOfAddress(params)))
  return `?${next.toString()}`
}
