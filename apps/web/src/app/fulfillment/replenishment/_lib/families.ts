/**
 * Sizes under their product (look/TABLE-RULES.md, rules 1–3) — pure, tested in Node. Supply desk and Reorder settings
 * read a flat list of SKUs; this puts the sizes of one product together, where its first size stands.
 *
 * A product with one size on the list stays a plain row (as on Suggestions): nothing is hidden behind a chevron.
 */

export interface FamilyHead {
  id: string
  sku: string | null
  name: string | null
  thumbnailUrl: string | null
}

export type FamilyRow<T> =
  | { kind: 'family'; id: string; head: FamilyHead; members: T[] }
  /** `child`: it stands under its family here. */
  | { kind: 'sku'; id: string; row: T; parentPhoto: string | null; child: boolean }

export const familyRowId = (parentId: string): string => `family:${parentId}`

export interface FamilyRead<T> {
  idOf: (row: T) => string
  headOf: (row: T) => FamilyHead | null
}

export function skuRow<T>(row: T, { idOf, headOf }: FamilyRead<T>, child = false): FamilyRow<T> {
  return { kind: 'sku', id: idOf(row), row, parentPhoto: headOf(row)?.thumbnailUrl ?? null, child }
}

/** The top rows: a family per product with two or more sizes in `rows`, else the SKU itself. Order kept. */
export function familyRows<T>(rows: readonly T[], read: FamilyRead<T>): FamilyRow<T>[] {
  const groups = new Map<string, { head: FamilyHead | null; members: T[] }>()
  for (const row of rows) {
    const head = read.headOf(row)
    const key = head ? familyRowId(head.id) : read.idOf(row)
    const g = groups.get(key)
    if (g) g.members.push(row)
    else groups.set(key, { head, members: [row] })
  }
  return [...groups].map(([id, g]) => (g.head && g.members.length > 1
    ? { kind: 'family' as const, id, head: g.head, members: g.members }
    : skuRow(g.members[0]!, read)))
}

/** The flat list with each family's sizes together: what a page is cut from, so a family stays in one piece. */
export const inFamilyOrder = <T>(rows: readonly T[], read: FamilyRead<T>): T[] =>
  familyRows(rows, read).flatMap(r => (r.kind === 'family' ? r.members : [r.row]))

/** A family's children as rows; a single has none. */
export const childrenOfFamily = <T>(row: FamilyRow<T>, read: FamilyRead<T>): FamilyRow<T>[] =>
  row.kind === 'family' ? row.members.map(m => skuRow(m, read, true)) : []

/** What is under a family's chevron. */
export const sizesWords = (n: number): string => `${n} ${n === 1 ? 'size' : 'sizes'}`
