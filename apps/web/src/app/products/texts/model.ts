/** AI texts: the wire of `/api/products-tabs/texts`, and the marks a person sets in the table. Pure. */
export type Kind = 'title' | 'bullets' | 'text' | 'words'
export const KINDS: ReadonlyArray<readonly [Kind, string]> = [['title', 'Title'], ['bullets', 'Bullets'], ['text', 'Description'], ['words', 'Search words']]
export const kindLabel = (k: Kind) => KINDS.find(([id]) => id === k)![1]
export interface Place { key: string; channel: string; market: string; language: string; languageName: string; kinds: Kind[] }
export interface TextRow { id: string; kind: 'family' | 'loose'; name: string; sku: string; colours: string; photo: string | null; isNew: boolean; held: string | null; empty: Array<number | null> }
export interface TextsPage {
  places: Place[]; rows: TextRow[]; ai: { problem: string | null; centsPerText: number | null; secondsPerPlace: number; atOnce: number }
  voice: { brand: string | null; text: string | null; never: number }; open: { runId: string; read: number; all: number; at: string } | null; at: string
}
export interface Claim { id: string; word: string; english: string; fact: string | null; why: 'FACT' | 'BRAND'; kind: Kind }
export interface DraftText { old: string; oldEnglish: string; text: string; english: string }
export type Texts = Partial<Record<Kind, DraftText>>
export interface Draft {
  id: string; productId: string; name: string; colours: string; photo: string | null; place: string; channel: string; market: string; language: string; languageName: string; kinds: Kind[]
  state: 'WAITS' | 'WRITING' | 'READY' | 'FAILED' | 'TAKEN' | 'LEFT'; problem: string | null; texts: Texts; facts: Array<{ key: string; label: string; value: string }>; claims: Claim[]
  limits: Partial<Record<Kind, { max: number; unit: string }>>; taken: number; left: number; canUndo: boolean; pages: number
}
export interface Run { id: string; kinds: Kind[]; at: string; keptUntil: string; costCents: number | null; seconds: number; drafts: Draft[] }

export const cellKey = (productId: string, place: string) => `${productId}/${place}`
export const splitKey = (key: string) => { const at = key.indexOf('/'); return { productId: key.slice(0, at), place: key.slice(at + 1) } }
/** A cell that can be marked: sold there, and something is empty. With "next to the old" a full one can be marked too. */
export const canMark = (row: TextRow, i: number, mode: Mode) => !row.held && row.empty[i] !== null && (row.empty[i]! > 0 || mode === 'NEXT_TO')
export type Mode = 'EMPTY' | 'NEXT_TO'
/** What one press will write: texts for empty places, and new ones next to old ones. */
export function counted(page: Pick<TextsPage, 'places' | 'rows'>, marks: ReadonlySet<string>, kinds: readonly Kind[], mode: Mode) {
  let empty = 0, next = 0
  const products = new Set<string>(), places = new Set<string>()
  for (const key of marks) {
    const { productId, place } = splitKey(key), row = page.rows.find((r) => r.id === productId), i = page.places.findIndex((p) => p.key === place)
    if (!row || i < 0 || row.empty[i] === null) continue
    const wanted = page.places[i].kinds.filter((k) => kinds.includes(k)).length
    // Which of the four are empty is known only to the server: with fewer kinds ticked this is the most it can be.
    const e = Math.min(wanted, row.empty[i]!)
    if (!e && mode === 'EMPTY') continue
    products.add(productId); places.add(place); empty += e; if (mode === 'NEXT_TO') next += wanted - e
  }
  return { products: products.size, places: places.size, cells: marks.size, empty, next, texts: empty + next }
}
export const letters = (text: string, unit: string) => (unit === 'bytes' ? new TextEncoder().encode(text).length : unit === 'tags' ? text.split(',').filter((t) => t.trim()).length : text.length)
/** "Take it out": the word goes, with the marks and double spaces it would leave behind; a bullet that is empty then goes too. */
export function without(text: string, word: string): string {
  const at = new RegExp(`(?<![\\p{L}\\d])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'giu')
  return text.replace(at, '').split('\n').map((l) => l.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.;:!])/g, '$1').replace(/([,;:])\s*(?=[,;.!])/g, '').replace(/^[\s,;.]+/, '').replace(/[\s,;:]+$/, '').trim()).filter((l, _i, all) => l || all.length === 1).join('\n')
}
export const isOpen = (d: Draft) => !['TAKEN', 'LEFT'].includes(d.state)
/** The next place that nobody read, after this one; then from the top. */
export function nextOpen(drafts: readonly Draft[], id: string, but: ReadonlySet<string> = new Set()): string | null {
  const at = drafts.findIndex((d) => d.id === id), order = [...drafts.slice(at + 1), ...drafts.slice(0, at)]
  return order.find((d) => isOpen(d) && !but.has(d.id))?.id ?? null
}
export const minutes = (seconds: number) => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.floor(seconds / 60)} min${seconds % 60 >= 1 ? ` ${Math.round(seconds % 60)} s` : ''}`)
