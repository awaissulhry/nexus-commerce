import { STOCK_COUNT_KINDS, STOCK_COUNT_STATUSES } from '../../../inventory/counts/rules'
import { listFilters, PAST } from '../spec'

/** N33 — the filter bars of the Warehouse. */

/** Stock counts. No person (who counted is never a filter: Owner rule W1). */
export const COUNT_FILTERS = listFilters({
  list: 'warehouse.counts',
  fields: [
    { key: 'status', kind: 'choice', values: STOCK_COUNT_STATUSES },
    { key: 'kind', kind: 'choice', values: STOCK_COUNT_KINDS },
    { key: 'site', kind: 'choice' },
    { key: 'place', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'started', kind: 'day', words: PAST },
  ],
})
