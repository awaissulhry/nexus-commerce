import type { SheetFilter, SheetRowRead, SheetTiles } from '../../../sales/orders/list/office-sheet/api'
import { TILES } from '../../../sales/orders/list/office-sheet/map'
import { departmentNoOf } from '../../../../lib/orders-sheet/rows'

/**
 * owb-of4 step 2 — Today re-faced (design § 5zk, § 5zl: "the same counter tile as Orders and Today"), pure: the six tiles of the
 * orders sheet (Incoming · Waiting for the print · In production · Problems · Late · Ready to ship), each a door to the sheet's own
 * filter; "The factory now" — the pieces of the orders in production, department by department (their stage); "Last changes" — the
 * orders changed last (the sheet read is newest change first). Every number is a read's own; a read that did not answer is one quiet
 * line, never a made-up number.
 */

export const TODAY_NS = 'today'

/** The sheet's address with its filter (`/sales/orders?life=…`; All is the sheet itself). */
export const sheetHrefOf = (prefix: string, filter: SheetFilter): string => `${prefix}/sales/orders${filter === 'all' ? '' : `?life=${filter}`}`

/** The six tiles as Today draws them: the sheet's own tiles and doors (one map, `office-sheet/map.ts` TILES). */
export function todayTilesOf(tiles: SheetTiles, prefix: string): Array<{ readonly id: keyof SheetTiles; readonly count: number; readonly tone: (typeof TILES)[number]['tone']; readonly href: string; readonly filter: SheetFilter }> {
  return TILES.map((tile) => ({ id: tile.id, count: tiles[tile.id], tone: tile.tone, filter: tile.filter, href: sheetHrefOf(prefix, tile.filter) }))
}

/** "The factory now": the pieces of the orders in production in each fixed department (by the order's stage); null: none in production. */
export function piecesByDepartmentOf(rows: readonly SheetRowRead[]): ReadonlyMap<number, number> | null {
  const out = new Map<number, number>()
  for (const row of rows) {
    const no = departmentNoOf(row)
    if (no === null) continue
    out.set(no, (out.get(no) ?? 0) + row.pieces)
  }
  return out.size > 0 ? out : null
}

/** "Last changes": the orders changed last, newest first (the read's own order), at most `count`. */
export const lastChangedOf = (rows: readonly SheetRowRead[], count = 5): readonly SheetRowRead[] => rows.slice(0, count)

/** The page of a row: an order's own page; a draft or a sent order today's office page (L3). */
export const rowHrefOf = (prefix: string, row: Pick<SheetRowRead, 'kind' | 'id'>): string => (row.kind === 'REQUEST' ? `${prefix}/sales/orders/new?draft=${encodeURIComponent(row.id)}` : `${prefix}/sales/orders/${encodeURIComponent(row.id)}`)

// ---- owb-of-lm1 (LOOK MATCH, prototype office.js officeToday): "Needs you" — the orders' next acts, in the prototype's order ----------

export type NeedKind = 'confirm' | 'print' | 'problem' | 'ship' | 'labelHere' | 'labelWaits'
export interface Need {
  readonly kind: NeedKind
  readonly row: SheetRowRead
  /** problem: how many problems the floor reported on the order. */
  readonly problems?: number
}
const NEED_RANK: Readonly<Record<NeedKind, number>> = { confirm: 0, print: 1, problem: 2, ship: 3, labelHere: 4, labelWaits: 4 }
/** Its tone (the prototype's: blue · violet · red · emerald · slate). */
export const NEED_TONE = { confirm: 'blue', print: 'violet', problem: 'red', ship: 'emerald', labelHere: 'slate', labelWaits: 'slate' } as const

/**
 * What waits for the office, order by order: a Sent order → Confirm the order · a confirmed order before the print → Print and start
 * the work · problems on the floor → a problem · ready → Choose how to ship · at our warehouse → the label is here / waits for the
 * customer's label. Sorted as the prototype lists them (all to confirm, then all to print, …), the read's order inside.
 */
export function needsOf(rows: readonly SheetRowRead[]): readonly Need[] {
  const out: Need[] = []
  for (const row of rows) {
    if (row.life === 'SENT') out.push({ kind: 'confirm', row })
    else if (row.life === 'CONFIRMED') out.push({ kind: 'print', row })
    else if (row.life === 'READY_TO_SHIP') out.push({ kind: 'ship', row })
    else if (row.life === 'AT_OUR_WAREHOUSE') out.push({ kind: row.news.label === 'RECEIVED' ? 'labelHere' : 'labelWaits', row })
    if (row.news.problems > 0) out.push({ kind: 'problem', row, problems: row.news.problems })
  }
  return out.map((need, index) => ({ need, index })).sort((a, b) => NEED_RANK[a.need.kind] - NEED_RANK[b.need.kind] || a.index - b.index).map(({ need }) => need)
}

/** "The factory now": every basket by department (the board's columns), in the departments' order; the order of each basket's picture. */
export function basketsByDepartmentOf(columns: readonly { readonly department: { readonly number: number }; readonly baskets: readonly { readonly bundleId: string; readonly salesOrderId?: string | null }[] }[]): ReadonlyMap<number, readonly { readonly bundleId: string; readonly salesOrderId: string | null }[]> {
  const out = new Map<number, { bundleId: string; salesOrderId: string | null }[]>()
  for (const column of columns) out.set(column.department.number, [...(out.get(column.department.number) ?? []), ...column.baskets.map((basket) => ({ bundleId: basket.bundleId, salesOrderId: basket.salesOrderId ?? null }))])
  return out
}

/** "Last changes": the logs of the orders changed last, merged, newest first, at most `count` rows. */
export function mergedChangesOf<R extends { readonly at: string }>(pages: readonly (readonly R[])[], count = 7): readonly R[] {
  return pages.flat().sort((a, b) => b.at.localeCompare(a.at)).slice(0, count)
}

// ---- owb-of-lm11 (lead 88 YES: Today = the prototype's parts ONLY) ---------------------------------------------------------------------

/** Today's own list opens only by its deep links: an alert's review (`?open=`), a kind (`?kind=`), a tile (`?tile=`). */
export const TODAY_LIST_TERMS = ['open', 'kind', 'tile'] as const
export const showsTodayList = (search: { get(name: string): string | null }): boolean => TODAY_LIST_TERMS.some((term) => search.get(term) !== null)

/** A row that needs the person (approval, alert, task, mention) as a "Needs you" card: its tone by its severity (high red, else yellow / slate). */
export const rowToneOf = (severity: 'HIGH' | 'MEDIUM' | 'LOW'): 'red' | 'yellow' | 'slate' => (severity === 'HIGH' ? 'red' : severity === 'MEDIUM' ? 'yellow' : 'slate')
