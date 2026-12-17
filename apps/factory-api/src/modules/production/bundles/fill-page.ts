/** N33: the first rows one answer reads, then the batches after them (the page is most often full within the first). */
const FIRST_BATCH = 200
const NEXT_BATCH = 1000

export interface FilledRead<Raw, Row> {
  readonly limit: number
  /** The most rows one answer reads to fill its page. */
  readonly maxRead: number
  readonly after: string | undefined
  /** The rows after this one, newest first. */
  readonly read: (after: string | undefined, take: number) => Promise<readonly Raw[]>
  /** What the test needs, worked out for a batch (it may leave rows out). */
  readonly track: (batch: readonly Raw[]) => Promise<readonly Row[]>
  readonly keep: (row: Row) => boolean
  readonly idOf: (row: Raw) => string
  readonly keyOf: (row: Row) => string
}

/**
 * A page of a list whose filter is worked out in code: batches are read until the page is full and one more match is known (so
 * "Show more" never leads to nothing), the rows end, or `maxRead` rows were read. `next` is the last row looked at: the next page
 * starts right after it, so no match is skipped and none comes twice. An empty page with a `next` is not the end of the list.
 */
export async function fillPage<Raw, Row>({ limit, maxRead, after: start, read, track, keep, idOf, keyOf }: FilledRead<Raw, Row>): Promise<{ rows: Row[]; next: string | null }> {
  const rows: Row[] = []
  let after = start
  let seen = 0
  for (;;) {
    const take = seen === 0 ? FIRST_BATCH : NEXT_BATCH
    const batch = await read(after, take)
    for (const row of await track(batch)) {
      if (!keep(row)) continue
      if (rows.length >= limit) return { rows, next: keyOf(rows.at(-1)!) }
      rows.push(row)
    }
    if (batch.length < take) return { rows, next: null }
    after = idOf(batch.at(-1)!)
    seen += batch.length
    if (seen >= maxRead) return { rows, next: after }
  }
}
