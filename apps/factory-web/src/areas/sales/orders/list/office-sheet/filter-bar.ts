import { ORDER_SHEET_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { addressBar } from '../../../../../list-frame/filters/model'
import { SHEET_FILTERS, type SheetFilter } from './api'

/**
 * N33 — the filter bar of Sales › Orders (the Sheet and the List) and its older address terms: one customer (`?party=`) and one state (the
 * tab, `?life=`) stay their own terms; several values and every other field are the bar's own (`?f=`). Pure.
 */
export interface SheetAddress {
  readonly f: string
  readonly life: SheetFilter
  readonly party: string | null
}

const TABS = SHEET_FILTERS.filter((id) => id !== 'all')

export const officeBar = addressBar<typeof ORDER_SHEET_FILTERS, SheetAddress>(ORDER_SHEET_FILTERS, {
  single: { customer: 'party' },
  views: { key: 'life', field: 'status', states: Object.fromEntries(TABS.map((id) => [id, id])), all: 'all', base: 'all' },
})
