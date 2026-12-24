/** Buying — the sums of the size table: split a total by what sold, how long the stock lasts, what comes on a phone. Pure. */
import type { Cents, SizeCell, SizeRow } from './types'

/** A size that is empty in fewer days than this after the order is coloured. */
export const SHORT_DAYS = 30
const add = (a: readonly number[]) => a.reduce((x, y) => x + y, 0)

/** Whole pieces that add up to the total; the rest goes to the biggest parts. Nothing sold: evenly. */
export function splitBySold(total: number, sold: readonly number[]): number[] {
  if (!sold.length) return []
  const all = add(sold.map((s) => Math.max(0, s)))
  const parts = sold.map((s) => (all > 0 ? (Math.max(0, s) / all) * total : total / sold.length))
  const out = parts.map(Math.floor)
  let left = Math.round(total) - add(out)
  for (const [, i] of parts.map((p, i) => [p - Math.floor(p), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])) { if (left-- <= 0) break; out[i] += 1 }
  return out
}
/** Days until it is empty; null: nothing sells, so nobody can say. */
export const daysOf = (have: number, sold: number): number | null => (sold > 0 ? Math.floor((Math.max(0, have) / sold) * 30) : null)
const have = (c: SizeCell) => Math.max(0, c.here ?? 0) + (c.toFba ?? 0) + (c.way ?? 0)

export const cellDays = (c: SizeCell) => daysOf(have(c) + c.quantity, c.sold ?? 0)
export const isShort = (c: SizeCell) => { const d = cellDays(c); return d != null && d < SHORT_DAYS }
export const rowDays = (r: SizeRow) => daysOf(add(r.cells.map((c) => have(c) + c.quantity)), add(r.cells.map((c) => c.sold ?? 0)))
export const rowPieces = (r: Pick<SizeRow, 'cells'>) => add(r.cells.map((c) => c.quantity))

/** The price of one size: its own when the sizes differ, else the row's. undefined: hidden; null: not known. */
export const costOf = (r: SizeRow, c: SizeCell): Cents => (r.costPerSize ? c.unitCostCents : r.unitCostCents !== undefined || c.unitCostCents === undefined ? r.unitCostCents ?? c.unitCostCents : c.unitCostCents)
/** undefined: an amount is hidden; null: the price of a size with pieces is not known. */
export function rowTotal(r: SizeRow): Cents {
  let sum = 0
  for (const c of r.cells) {
    const cost = costOf(r, c)
    if (cost === undefined) return undefined
    if (cost === null) { if (c.quantity > 0) return null; continue }
    sum += cost * c.quantity
  }
  return sum
}
export function totalOf(rows: readonly SizeRow[]): Cents {
  let sum = 0
  for (const r of rows) { const t = rowTotal(r); if (t === undefined) return undefined; if (t === null) return null; sum += t }
  return sum
}
export const piecesOf = (rows: readonly SizeRow[]) => add(rows.map(rowPieces))

export const typeQuantity = (r: SizeRow, at: number, quantity: number): SizeRow => ({ ...r, cells: r.cells.map((c, i) => (i === at ? { ...c, quantity } : c)) })
/** A total typed in "Pieces". */
export function typeTotal(r: SizeRow, total: number): SizeRow {
  const parts = splitBySold(total, r.cells.map((c) => c.sold ?? 0))
  return { ...r, cells: r.cells.map((c, i) => ({ ...c, quantity: parts[i] })) }
}
/** One price for all sizes. */
export const typeCost = (r: SizeRow, cents: number): SizeRow => ({ ...r, unitCostCents: cents, costPerSize: false, cells: r.cells.map((c) => ({ ...c, unitCostCents: cents })) })
/** The price of one size, when the sizes differ. */
export const typeSizeCost = (r: SizeRow, at: number, cents: number): SizeRow => ({ ...r, costPerSize: true, unitCostCents: null, cells: r.cells.map((c, i) => (i === at ? { ...c, unitCostCents: cents } : c)) })

/** "Add 4 pieces": to the two sizes that sell best. */
export function addPieces(r: SizeRow, n: number): SizeRow {
  const best = r.cells.map((c, i) => [c.sold ?? 0, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 2).map(([, i]) => i)
  if (!best.length) return r
  const parts = best.length === 1 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)]
  return { ...r, cells: r.cells.map((c, i) => { const k = best.indexOf(i); return k < 0 ? c : { ...c, quantity: c.quantity + parts[k] } }) }
}
/** How many pieces are missing to the smallest order, at the price of the first product. */
export function piecesToMinimum(rows: readonly SizeRow[], minimum: Cents): { gapCents: number; pieces: number } | null {
  const total = totalOf(rows)
  if (minimum == null || total == null || total >= minimum) return null
  const cost = rows[0] ? rows[0].unitCostCents ?? rows[0].cells.find((c) => c.unitCostCents)?.unitCostCents ?? null : null
  return { gapCents: minimum - total, pieces: cost ? Math.ceil((minimum - total) / cost) : 0 }
}

/** A size with pieces, but fewer than the supplier makes at once. */
export const isUnderMinimum = (c: SizeCell) => c.quantity > 0 && !!c.minimum && c.quantity < c.minimum
export const sizesUnderMinimum = (rows: readonly SizeRow[]) => add(rows.map((r) => r.cells.filter(isUnderMinimum).length))
/** "Round up": each of these sizes to its minimum, in whole packs. */
export const roundUp = (rows: readonly SizeRow[]): SizeRow[] => rows.map((r) => (r.cells.some(isUnderMinimum) ? { ...r, cells: r.cells.map((c) => (isUnderMinimum(c) ? { ...c, quantity: c.casePack && c.casePack > 1 ? Math.ceil(c.minimum! / c.casePack) * c.casePack : c.minimum! } : c)) } : r))

/** Products with the same sizes stand under one head. */
export function sizeGroups(rows: readonly SizeRow[]): Array<{ labels: string[]; rows: Array<{ row: SizeRow; at: number }> }> {
  const out: Array<{ labels: string[]; rows: Array<{ row: SizeRow; at: number }> }> = []
  rows.forEach((row, at) => {
    const labels = row.cells.map((c) => c.label)
    const same = out.find((g) => g.labels.join('\n') === labels.join('\n'))
    if (same) same.rows.push({ row, at }); else out.push({ labels, rows: [{ row, at }] })
  })
  return out
}
/** Lines from a file go into the table: a row that is there gets the pieces, a new one comes under it. */
export function putInto(rows: readonly SizeRow[], from: readonly SizeRow[]): SizeRow[] {
  const next = rows.map((r) => ({ ...r, cells: [...r.cells] }))
  for (const f of from) {
    const mine = next.find((r) => r.key === f.key)
    if (!mine) { next.push(f); continue }
    for (const c of f.cells) { if (!c.quantity) continue; const at = mine.cells.findIndex((x) => x.productId === c.productId); if (at >= 0) mine.cells[at] = { ...mine.cells[at], quantity: c.quantity }; else mine.cells.push(c) }
  }
  return next
}
