import type { FilterSource } from '../source'
import { PRODUCTION_FILTERS } from './production'
import { SALES_FILTERS } from './sales'
import { SHIPPING_FILTERS } from './shipping'
import { WAREHOUSE_FILTERS } from './warehouse'

/** N33: every list with a filter bar whose choices are read, by its list key. */
const SOURCES: ReadonlyMap<string, FilterSource> = new Map([...PRODUCTION_FILTERS, ...SALES_FILTERS, ...SHIPPING_FILTERS, ...WAREHOUSE_FILTERS].map((source) => [source.spec.list, source]))

export const filterSourceOf = (list: string): FilterSource | undefined => SOURCES.get(list)
export const filterSources = (): readonly FilterSource[] => [...SOURCES.values()]
