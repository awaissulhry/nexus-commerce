/**
 * The rows that a grid shows on its page, open families included. Pure: the grid is asked through `at`. A grid without pages is one
 * page without an end (`pageSize` Infinity): every row that its search left in sight.
 *
 * A server-side grid keeps the pages a person looked at before. "Every loaded row" is then more than the page: with page 2 read,
 * the box in the head of page 1 ticked 200 rows where 100 stood, and Delete, Publish and Set price reached products nobody saw.
 */
/** `detail`: the line under an open row (its parcels). It belongs to the row above it and is no row of its own. */
export interface PageRow { level: number; detail?: boolean }
export function rowsOfPage<R extends PageRow>(count: number, at: (index: number) => R | undefined, page: number, pageSize: number): R[] {
  const from = page > 0 ? page * pageSize : 0, to = from + pageSize
  const rows: R[] = []
  let top = -1
  for (let i = 0; i < count; i++) {
    const row = at(i)
    if (!row || row.detail) continue
    // The pages count products; the sizes of an open family stand on the page of their product.
    if (row.level === 0) top += 1
    if (top >= to) break
    if (top >= from) rows.push(row)
  }
  return rows
}
