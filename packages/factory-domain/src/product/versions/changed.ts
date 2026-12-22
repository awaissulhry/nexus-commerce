import type { Words } from '../../sales/portal-ordering/rules'
import { decimalText } from '../units/units'
import type { BomLineFacts, SpecSnapshot } from './compare'

/**
 * What is different in the thing itself between two versions of a product, named: does a customer's yes to the one still count for the other?
 * Pure; the full compare, line by line with every field, is ./compare.
 *
 *   CUSTOMER   what the customer sees on a design or a sheet: a material in or out, its colour, the measures, the protectors. How much of a
 *              material is needed is the factory's.
 *   PIECE      what they held in their hands: also how much of it, and the pattern pieces.
 *
 * The way through the factory, minutes, notes, waste, suppliers and places in the list are the factory's: they never take a yes away.
 */
export type Eye = 'CUSTOMER' | 'PIECE'

const PATTERN: Words = { en: 'the pattern', it: 'il cartamodello' }
const MEASURES: Words = { en: 'the measures', it: 'le misure' }

interface Row {
  readonly name: Words
  readonly says: string
}
const said = (...parts: readonly unknown[]): string => JSON.stringify(parts)
const cells = (values: Readonly<Record<string, string>>): readonly string[] => Object.entries(values).map(([size, value]) => `${size}=${decimalText(value)}`).sort()

function materialRow(line: BomLineFacts, eye: Eye): Row {
  const colour = line.colourDependent ? line.colours.map((cell) => `${cell.colourway}:${cell.itemColour}`).sort() : line.itemColour
  const looks = [line.itemId, line.placement ?? '', line.colourwayId ?? '', colour, line.option, line.subAssembly]
  const amount = line.sizeDependent ? cells(line.sizes) : decimalText(line.qty)
  return { name: { en: line.item, it: line.item }, says: eye === 'CUSTOMER' ? said(...looks) : said(...looks, amount, line.uom, line.mtm) }
}

function rowsOf(version: SpecSnapshot, eye: Eye): readonly Row[] {
  return [
    ...version.bom.map((line) => materialRow(line, eye)),
    ...version.protectors.map((row) => ({ name: { en: row.item, it: row.item }, says: said('protector', row.pocket, row.item, row.standard, row.level, [...row.sizes].sort()) })),
    ...(version.measurements?.points ?? []).map((point) => ({ name: MEASURES, says: said('measure', point.pointId, point.uom, cells(Object.fromEntries(Object.entries(point.values).map(([size, value]) => [size, value.nominal])))) })),
    ...(eye === 'PIECE' ? version.pieces.map((piece) => ({ name: PATTERN, says: said('piece', piece.name, piece.quantity, piece.line, piece.grain, [...piece.sizes].sort()) })) : []),
  ]
}

/** The rows of one version that the other has not (as often as they stand there). */
function onlyIn(rows: readonly Row[], others: readonly Row[]): readonly Row[] {
  const left = others.map((row) => row.says)
  return rows.filter((row) => {
    const at = left.indexOf(row.says)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}

/** What is different, each once; empty: for this eye it is the same product. */
export function thingsChanged(before: SpecSnapshot, after: SpecSnapshot, eye: Eye): readonly Words[] {
  const [was, now] = [rowsOf(before, eye), rowsOf(after, eye)]
  const names = [...onlyIn(now, was), ...onlyIn(was, now)].map((row) => row.name)
  return names.filter((name, index) => names.findIndex((other) => other.en === name.en) === index)
}
