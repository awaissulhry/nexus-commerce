/** Content › Library — what the server gives, what the address holds, and the small sums of the page. Pure. */
export type Kind = 'photo' | 'video' | 'file'
export type Problem = 'small' | 'nosize' | 'alt' | 'twin' | 'unused'
export const PROBLEMS: Array<{ id: Problem; label: string }> = [{ id: 'small', label: 'Too small' }, { id: 'nosize', label: 'Size not known' }, { id: 'alt', label: 'No alt text' }, { id: 'twin', label: 'Look the same' }, { id: 'unused', label: 'Not used' }]
export interface Tile { id: string; kind: Kind; name: string; title: string; under: string; url: string; poster: string | null; width: number | null; height: number | null; bytes: number | null; seconds: number | null; createdAt: string; uses: number; problems: Problem[]; folderId: string | null; tags: string[]; ext: string }
export interface Folder { id: string; name: string; parentId: string | null; count: number }
export interface LibraryRead {
  kinds: Record<Kind, number>; folders: Folder[]; all: number; noFolder: number; problems: Record<Problem, number>; total: number; from: number; items: Tile[]; next: number | null
  tags: Array<{ id: string; name: string; count: number }>; allTags: string[]; products: Array<{ id: string; name: string }>; bin: number; languages: string[]; storage: { bytes: number; unknown: number; limit: number | null }
  ai: { translate: string | null; altText: string | null; voice: string | null }
}
export interface FileView {
  id: string; kind: Kind; name: string; label: string; url: string; poster: string | null; width: number | null; height: number | null; bytes: number | null; mime: string | null; seconds: number | null; createdAt: string; folderId: string | null; tags: string[]
  alt: Record<string, string>; altOne: string | null; problems: Problem[]; language: string; assetId: string | null; storage: string | null
  usedIn: Array<{ productId: string; name: string; photo: string | null; photoId: string | null; channels: string[] }>; alsoIn: Array<{ productId: string; name: string }>; documents: Array<{ id: string; name: string; market: string; kind: 'APLUS' | 'BRAND_STORY' }>; logo: boolean
  twins: Array<{ id: string; name: string; url: string; width: number | null; height: number | null; used: string }>; strips: Array<{ locale: string; text: string; position: string; color: string; bgColor: string | null; enabled: boolean }>
}
/** What came back out of the bin. `placesLeft`: photo sets that somebody changed after the delete; `words`: what is not as it was. */
export interface Back { restored: number; placesLeft: number; words: string | null }
export const backWords = ({ restored, placesLeft, words }: Back) => [`${restored} ${restored === 1 ? 'file' : 'files'} back in ${placesLeft ? 'the library' : restored === 1 ? 'its place' : 'their places'}.`, words].filter(Boolean).join(' ')
/** What a dragged tile carries to a folder: the ids. */
export const FILE_DRAG = 'application/x-nexus-library-files'
export type Undo = Record<string, unknown> & { kind: string }

export interface Filters { kind: Kind; folder: string; problem: Problem | null; product: string; tag: string; since: 'any' | 'day' | 'week' | 'month'; text: string; sort: 'new' | 'name' | 'size' }
export const EVERYTHING: Filters = { kind: 'photo', folder: '', problem: null, product: '', tag: '', since: 'any', text: '', sort: 'new' }
const one = <T extends string>(value: string | null, all: readonly T[], none: T): T => (all.includes(value as T) ? (value as T) : none)
/** The address keeps what a person looks at: a link opens the same list. `productId` is what older links say. */
export const filtersOf = (q: URLSearchParams): Filters => ({ kind: one(q.get('kind'), ['photo', 'video', 'file'], 'photo'), folder: q.get('folder') ?? '', problem: PROBLEMS.find(p => p.id === q.get('problem'))?.id ?? null, product: q.get('product') ?? q.get('productId') ?? '', tag: q.get('tag') ?? '', since: one(q.get('since'), ['any', 'day', 'week', 'month'], 'any'), text: q.get('q') ?? '', sort: one(q.get('sort'), ['new', 'name', 'size'], 'new') })
export function addressOf(f: Filters, extra: Record<string, string | null> = {}): string {
  const q = new URLSearchParams(), set = (k: string, v: string | null, none = '') => { if (v && v !== none) q.set(k, v) }
  set('kind', f.kind, 'photo'); set('folder', f.folder); set('problem', f.problem); set('product', f.product); set('tag', f.tag); set('since', f.since, 'any'); set('q', f.text.trim()); set('sort', f.sort, 'new')
  for (const [k, v] of Object.entries(extra)) set(k, v)
  return q.toString()
}
const DAYS = { day: 1, week: 7, month: 30 } as const
export const askOf = (f: Filters, now = Date.now()) => ({ kind: f.kind, folder: f.folder, problem: f.problem, product: f.product, tag: f.tag, text: f.text.trim(), sort: f.sort === 'new' ? null : f.sort, since: f.since === 'any' ? null : new Date(Math.floor((now - DAYS[f.since] * 86_400_000) / 3_600_000) * 3_600_000).toISOString() })
export const isFiltered = (f: Filters) => !!(f.folder || f.problem || f.product || f.tag || f.text.trim() || f.since !== 'any')
export const nounOf = (kind: Kind, n = 2) => { const word = { photo: 'photo', video: 'video', file: 'file' }[kind]; return n === 1 ? word : `${word}s` }

/** The folders as a person reads them: a folder, then what stands in it, one step to the right. */
export function folderTree(folders: readonly Folder[]): Array<Folder & { depth: number }> {
  const ids = new Set(folders.map(f => f.id)), out: Array<Folder & { depth: number }> = []
  const walk = (parent: string | null, depth: number) => { for (const f of folders) if ((f.parentId && ids.has(f.parentId) ? f.parentId : null) === parent && !out.some(o => o.id === f.id)) { out.push({ ...f, depth }); walk(f.id, depth + 1) } }
  walk(null, 0)
  return out
}
/** A tick; with Shift every file between the last tick and this one. */
export function tickTo(ids: readonly string[], picked: readonly string[], id: string, last: string | null, range: boolean): string[] {
  const from = last ? ids.indexOf(last) : -1, to = ids.indexOf(id)
  if (range && from >= 0 && to >= 0) return [...new Set([...picked, ...ids.slice(Math.min(from, to), Math.max(from, to) + 1)])]
  return picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id]
}
/** The mark on a tile: the one thing to repair, in words. "Not used" is said below the name. */
export function markOf(tile: Pick<Tile, 'problems' | 'width' | 'height'>): string | null {
  if (tile.problems.includes('small')) return `${Math.max(tile.width ?? 0, tile.height ?? 0)} px, too small`
  if (tile.problems.includes('nosize')) return 'Size not known'
  if (tile.problems.includes('twin')) return 'Has a double'
  return tile.problems.includes('alt') ? 'No alt text' : null
}
