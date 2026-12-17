import type { FilterSource } from '../source'
import { ADMIN_FILTERS } from './admin'
import { COMPLIANCE_FILTERS } from './compliance'
import { FINANCE_FILTERS } from './finance'
import { HOME_FILTERS } from './home'
import { PEOPLE_FILTERS } from './people'
import { PLANNING_FILTERS } from './planning'
import { PLANT_FILTERS } from './plant'
import { PRODUCTION_FILTERS } from './production'
import { PRODUCTS_FILTERS } from './products'
import { PURCHASING_FILTERS } from './purchasing'
import { QUALITY_FILTERS } from './quality'
import { SALES_FILTERS } from './sales'
import { SHIPPING_FILTERS } from './shipping'
import { WAREHOUSE_FILTERS } from './warehouse'

/** N33: every list with a filter bar whose choices are read, by its list key. */
const SOURCES: ReadonlyMap<string, FilterSource> = new Map(
  [...ADMIN_FILTERS, ...COMPLIANCE_FILTERS, ...FINANCE_FILTERS, ...HOME_FILTERS, ...PEOPLE_FILTERS, ...PLANNING_FILTERS, ...PLANT_FILTERS, ...PRODUCTION_FILTERS, ...PRODUCTS_FILTERS, ...PURCHASING_FILTERS, ...QUALITY_FILTERS, ...SALES_FILTERS, ...SHIPPING_FILTERS, ...WAREHOUSE_FILTERS].map((source) => [source.spec.list, source]),
)

export const filterSourceOf = (list: string): FilterSource | undefined => SOURCES.get(list)
export const filterSources = (): readonly FilterSource[] => [...SOURCES.values()]
