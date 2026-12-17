import { HIDE_STATES } from '../../../inventory/issue/rules'
import { COUNT_ITEM_KINDS, STOCK_COUNT_KINDS, STOCK_COUNT_STATUSES } from '../../../inventory/counts/rules'
import { LOT_QUALITY_STATUSES } from '../../../inventory/stock/overview'
import { listFilters, PAST, rowTest, type Ask } from '../spec'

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

/**
 * Stock. `colour` is a colour's code, which several materials may share; `quality` is the lot's. The list is the stock keys of a
 * site with the reservations placed on them, so the server narrows only the parts of the key (STOCK_KEY_FIELDS: every row of a
 * material stays together, and what is reserved never changes with a filter); the rest is told on the rows (stockLineTest), in the
 * screen and in the file alike.
 */
export const STOCK_FILTERS = listFilters({
  list: 'warehouse.stock',
  fields: [
    { key: 'material', kind: 'choice' },
    { key: 'materialKind', kind: 'choice', values: COUNT_ITEM_KINDS },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'supplier', kind: 'choice' },
    { key: 'site', kind: 'choice' },
    { key: 'place', kind: 'choice' },
    { key: 'quality', kind: 'choice', values: LOT_QUALITY_STATUSES },
    { key: 'reserved', kind: 'choice', values: ['true', 'false'] },
  ],
})

export const STOCK_KEY_FIELDS = ['material', 'materialKind', 'colour', 'site'] as const satisfies readonly (typeof STOCK_FILTERS)['fields'][number]['key'][]

/** What a row of the stock says for its bar. */
export interface StockBarLine {
  readonly siteId: string
  readonly item: { readonly id: string }
  readonly materialKind?: string | null | undefined
  readonly colour: { readonly code: string } | null
  readonly location: { readonly id: string }
  readonly lot: { readonly qualityStatus: string } | null
  /** The lot's supplier. */
  readonly supplier?: { readonly id: string } | null | undefined
}

/** The bar's test of a stock row. `reserved`: something of it is reserved (null: not known, as of a past day: neither word keeps it). */
export const stockLineTest = <Line extends StockBarLine>(asks: ReadonlyMap<string, Ask>, reserved: (line: Line) => boolean | null): ((line: Line) => boolean) =>
  rowTest<typeof STOCK_FILTERS, Line>(
    STOCK_FILTERS,
    asks,
    {
      material: (line) => line.item.id,
      materialKind: (line) => line.materialKind,
      colour: (line) => line.colour?.code,
      supplier: (line) => line.supplier?.id,
      site: (line) => line.siteId,
      place: (line) => line.location.id,
      quality: (line) => line.lot?.qualityStatus,
      reserved: (line) => reserved(line)?.toString(),
    },
    '', // no day field
  )

/** Lots & traceability. `received` is the day the lot came in (opening stock without a day is in no window). */
export const LOT_FILTERS = listFilters({
  list: 'warehouse.lots',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'quality', kind: 'choice', values: LOT_QUALITY_STATUSES },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
  ],
})

/**
 * Hides, and the remnant pieces of them (the Remnants view: each piece has a state of its own, so `state` is the hides' only). Grade
 * and shade are the words on the hide; `thickness` is in millimetres; `received` is the day the hide's lot came in.
 */
export const HIDE_FILTERS = listFilters({
  list: 'warehouse.hides',
  fields: [
    { key: 'material', kind: 'choice' },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'lot', kind: 'choice' },
    { key: 'grade', kind: 'choice', codes: true },
    { key: 'shade', kind: 'choice', codes: true },
    { key: 'place', kind: 'choice' },
    { key: 'state', kind: 'choice', values: HIDE_STATES },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'thickness', kind: 'number' },
    { key: 'site', kind: 'choice' },
  ],
})
