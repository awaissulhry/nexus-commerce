import { HIDE_STATES } from '../../../inventory/issue/rules'
import { COUNT_ITEM_KINDS, STOCK_COUNT_KINDS, STOCK_COUNT_STATUSES } from '../../../inventory/counts/rules'
import { STOCK_MOVE_REASONS } from '../../../inventory/ledger/moves'
import { LOCATION_KIND_PROFILES } from '../../../inventory/locations-depth/kinds'
import { LOCATION_KINDS, type LocationKind } from '../../../inventory/locations/rules'
import { INVENTORY_STOCK_VIEW } from '../../../inventory/permissions'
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

/**
 * Movements. No person (who posted a move is never a filter: Owner rule W1). `place`: into it or out of it; `date` is the day the
 * move happened; `reversed`: reversed or reversing (yes), or neither; `dated`: it counts in the books on another day than it
 * happened (back), or not (same).
 */
export const MOVE_FILTERS = listFilters({
  list: 'warehouse.moves',
  fields: [
    { key: 'material', kind: 'choice' },
    { key: 'lot', kind: 'choice' },
    { key: 'place', kind: 'choice' },
    { key: 'reason', kind: 'choice', values: STOCK_MOVE_REASONS },
    { key: 'date', kind: 'day', words: PAST },
    { key: 'note', kind: 'choice', values: ['with', 'without'] },
    { key: 'reversed', kind: 'choice', values: ['yes', 'no'] },
    { key: 'dated', kind: 'choice', values: ['back', 'same'] },
    { key: 'site', kind: 'choice' },
  ],
})

/** What the tiles above the moves pick themselves (adjustments of 7 days, reversals …): they count under every other field. */
export const MOVE_TILE_FIELDS = ['reason', 'date', 'note', 'reversed'] as const satisfies readonly (typeof MOVE_FILTERS)['fields'][number]['key'][]

/**
 * Locations: one site's places, the whole tree. `status` is the three words of its column (a blocked place is an active one whose
 * block still holds); `stock`: something lies in it, or it is empty (only for a person who sees stock); `label`: it has a bin label's
 * code, none yet, or is of a kind that carries none. The site is not a field: the page always shows the tree of one site.
 */
export const LOCATION_FILTERS = listFilters({
  list: 'warehouse.locations',
  fields: [
    { key: 'kind', kind: 'choice', values: LOCATION_KINDS },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'BLOCKED', 'ARCHIVED'] },
    { key: 'stock', kind: 'choice', values: ['some', 'empty'], needs: [INVENTORY_STOCK_VIEW] },
    { key: 'label', kind: 'choice', values: ['yes', 'none', 'never'] },
  ],
})

/** What a place says for its bar. */
export interface PlaceBarLine {
  readonly kind: LocationKind
  readonly status: string
  readonly block?: { readonly holds: boolean } | null | undefined
  readonly labelCode?: string | null | undefined
}

export const placeStatusWord = (place: Pick<PlaceBarLine, 'status' | 'block'>): 'ACTIVE' | 'BLOCKED' | 'ARCHIVED' => (place.status === 'ARCHIVED' ? 'ARCHIVED' : place.block?.holds ? 'BLOCKED' : 'ACTIVE')
const placeLabelWord = (place: PlaceBarLine): 'yes' | 'none' | 'never' => (place.labelCode ? 'yes' : place.status === 'ACTIVE' && !LOCATION_KIND_PROFILES[place.kind].labelled ? 'never' : 'none')

/** The bar's test of a place, for the screen and the file alike. `holds`: something lies in it (null: not known, so neither word keeps it). */
export const placeTest = <Row>(asks: ReadonlyMap<string, Ask>, place: (row: Row) => PlaceBarLine, holds: (row: Row) => boolean | null): ((row: Row) => boolean) =>
  rowTest<typeof LOCATION_FILTERS, Row>(
    LOCATION_FILTERS,
    asks,
    {
      kind: (row) => place(row).kind,
      status: (row) => placeStatusWord(place(row)),
      stock: (row) => {
        const some = holds(row)
        return some === null ? null : some ? 'some' : 'empty'
      },
      label: (row) => placeLabelWord(place(row)),
    },
    '', // no day field
  )
