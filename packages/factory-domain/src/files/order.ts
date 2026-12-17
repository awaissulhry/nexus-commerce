/**
 * s4 (N30): the order of a record's photos, pure (factory-db StoredFile.seq; the StyleImage.seq rule). `seq` is a photo's
 * place among its record's photos from 0, and 0 is the main one (the row's picture on both doors); null = not placed yet:
 * after the placed ones, oldest first. A tag, not content: it is never sent outside the API (answers carry the order only).
 *
 *   photoOrder   the order to show: seq ascending (null last), then the oldest first, then by id (stable on every read)
 *   reorder      a person's new order: the photos they named, in their order, then the rest of the record's photos — the
 *                ones they do not see (office-only on the portal) or that came meanwhile — in their present order, after
 *   moves        the photos whose seq must change for that order (seq = the place), so an order that changes nothing
 *                writes nothing
 *
 * Which photos count (live, not replaced, not hidden; those the person may see) is the API's (platform/files/order.ts): an id
 * it does not reach is refused there as "File not found." before these run.
 */

/** A photo as its order needs it. */
export interface PlacedPhoto {
  readonly id: string
  /** Its place from 0 (0 = main); null: not placed. */
  readonly seq: number | null
  readonly createdAt: Date | string
}

const timeOf = (at: Date | string): number => (at instanceof Date ? at.getTime() : Date.parse(at))

/** The photos in the order to show (see the header). */
export function photoOrder<Photo extends PlacedPhoto>(rows: readonly Photo[]): Photo[] {
  return [...rows].sort((a, b) => {
    if (a.seq !== b.seq) {
      if (a.seq === null) return 1
      if (b.seq === null) return -1
      return a.seq - b.seq
    }
    const time = timeOf(a.createdAt) - timeOf(b.createdAt)
    if (time !== 0) return time
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/**
 * The new order of a record's photos: `ids` first (each once, in the order given; an id not among `current` is left out —
 * the caller refuses it first), then the rest of `current` in their present order. `current` = the record's photos in
 * `photoOrder`.
 */
export function reorder(current: readonly string[], ids: readonly string[]): string[] {
  const have = new Set(current)
  const first: string[] = []
  for (const id of ids) if (have.has(id) && !first.includes(id)) first.push(id)
  const named = new Set(first)
  return [...first, ...current.filter((id) => !named.has(id))]
}

/** The photos whose seq changes for `ordered` (seq = its place from 0): an unplaced photo is placed; the rest stay as they are. */
export function moves(rows: readonly Pick<PlacedPhoto, 'id' | 'seq'>[], ordered: readonly string[]): { readonly id: string; readonly seq: number }[] {
  const seqOf = new Map(rows.map((row) => [row.id, row.seq]))
  const out: { id: string; seq: number }[] = []
  for (const [seq, id] of ordered.entries()) {
    if (!seqOf.has(id)) continue
    if (seqOf.get(id) !== seq) out.push({ id, seq })
  }
  return out
}
