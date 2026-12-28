/**
 * Stock › Valuation › "Nexus says / the layers say", in words and numbers. Framework-free: the tests import it.
 *
 *   checkRows(answer)     one row per product whose cost layers hold another number of pieces than its shelves
 *   differenceWords(row)  "100 too many" / "3 missing"
 *   tickedSums(rows)      what putting the ticked rows right changes: pieces, and euro old → new
 *   askOf(row)            what goes to the server: the numbers the person saw (it refuses a product that moved since)
 *   outcomeOf(results)    how many were put right, which were not and why, and the steps an Undo takes back
 *
 * The number of pieces on the shelf never changes here: only what the pieces cost.
 */

export interface ApiCheckRow {
  productId: string; sku: string; name: string; deleted: boolean
  shelf: number; way: number; layers: number; difference: number
  layersValueCents: number; afterValueCents: number; withoutCost: boolean
}
export interface CheckAnswer { rows: ApiCheckRow[]; agreeing: number }
export interface CheckRow extends ApiCheckRow { id: string }

/** One press takes at most this many (the server refuses more). */
export const MATCH_MAX = 200

const n = (v: number) => v.toLocaleString('en-GB')
export const pieces = (v: number) => `${n(v)} ${v === 1 ? 'piece' : 'pieces'}`

export const checkRows = (answer: CheckAnswer | null | undefined): CheckRow[] | null => (answer ? answer.rows.map((r) => ({ ...r, id: r.productId })) : null)

/** What Nexus says: on the shelves and between two of them. */
export const nexusSays = (r: Pick<ApiCheckRow, 'shelf' | 'way'>): number => r.shelf + r.way
export const differenceWords = (r: Pick<ApiCheckRow, 'difference'>): string => (r.difference > 0 ? `${n(r.difference)} too many` : `${n(-r.difference)} missing`)

export interface TickedSums { products: number; tooMany: number; missing: number; fromCents: number; toCents: number; withoutCost: number }
export function tickedSums(rows: readonly ApiCheckRow[]): TickedSums {
  const out: TickedSums = { products: rows.length, tooMany: 0, missing: 0, fromCents: 0, toCents: 0, withoutCost: 0 }
  for (const r of rows) {
    if (r.difference > 0) out.tooMany += r.difference
    else out.missing -= r.difference
    out.fromCents += r.layersValueCents
    out.toCents += r.afterValueCents
    if (r.withoutCost) out.withoutCost += 1
  }
  return out
}

export interface MatchAsk { productId: string; shelf: number; way: number; layers: number }
export const askOf = ({ productId, shelf, way, layers }: ApiCheckRow): MatchAsk => ({ productId, shelf, way, layers })

export type MatchResult = { productId: string; ok: true; repairId: string } | { productId: string; ok: false; code: string; error: string }
export interface Outcome { words: string; tone: 'success' | 'warning' | 'danger'; refused: string[]; repairIds: string[] }

/** The answer of a press, each product by itself. `asked`: the rows as they were ticked, for their SKUs. */
export function outcomeOf(results: readonly MatchResult[], asked: readonly ApiCheckRow[]): Outcome {
  const sku = new Map(asked.map((r) => [r.productId, r.sku] as const))
  const repairIds = results.flatMap((r) => (r.ok ? [r.repairId] : []))
  const refused = results.flatMap((r) => (r.ok ? [] : [`${sku.get(r.productId) ?? 'A product'}: ${r.error}`]))
  const done = `${n(repairIds.length)} ${repairIds.length === 1 ? 'product' : 'products'} put right`
  return {
    words: refused.length === 0 ? done : repairIds.length === 0 ? 'Nothing was put right' : `${done} · ${n(refused.length)} not`,
    tone: refused.length === 0 ? 'success' : repairIds.length === 0 ? 'danger' : 'warning', refused, repairIds,
  }
}
