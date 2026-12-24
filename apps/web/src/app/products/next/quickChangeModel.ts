/**
 * The quick changes of the products grid and their Undo, as pure functions (2026-12-24): what the server said it changed →
 * the requests that put exactly that back, and the sentences a person reads. No React: the tests import it in Node.
 */
import type { ProductRow } from '../_types'

export type CatalogStatus = 'ACTIVE' | 'DRAFT' | 'INACTIVE'
export const STATUS_WORD: Record<CatalogStatus, string> = { ACTIVE: 'Active', DRAFT: 'Draft', INACTIVE: 'Inactive' }
const isStatus = (value: unknown): value is CatalogStatus => typeof value === 'string' && value in STATUS_WORD

/** Every bulk endpoint refuses more ids than this with a 400. */
export const BULK_MAX = 200
/** How long an Undo stays on screen (Owner rule for a delete; the quick changes keep the same time). */
export const UNDO_MS = 10_000

const chunks = <T,>(list: readonly T[], size = BULK_MAX): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export interface StatusChange { id: string; from: string | null }
export interface TagChange { productId: string; tagId: string }

/** `bulk-status` requests that give each product the status it had. A product whose old status is unknown is left out. */
export function statusUndo(changes: readonly StatusChange[]): Array<{ productIds: string[]; status: CatalogStatus; includeChildren: false }> {
  const byStatus = new Map<CatalogStatus, string[]>()
  for (const change of changes) if (isStatus(change.from)) byStatus.set(change.from, [...(byStatus.get(change.from) ?? []), change.id])
  return [...byStatus].flatMap(([status, ids]) => chunks(ids).map((productIds) => ({ productIds, status, includeChildren: false as const })))
}

/** `bulk-tag` requests that take a tag off again (or put it back) on exactly the products the press changed. */
export function tagUndo(changes: readonly TagChange[], mode: 'add' | 'remove'): Array<{ productIds: string[]; tagIds: string[]; mode: 'add' | 'remove'; includeChildren: false }> {
  const byTag = new Map<string, string[]>()
  for (const change of changes) byTag.set(change.tagId, [...(byTag.get(change.tagId) ?? []), change.productId])
  return [...byTag].flatMap(([tagId, ids]) => chunks(ids).map((productIds) => ({ productIds, tagIds: [tagId], mode: mode === 'add' ? 'remove' as const : 'add' as const, includeChildren: false as const })))
}

const variations = (n: number) => `${n} ${n === 1 ? 'variation' : 'variations'}`
const products = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`

/** What a selection is, for a sentence: its products, and the variations that go with them (never counted twice). */
export function selectionWords(rows: ReadonlyArray<Pick<ProductRow, 'id' | 'sku' | 'parentId' | 'childCount'>>): string {
  const parents = new Set(rows.filter((r) => r.parentId === null).map((r) => r.id))
  const alone = rows.filter((r) => r.parentId === null || !parents.has(r.parentId))
  const under = rows.filter((r) => r.parentId === null).reduce((n, r) => n + (r.childCount ?? 0), 0)
  const head = alone.length === 1 ? alone[0].sku : products(alone.length)
  return under > 0 ? `${head} with ${variations(under)}` : head
}

/** "RV-1 with 12 variations is Draft now" / "Nothing changed: RV-1 is Draft already". */
export function statusSentence(what: string, many: boolean, status: CatalogStatus, updated: number): string {
  if (updated === 0) return `Nothing changed: ${what} ${many ? 'are' : 'is'} ${STATUS_WORD[status]} already`
  return `${what} ${many ? 'are' : 'is'} ${STATUS_WORD[status]} now`
}
