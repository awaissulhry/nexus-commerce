/** The Deleted view of the Products page: its rows' words, and what "Delete for good" may take. Pure. */

/** `GET /api/products/deleted` (apps/api `deleted-products.service.ts`). */
export interface DeletedRow {
  id: string
  sku: string
  name: string
  imageUrl: string | null
  of: { id: string; sku: string; name: string } | null
  deletedAt: string
  deletedBy: { id: string; name: string; via: 'claude' | null } | null
  comesBackWith: { sizes: number; photos: number; sizesDeletedEarlier: number }
  usedIn: { orders: number; listings: number; liveListings: number }
}
export interface DeletedPage { rows: DeletedRow[]; total: number; page: number; pageSize: number }

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** "with 3 variations and 2 photos" — what Restore brings back beside the product itself. */
export function comesBackWords({ sizes, photos }: DeletedRow['comesBackWith']): string {
  const parts = [sizes > 0 ? count(sizes, 'variation') : '', photos > 0 ? count(photos, 'photo') : ''].filter(Boolean)
  return parts.length ? `with ${parts.join(' and ')}` : ''
}
/** "12 orders · 4 listings", or that nothing uses it. */
export function usedInWords({ orders, listings }: DeletedRow['usedIn']): string {
  return [orders > 0 ? count(orders, 'order') : '', listings > 0 ? count(listings, 'listing') : ''].filter(Boolean).join(' · ') || 'Nothing'
}
/** Who deleted it, honest when Nexus does not know. */
export const deletedByWords = (by: DeletedRow['deletedBy']): string => (by ? (by.via === 'claude' ? `${by.name}, by Claude` : by.name) : 'Not known')

/** "today 09:12", "yesterday", "9 days ago"; the whole date is the cell's title. */
export function deletedWhenWords(iso: string, now = Date.now()): string {
  const at = new Date(iso)
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) }
  const days = Math.round((day(now) - day(at.getTime())) / 86_400_000)
  if (days <= 0) return `today ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** What may go for good and what must stay: a product that still sells stays, or nobody could manage its listings. */
export function forGoodPlan(rows: readonly DeletedRow[]): { goes: DeletedRow[]; stays: DeletedRow[] } {
  return { goes: rows.filter((r) => r.usedIn.liveListings === 0), stays: rows.filter((r) => r.usedIn.liveListings > 0) }
}
/** "RV-1", "3 products": what a sentence calls the rows. */
export const rowsWords = (rows: ReadonlyArray<Pick<DeletedRow, 'sku'>>): string => (rows.length === 1 ? rows[0].sku : count(rows.length, 'product'))

/** The sentence after a restore. */
export function restoredWords(rows: readonly DeletedRow[], answer: { withSizes?: number; withMainProducts?: number; refused?: Array<{ sku: string; reason: string }> }): string {
  const refused = answer.refused ?? []
  const back = rows.length - refused.length
  const also = [answer.withSizes ? count(answer.withSizes, 'variation') : '', answer.withMainProducts ? count(answer.withMainProducts, 'main product') : ''].filter(Boolean)
  const head = back <= 0 ? 'Nothing came back.' : `${back === 1 && rows.length === 1 ? rows[0].sku : count(back, 'product')} ${back === 1 ? 'is' : 'are'} back${also.length ? `, with ${also.join(' and ')}` : ''}.`
  return refused.length ? `${head} ${refused[0].sku}: ${refused[0].reason}` : head
}
