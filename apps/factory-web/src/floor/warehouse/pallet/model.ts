import type { PalletLine } from './api'

/** A pallet as a person reads it: the hides of one leather are one row; the rest a row each. Pure. */

export interface PalletRow {
  readonly key: string
  readonly name: string
  readonly uom: string
  readonly lines: readonly PalletLine[]
  readonly hides: boolean
  readonly quantity: number
  /** Where to take it from, at the plant that sends. */
  readonly shelves: readonly string[]
}

/** What did not come, or came less: by the line of its paper. */
export type Less = Readonly<Record<string, number>>

const round = (value: number): number => Math.round(value * 10_000) / 10_000
export const nameOf = (line: Pick<PalletLine, 'name' | 'colour'>): string => [line.name, line.colour].filter(Boolean).join(' · ')

export function palletRows(lines: readonly PalletLine[]): PalletRow[] {
  const rows = new Map<string, PalletRow>()
  for (const line of lines) {
    const key = line.hide ? `hides|${nameOf(line)}|${line.uom}` : line.id
    const before = rows.get(key)
    rows.set(key, {
      key,
      name: nameOf(line),
      uom: line.uom,
      hides: line.hide,
      lines: [...(before?.lines ?? []), line],
      quantity: round((before?.quantity ?? 0) + Number(line.quantity)),
      shelves: [...new Set([...(before?.shelves ?? []), ...(line.shelf ? [line.shelf] : [])])],
    })
  }
  return [...rows.values()]
}

/** What came of a row now. */
export const cameOf = (row: PalletRow, less: Less): number => round(row.lines.reduce((sum, line) => sum + (less[line.id] ?? Number(line.quantity)), 0))
export const hidesOf = (row: PalletRow, less: Less): number => row.lines.filter((line) => (less[line.id] ?? 1) > 0).length

/** The number of one line, never more than its paper says; all of it: nothing is different. */
export function setLess(less: Less, line: PalletLine, came: number): Less {
  const { [line.id]: _, ...rest } = less
  const most = Number(line.quantity)
  return came >= most ? rest : { ...rest, [line.id]: Math.max(0, round(came)) }
}

export const nothingCame = (lines: readonly PalletLine[], less: Less): boolean => lines.every((line) => less[line.id] === 0)
export const lessBody = (less: Less): { readonly id: string; readonly came: string }[] => Object.entries(less).map(([id, came]) => ({ id, came: String(came) }))
