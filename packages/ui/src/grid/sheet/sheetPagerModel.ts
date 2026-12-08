/**
 * The product sheet's family pager (Bulk operations DS-4, 2026-12-08): a page holds whole families — a family is never
 * split across pages — so the pager counts families ("1–25 of 340 products"; a family is one product with its variations).
 * Pure, so the words are tested without a renderer.
 */

/** Families per page (decision D8): 10 · 25 · 50 · 100, 25 by default. */
export const FAMILY_PAGE_SIZES = [10, 25, 50, 100] as const
export const DEFAULT_FAMILY_PAGE_SIZE = 25

/** Why the pager is held while a save is still on its way: a new page would drop the edits' undo and their marks. */
export const FAMILY_PAGER_HOLD = 'Wait for the save to finish'

const count = (n: number) => n.toLocaleString('en')

/**
 * The pager's left line for the families this page asks for: "1–25 of 340 products", "26 of 26 products" on a last page of
 * one, "0 products" when nothing matches. `families` is how many match in all (the read's `page.families`).
 */
export function familyRangeLabel(page: number, pageSize: number, families: number): string {
  const noun = families === 1 ? 'product' : 'products'
  if (families <= 0) return `0 ${noun}`
  const from = Math.min(families, (Math.max(1, page) - 1) * pageSize + 1)
  const to = Math.min(families, from + pageSize - 1)
  return `${from === to ? count(from) : `${count(from)}–${count(to)}`} of ${count(families)} ${noun}`
}
