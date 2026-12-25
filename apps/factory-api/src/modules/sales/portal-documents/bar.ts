import type { Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { PORTAL_DOCUMENTS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'
import { codeChoice, type FilterChoice } from '../../../platform/list-filters/source'
import type { LibraryEntry, OrderRef } from './library'

/**
 * N33 — the filter bar of the customer's document library (GET /portal/customer-documents?f=). The library is read whole and walled
 * in code (readLibrary: the content wall, the papers a brand may not see, the priced files, the drafts; visibleEntries: the groups of
 * the role), so the bar keeps its entries here, after every wall and before the chips, the count and the page: a chip never counts a
 * document the list does not show. Its choices come from the same entries only; an order is named by the customer's own number and
 * PO, never the office's.
 */

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const documentsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_DOCUMENTS_FILTERS, term)

type BarEntry = Pick<LibraryEntry, 'kind' | 'orderIds' | 'style' | 'date' | 'language' | 'isNew' | 'expiresOn'>

/** The test of an entry: true when it meets every ask. A document past its "valid until" is late (no longer valid). */
export const entryKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate, /** The company's clock: the day its papers say. */ zone: string): ((entry: BarEntry) => boolean) =>
  rowTest(
    PORTAL_DOCUMENTS_FILTERS,
    asks,
    {
      kind: (entry) => entry.kind,
      order: (entry) => entry.orderIds,
      product: (entry) => entry.style?.id ?? null,
      issued: (entry) => businessDate(entry.date, zone),
      language: (entry) => entry.language,
      new: (entry) => (entry.isNew ? 'yes' : null),
      expires: (entry) => ({ day: entry.expiresOn, open: true }),
    },
    today,
  )

/** An order as its customer names it: its own number and its PO ("#12 · PO-77"), never the office's series. */
export const orderLabelOf = (order: Pick<OrderRef, 'yourNumber' | 'customerRef'>): string =>
  [customerRefOf('ORDER', order.yourNumber?.seq ?? null), order.customerRef?.trim() || null].filter((part) => part !== null).join(' · ') || '—'

export interface DocumentChoiceFacts {
  readonly kinds: readonly FilterChoice[]
  readonly orders: readonly FilterChoice[]
  readonly products: readonly FilterChoice[]
  readonly languages: readonly FilterChoice[]
}

const byLabel = (a: FilterChoice, b: FilterChoice): number => a.label.localeCompare(b.label)

/** The values of the entries this person sees: the kinds, the orders (also the ones a shared shipment carries), the products, the languages. */
export function documentChoicesOf(entries: readonly LibraryEntry[], orders: ReadonlyMap<string, OrderRef>): DocumentChoiceFacts {
  const kinds = [...new Set(entries.map((entry) => entry.kind))]
  const orderIds = [...new Set(entries.flatMap((entry) => entry.orderIds))].filter((id) => orders.has(id))
  const styles = new Map(entries.flatMap((entry) => (entry.style ? [[entry.style.id, `${entry.style.code} · ${entry.style.name}`] as const] : [])))
  const languages = [...new Set(entries.flatMap((entry) => (entry.language ? [entry.language] : [])))]
  return {
    kinds: kinds.map((kind) => ({ value: kind, label: kind })).sort(byLabel),
    orders: orderIds.map((id) => ({ value: id, label: orderLabelOf(orders.get(id)!) })).sort(byLabel),
    products: [...styles].map(([value, label]) => ({ value, label })).sort(byLabel),
    languages: languages.map((code) => codeChoice('language', code)).sort(byLabel),
  }
}
