import type { AcceptLineFacts, PlannedLine } from './office'

/**
 * WHOSE LINE IT IS. A made-to-measure piece whose row names no size is one garment for one person: a line of its own, so it gets its own basket and its
 * own sheet of measures. It has no size to pick later either: it is made to measure (orders/pricing newLineDraft says so on the line). Each line keeps
 * the people it is made for, so a sheet goes to its own person's garment and the customer reads the right name on it. Where nobody can know (the office
 * divided a row of several people by hand), it says nobody: never by place. Pure.
 */

/** A person of a request's row: the id, never a name; the size they give (null: measured by a sheet, or sent later). */
export interface LinePerson {
  readonly id: string
  readonly size: string | null
}

export function forItsPeople(planned: readonly PlannedLine[], rows: ReadonlyMap<string, AcceptLineFacts>): readonly PlannedLine[] {
  const linesOf = new Map<string, number>()
  for (const line of planned) linesOf.set(line.requestLineId, (linesOf.get(line.requestLineId) ?? 0) + 1)
  return planned.flatMap((line): PlannedLine[] => {
    const people = rows.get(line.requestLineId)?.people ?? []
    const known = line.sizes.reduce((sum, row) => sum + row.quantity, 0)
    const rest = line.kind === 'MADE_TO_MEASURE' && line.pieces !== undefined ? line.pieces - known : 0
    // One person's row is theirs, however it was divided; a row that stays one line is of all its people.
    const one = people.length === 1
    const whole = one || linesOf.get(line.requestLineId) === 1
    const made = (own: PlannedLine, who: readonly LinePerson[], pieces: number): PlannedLine => (one ? { ...own, people } : whole && who.length > 0 && who.length === pieces ? { ...own, people: who } : own)
    if (rest <= 0) return [whole && people.length > 0 ? { ...line, people } : line]
    const { pieces: _all, ...sized } = line
    const measured = people.filter((person) => person.size === null)
    return [
      ...(known > 0 ? [made(sized, people.filter((person) => person.size !== null), known)] : []),
      ...Array.from({ length: rest }, (_, index): PlannedLine => made({ ...line, sizes: [], pieces: 1, measured: true }, measured.length === rest ? [measured[index]!] : [], 1)),
    ]
  })
}
