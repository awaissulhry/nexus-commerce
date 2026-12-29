/** Buying — the sums of the size table: split a total by what sold, how long the stock lasts, what comes on a phone. Pure. */
import { typedCents, typedWhole } from '@/lib/typed-money'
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

/** The price of one size: its own when the sizes differ, else the row's. undefined: hidden; null: not known. 0 only when it is free of charge: a stored 0 is no price. */
export const costOf = (r: SizeRow, c: SizeCell): Cents => {
  const cost = r.costPerSize ? c.unitCostCents : r.unitCostCents !== undefined || c.unitCostCents === undefined ? r.unitCostCents ?? c.unitCostCents : c.unitCostCents
  return cost === undefined ? undefined : c.freeOfCharge ? 0 : cost || null
}
/** A size with pieces and without a price: the order cannot leave. Works without the right to see prices too. */
export const needsPrice = (r: SizeRow, c: SizeCell): boolean => { if (c.quantity <= 0 || c.freeOfCharge) return false; const cost = costOf(r, c); return cost === undefined ? c.noPrice === true : cost === null }
export const rowNeedsPrice = (r: SizeRow) => r.cells.some((c) => needsPrice(r, c))
export const isFree = (r: SizeRow) => r.cells.length > 0 && r.cells.every((c) => c.freeOfCharge || !c.quantity) && r.cells.some((c) => c.freeOfCharge)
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

export const typeQuantity = (r: SizeRow, at: number, quantity: number): SizeRow => ({ ...r, totalTyped: undefined, cells: r.cells.map((c, i) => (i === at ? { ...c, quantity, typed: undefined } : c)) })
/** A total typed in "Pieces". */
export function typeTotal(r: SizeRow, total: number): SizeRow {
  const parts = splitBySold(total, r.cells.map((c) => c.sold ?? 0))
  return { ...r, totalTyped: undefined, cells: r.cells.map((c, i) => ({ ...c, quantity: parts[i], typed: undefined })) }
}
/** One price for all sizes; null: not known. Sizes a person gave away stay free, unless all of them are: then the price is meant for them. */
export const typeCost = (r: SizeRow, cents: number | null): SizeRow => {
  const all = isFree(r)
  return { ...r, unitCostCents: cents || null, costPerSize: false, costTyped: undefined, cells: r.cells.map((c) => ({ ...c, unitCostCents: cents || null, noPrice: !cents, costTyped: undefined, freeOfCharge: all ? false : c.freeOfCharge })) }
}
/** The price of one size, when the sizes differ. */
export const typeSizeCost = (r: SizeRow, at: number, cents: number | null): SizeRow => ({ ...r, costPerSize: true, unitCostCents: null, costTyped: undefined, cells: r.cells.map((c, i) => (i === at ? { ...c, unitCostCents: cents || null, noPrice: !cents, costTyped: undefined, freeOfCharge: false } : { ...c, unitCostCents: costOf({ ...r, cells: [] }, { ...c, freeOfCharge: false }) })) })

// ── what stands in a field while a person types. The text stays as typed; what cannot be read is red and holds the buttons, and
// never becomes another number ("1.200" pieces were 1200, "12,5" were 125) or the number that stood there before.
export function typeQuantityText(r: SizeRow, at: number, text: string): SizeRow {
  const n = typedWhole(text)
  return { ...r, totalTyped: undefined, cells: r.cells.map((c, i) => (i === at ? { ...c, quantity: n ?? 0, typed: text } : c)) }
}
export function typeTotalText(r: SizeRow, text: string): SizeRow {
  const n = typedWhole(text)
  return { ...(n === undefined ? r : typeTotal(r, n ?? 0)), totalTyped: text }
}
export const typeCostText = (r: SizeRow, text: string): SizeRow => ({ ...typeCost(r, typedCents(text) ?? null), costTyped: text })
export const typeSizeCostText = (r: SizeRow, at: number, text: string): SizeRow => { const next = typeSizeCost(r, at, typedCents(text) ?? null); return { ...next, cells: next.cells.map((c, i) => (i === at ? { ...c, costTyped: text } : c)) } }
const settled = (text: string | undefined, bad: boolean) => (text !== undefined && bad ? text : undefined)
const badPieces = (text: string | undefined) => text !== undefined && typedWhole(text) === undefined
const badCost = (text: string | undefined) => text !== undefined && typedCents(text) === undefined
/** A person left a field: a text that was read is shown as Nexus writes it; one that was not stays, red. */
export const settleRow = (r: SizeRow): SizeRow => ({ ...r, totalTyped: settled(r.totalTyped, badPieces(r.totalTyped)), costTyped: settled(r.costTyped, badCost(r.costTyped)), cells: r.cells.map((c) => (c.typed === undefined && c.costTyped === undefined ? c : { ...c, typed: settled(c.typed, badPieces(c.typed)), costTyped: settled(c.costTyped, badCost(c.costTyped)) })) })

