import type { DockReturn } from '../../tasks/returns-in/api'
import type { HereBody } from './api'

/** What of a return still comes, and what of it came: the numbers stand there, only what is different is said. Pure. */

export interface ReturnRow {
  readonly id: string
  readonly name: string
  readonly size: string | null
  readonly expected: number
  /** Why the customer sends it back, in their words: two pieces of one size are told apart by it. */
  readonly said: { readonly words: DockReturn['lines'][number]['reason']; readonly note: string | null }
}
export type Counts = Readonly<Record<string, number>>

export const waitedFor = (dock: DockReturn): ReturnRow[] =>
  dock.lines.filter((line) => line.expected > 0).map((line) => ({ id: line.id, name: line.description ?? line.style?.name ?? '', size: line.size, expected: line.expected, said: { words: line.reason, note: line.reasonNote?.trim() || null } }))
/** What the customer said of a row: why; their own words too where another row is of the same thing (else nobody knows which is which). */
export function saidOf(row: ReturnRow, rows: readonly ReturnRow[], locale: string): string | null {
  const { words, note } = row.said
  const why = words ? (locale === 'it' ? words.labelIt : (words.labelI18n?.[locale] ?? words.labelEn)) : null
  const twin = rows.some((other) => other.id !== row.id && other.name === row.name && other.size === row.size)
  return [why, twin && note ? `“${note}”` : null].filter(Boolean).join(': ') || null
}
export const countOf = (row: ReturnRow, counts: Counts): number => counts[row.id] ?? row.expected
export const piecesOf = (rows: readonly ReturnRow[], counts: Counts): number => rows.reduce((sum, row) => sum + countOf(row, counts), 0)
/** Never below nothing, never more than still comes; the whole number again: nothing is different. */
export function setCount(counts: Counts, row: ReturnRow, count: number): Counts {
  const { [row.id]: _, ...rest } = counts
  const now = Math.min(row.expected, Math.max(0, count))
  return now === row.expected ? rest : { ...rest, [row.id]: now }
}
export const hereBody = (dock: DockReturn, counts: Counts, boxes: number, damaged: boolean): HereBody => ({
  version: dock.version,
  parcels: boxes,
  parcelCondition: damaged ? 'DAMAGED' : 'INTACT',
  lines: waitedFor(dock).flatMap((row) => (countOf(row, counts) > 0 ? [{ lineId: row.id, quantity: countOf(row, counts) }] : [])),
})
