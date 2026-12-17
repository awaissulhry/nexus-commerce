import { OPEN_STATUSES, SALES_ORDER_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { SALES_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import type { OrderPriorityLevel, OrderStatus } from '../api'
import { addressBar, valuesIn, withoutField } from '../../../../list-frame/filters/model'
import { boardLanes, withoutExtra, type ExtraTerms, type RowView } from '../model'

/**
 * N33 — the filter bar of the Orders sheet (Made to measure › Orders, a customer's Work tab) and its older address terms: one customer
 * (`?party=`), one label (`?brand=`), one priority (`?priority=`) stay their own terms, one state is its rows view (`?status=`); several
 * values, the product, the site, the days and the net amount are the bar's own (`?f=`). Pure.
 */

const STATUSES: readonly string[] = SALES_ORDER_STATUSES
/** The states an open or a late order never has. */
const NOT_OPEN = STATUSES.filter((status) => !(OPEN_STATUSES as readonly string[]).includes(status))

/** What the bar reads of the sheet's address. */
export interface SheetFilters {
  readonly f: string
  readonly rows: RowView
  readonly party: string | null
  readonly brand: string | null
  readonly priority: string | null
  /** A state beside another rows view (a door of the totals: late AND in production). */
  readonly status: string | null
}

/** `home`: the rows view the sheet opens with (Open orders; a customer's Work tab: All orders). */
export const sheetBar = (home: RowView) =>
  addressBar<typeof SALES_ORDER_FILTERS, SheetFilters>(SALES_ORDER_FILTERS, {
    single: { customer: 'party', brand: 'brand', priority: 'priority' },
    views: { key: 'rows', field: 'status', states: Object.fromEntries(STATUSES.map((status) => [status, status])), all: 'all', base: home, excludes: { open: NOT_OPEN, late: NOT_OPEN } },
    older: { status: (address) => address.status ?? (STATUSES.includes(address.rows) ? address.rows : null) },
    cleared: { status: null },
  })

/** The sheet's door terms with the bar's two (a priority, a state beside the rows view) as the bar leaves them. */
export function extraOf(extra: ExtraTerms, next: Pick<SheetFilters, 'priority' | 'status'>): ExtraTerms {
  const rest = withoutExtra(withoutExtra(extra, 'priority'), 'status')
  return { ...rest, ...(next.priority ? { priority: next.priority as OrderPriorityLevel } : {}), ...(next.status ? { status: next.status as OrderStatus } : {}) }
}

/** A rows view picked (a tile, Views, a phase): the bar's state goes, as two states at once show no order. */
export const rowsPicked = (rows: RowView, f: string, extra: ExtraTerms): { rows: RowView; f: string; extra: ExtraTerms } => ({ rows, f: withoutField(f, 'status'), extra: withoutExtra(extra, 'status') })

/** The states the bar's own term picks (several; one is the rows view). */
export const statesIn = (f: string): readonly string[] => valuesIn(SALES_ORDER_FILTERS, f, 'status')

/** The board's lanes under the rows view and the bar's states. */
export const lanesShown = (rows: RowView, f: string) => boardLanes(rows).filter((lane) => statesIn(f).length === 0 || statesIn(f).includes(lane))