/** "+12 %": the typed price against the last one, when it is more than 10 % away. null: near enough, or nothing to compare. */
export function awayFromLast(cost: Cents, last: Cents): number | null {
  if (!cost || !last) return null
  const percent = Math.round(((cost - last) / last) * 100)
  return Math.abs(cost - last) * 10 > last ? percent : null
}
/** "Free of charge", for one size (`at`) or for the whole row. Taken back: the price that stood there, else "not known". */
export const setFree = (r: SizeRow, free: boolean, at?: number): SizeRow => ({ ...r, costTyped: at === undefined ? undefined : r.costTyped, cells: r.cells.map((c, i) => (at !== undefined && i !== at ? c : { ...c, freeOfCharge: free, costTyped: undefined })) })

const nameOfRow = (r: SizeRow) => [r.name, r.colour].filter(Boolean).join(' ')
const nameOfCell = (r: SizeRow, c: SizeCell) => (r.cells.length > 1 ? `${nameOfRow(r)}, ${c.label}` : nameOfRow(r))
/** A red field: which one. Nothing is saved or sent while there is one. null: every field was read. */
export function unreadWords(rows: readonly SizeRow[]): string | null {
  for (const r of rows) {
    if (badPieces(r.totalTyped)) return `"${r.totalTyped!.trim()}" pieces of ${nameOfRow(r)}: type a whole number`
    if (badCost(r.costTyped)) return `"${r.costTyped!.trim()}" is not a price for ${nameOfRow(r)}: look at the red field`
    for (const c of r.cells) {
      if (badPieces(c.typed)) return `"${c.typed!.trim()}" pieces of ${nameOfCell(r, c)}: type a whole number`
      if (badCost(c.costTyped)) return `"${c.costTyped!.trim()}" is not a price for ${nameOfCell(r, c)}: look at the red field`
    }
  }
  return null
}
/** The first size without a price; null: every line has one, or is free of charge. */
export function noPriceWords(rows: readonly SizeRow[]): string | null {
  for (const r of rows) {
    const missing = r.cells.filter((c) => needsPrice(r, c))
    if (!missing.length) continue
    const name = missing.length === r.cells.filter((c) => c.quantity > 0).length ? nameOfRow(r) : nameOfCell(r, missing[0])
    return costOf(r, missing[0]) === undefined ? `${name} has no price yet. A person who may see prices must type it` : `Type the price of ${name} first, or mark it "Free of charge"`
  }
  return null
}

/** "Add 4 pieces": to the two sizes that sell best. */
export function addPieces(r: SizeRow, n: number): SizeRow {
  const best = r.cells.map((c, i) => [c.sold ?? 0, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 2).map(([, i]) => i)
  if (!best.length) return r
  const parts = best.length === 1 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)]
  return { ...r, cells: r.cells.map((c, i) => { const k = best.indexOf(i); return k < 0 ? c : { ...c, quantity: c.quantity + parts[k], typed: undefined } }) }
}
/** How many pieces are missing to the smallest order, at the price of the first product. */
export function piecesToMinimum(rows: readonly SizeRow[], minimum: Cents): { gapCents: number; pieces: number } | null {
  const total = totalOf(rows)
  if (minimum == null || total == null || total >= minimum) return null
  const cost = rows[0] ? rows[0].unitCostCents || rows[0].cells.find((c) => c.unitCostCents)?.unitCostCents || null : null
  return { gapCents: minimum - total, pieces: cost ? Math.ceil((minimum - total) / cost) : 0 }
}

/** How the supplier packs a size, beside the pieces a person types. null: not known, or one by one. */
export function cartonOf(c: SizeCell): { size: number; whole: boolean; words: string } | null {
  const size = c.casePack ?? 0
  if (size <= 1) return null
  const [full, rest] = [Math.floor(c.quantity / size), c.quantity % size]
  const cartons = `${full} ${full === 1 ? 'carton' : 'cartons'}`
  return { size, whole: rest === 0, words: `${size} pieces in one carton${c.quantity > 0 ? `. ${c.quantity} are ${!rest ? cartons : full ? `${cartons} and ${rest} more` : 'less than one carton'}` : ''}` }
}
/** A size with pieces, but fewer than the supplier makes at once. */
export const isUnderMinimum = (c: SizeCell) => c.quantity > 0 && !!c.minimum && c.quantity < c.minimum
export const sizesUnderMinimum = (rows: readonly SizeRow[]) => add(rows.map((r) => r.cells.filter(isUnderMinimum).length))
/** "Round up": each of these sizes to its minimum, in whole packs. */
export const roundUp = (rows: readonly SizeRow[]): SizeRow[] => rows.map((r) => (r.cells.some(isUnderMinimum) ? { ...r, cells: r.cells.map((c) => (isUnderMinimum(c) ? { ...c, quantity: c.casePack && c.casePack > 1 ? Math.ceil(c.minimum! / c.casePack) * c.casePack : c.minimum!, typed: undefined } : c)) } : r))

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
    for (const c of f.cells) { if (!c.quantity) continue; const at = mine.cells.findIndex((x) => x.productId === c.productId); if (at >= 0) mine.cells[at] = { ...mine.cells[at], quantity: c.quantity, typed: undefined }; else mine.cells.push(c) }
  }
  return next
}
