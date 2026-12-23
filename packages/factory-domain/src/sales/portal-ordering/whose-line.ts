import type { AcceptLineFacts, PlannedLine } from './office'

/**
 * WHOSE LINE IT IS. A sheet of measures on a line cuts every garment of that line to one body. So who is measured by a sheet has a line of their own,
 * one garment on it, whatever the kind of the row and whatever size was typed for it; and so has a made-to-measure piece whose row names no size: it is
 * made to measure and no size follows. Who gives a size stays together with the others of the row.
 *
 * Each line keeps the people it is made for, so a sheet goes to its own person's garment and the customer reads the right name on it. Where the pieces
 * and the sizes do not say who is who (the office divided a row of several people by hand, or typed other sizes than they gave), it says nobody: never
 * by place, never by a guess. Pure.
 */

/** A person of a request's row: the id, never a name; the size they give (null: measured by a sheet, or sent later). */
export interface LinePerson {
  readonly id: string
  readonly size: string | null
  /** Their garment is made from a sheet of measures, there already or still to come. */
  readonly sheet?: boolean | undefined
}

/** Nobody of the row is without a size but who is measured by a sheet: no size is waited for. */
export const sheetsForTheRest = (line: { readonly people?: readonly LinePerson[] | undefined }): boolean =>
  (line.people ?? []).some((person) => person.size === null) && line.people!.every((person) => person.size !== null || person.sheet === true)

type Sizes = PlannedLine['sizes']
const piecesOf = (sizes: Sizes): number => sizes.reduce((sum, row) => sum + row.quantity, 0)

/** Each person with the size their garment is made in (null: none said); null: the sizes do not say who is who. */
function whoGetsWhat(sizes: Sizes, people: readonly LinePerson[]): { readonly person: LinePerson; readonly size: string | null }[] | null {
  const left = new Map<string, number>()
  for (const row of sizes) left.set(row.size.trim(), (left.get(row.size.trim()) ?? 0) + row.quantity)
  for (const { size } of people) {
    if (size === null) continue
    const has = left.get(size.trim()) ?? 0
    if (has === 0) return null
    left.set(size.trim(), has - 1)
  }
  const rest = [...left].filter(([, pieces]) => pieces > 0)
  const others = people.filter((person) => person.size === null).length
  // The sizes the office typed for them: known only when it is one size for each of them.
  if (rest.length > 1 || (rest.length === 1 && rest[0]![1] !== others)) return null
  return people.map((person) => ({ person, size: person.size?.trim() ?? rest[0]?.[0] ?? null }))
}

const measured = (line: PlannedLine): PlannedLine => ({ ...line, sizes: [], pieces: 1, measured: true, ...(line.kind === 'MADE_TO_MEASURE' ? {} : { madeToMeasure: true }) })
/** Only its sizes: no piece of it waits for one. */
function sized(line: PlannedLine, sizes: Sizes): PlannedLine {
  const { pieces: _all, ...rest } = line
  return { ...rest, sizes }
}
const times = <Item>(count: number, one: Item): Item[] => Array.from({ length: Math.max(0, count) }, () => one)
/** Every piece of the line on a line of its own, in the size it has. */
const pieceByPiece = (line: PlannedLine, pieces: number): PlannedLine[] => [...line.sizes.flatMap((row) => times(row.quantity, sized(line, [{ size: row.size, quantity: 1 }]))), ...times(pieces - piecesOf(line.sizes), measured(line))]

export function forItsPeople(planned: readonly PlannedLine[], rows: ReadonlyMap<string, AcceptLineFacts>): readonly PlannedLine[] {
  const linesOf = new Map<string, number>()
  for (const line of planned) linesOf.set(line.requestLineId, (linesOf.get(line.requestLineId) ?? 0) + 1)
  return planned.flatMap((line): readonly PlannedLine[] => {
    const people = rows.get(line.requestLineId)?.people ?? []
    const tailored = line.kind === 'MADE_TO_MEASURE'
    const known = piecesOf(line.sizes)
    const pieces = line.pieces ?? known
    const apart = (own: PlannedLine): PlannedLine[] => (tailored && pieces > known ? [...(known > 0 ? [sized(own, own.sizes)] : []), ...times(pieces - known, measured(own))] : [own])
    // One person's row is theirs, however it was divided.
    if (people.length === 1) return people[0]!.sheet ? pieceByPiece({ ...line, people }, pieces) : apart({ ...line, people })
    const who = linesOf.get(line.requestLineId) === 1 && people.length === pieces ? whoGetsWhat(line.sizes, people) : null
    if (who === null) return apart(line)
    const own = who.filter(({ person, size }) => person.sheet === true || (tailored && size === null))
    const together = who.filter((entry) => !own.includes(entry))
    const sizes = line.sizes.flatMap((row) => { const quantity = together.filter((entry) => entry.size === row.size.trim()).length; return quantity > 0 ? [{ size: row.size, quantity }] : [] })
    const base = sized(line, sizes)
    return [
      ...(together.length === 0 ? [] : [{ ...base, ...(together.length > piecesOf(sizes) ? { pieces: together.length } : {}), people: together.map(({ person }) => person) }]),
      ...own.map(({ person, size }) => ({ ...(size === null ? measured(line) : sized(line, [{ size, quantity: 1 }])), people: [person] })),
    ]
  })
}
