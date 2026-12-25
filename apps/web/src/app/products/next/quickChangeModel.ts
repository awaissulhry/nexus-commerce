/**
 * The quick changes of the products grid and their Undo, as pure functions (2026-12-24): what the server said it changed →
 * the requests that put exactly that back, and the sentences a person reads. No React: the tests import it in Node.
 */
import type { ProductRow } from '../_types'

export type CatalogStatus = 'ACTIVE' | 'DRAFT' | 'INACTIVE'
export const STATUS_WORD: Record<CatalogStatus, string> = { ACTIVE: 'Active', DRAFT: 'Draft', INACTIVE: 'Inactive' }
const isStatus = (value: unknown): value is CatalogStatus => typeof value === 'string' && value in STATUS_WORD

/** Every bulk endpoint refuses more ids than this with a 400; `inParts` sends more of them in several requests. */
export const BULK_MAX = 200
/** How long an Undo stays on screen (Owner rule for a delete; the quick changes keep the same time). */
export const UNDO_MS = 10_000

/** What a bulk endpoint takes in one go once the sizes of the named products are counted too. */
export const FAMILY_MAX = 1_000

const chunks = <T,>(list: readonly T[], size = BULK_MAX, weightOf: (one: T) => number = () => 1): T[][] => {
  const out: T[][] = []
  let weight = 0
  for (const one of list) {
    const last = out.at(-1), more = weightOf(one)
    if (last && last.length < size && weight + more <= FAMILY_MAX) { last.push(one); weight += more } else { out.push([one]); weight = more }
  }
  return out
}

/** What a person reads when the server gave no reason of its own: never the words of a database ("Transaction API error: …"). */
export function serverWords(status: number | null, said: string | undefined): string {
  if (status === null) return 'Nexus did not answer. Look whether something has changed, then try again.'
  if (status >= 500) return 'Nexus could not do that now. Look whether something has changed, then try again.'
  return said ?? (status === 403 ? 'You do not have permission for this.' : `Nexus did not take it (${status}). Reload the page and try again.`)
}

/** After "Duplicate": what was copied, and that a size alone is a product without a family now. */
export function copiedWords(what: string, copies: ReadonlyArray<{ sku: string }>, withoutFamily: number): string {
  const first = copies[0]?.sku ?? ''
  if (copies.length === 1) return `Copied ${what}. The copy is a draft${withoutFamily ? ' without a family' : ''}: ${first}.`
  if (withoutFamily === copies.length) return `Copied ${what}. The ${copies.length} copies are drafts without a family.`
  return `Copied ${what}. The ${copies.length} copies are drafts: ${first} is the first.${withoutFamily ? ` ${withoutFamily} of them ${withoutFamily === 1 ? 'is a size' : 'are sizes'} without a family.` : ''}`
}

/** Several answers of one bulk endpoint as one: numbers are added up, lists put behind each other. */
function together<A extends object>(answers: readonly A[]): A {
  const out: Record<string, unknown> = {}
  for (const answer of answers) for (const [key, value] of Object.entries(answer)) {
    const had = out[key]
    out[key] = typeof had === 'number' && typeof value === 'number' ? had + value : Array.isArray(had) && Array.isArray(value) ? [...had, ...value] : had ?? value
  }
  return out as A
}

/**
 * More products than one request takes go in parts, one after the other, and count as one change. A part that fails stops there:
 * what was done stands (and has its Undo), and its products and the ones after it are reported as not done.
 */
export async function inParts<A extends { errors?: Array<{ id: string; error: string }> }>(ids: readonly string[], send: (ids: string[]) => Promise<A>, /** How many products one name stands for: a main product and its sizes. */ weightOf?: (id: string) => number): Promise<A> {
  const parts = chunks(ids, BULK_MAX, weightOf)
  const answers: A[] = []
  for (const [at, part] of parts.entries()) {
    try { answers.push(await send(part)) } catch (error) {
      if (at === 0) throw error
      const why = error instanceof Error ? error.message : String(error)
      return together([...answers, { errors: parts.slice(at).flat().map((id) => ({ id, error: why })) } as A])
    }
  }
  return together(answers)
}

export interface StatusChange { id: string; from: string | null }
export interface TagChange { productId: string; tagId: string }
/** What the tag window changed, as the server counted it: that is what Undo puts back. */
export interface TagsSaved { add: TagChange[]; remove: TagChange[]; failed: string | null }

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

/** "2 tags on, 1 off on 12 products." — products and variations that really changed. */
export function tagsSentence({ add, remove }: Pick<TagsSaved, 'add' | 'remove'>): string {
  const touched = new Set([...add, ...remove].map((c) => c.productId)).size
  if (touched === 0) return 'Nothing changed: the tags are there already'
  const tags = (list: readonly TagChange[]) => new Set(list.map((c) => c.tagId)).size
  const on = tags(add), off = tags(remove)
  return `${[on && `${on} ${on === 1 ? 'tag' : 'tags'} on`, off && `${off} ${off === 1 ? 'tag' : 'tags'} off`].filter(Boolean).join(', ')} · ${touched.toLocaleString('en-GB')} ${touched === 1 ? 'product' : 'products and variations'}`
}

/** "RV-1 with 12 variations is Draft now" / "Nothing changed: RV-1 is Draft already". */
export function statusSentence(what: string, many: boolean, status: CatalogStatus, updated: number): string {
  if (updated === 0) return `Nothing changed: ${what} ${many ? 'are' : 'is'} ${STATUS_WORD[status]} already`
  return `${what} ${many ? 'are' : 'is'} ${STATUS_WORD[status]} now`
}
