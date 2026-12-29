/** Not finished: the wire of `/api/products-tabs/unfinished`, the fastest jobs, and what a person types. Pure. */
import { placeWord } from '../_tabs/places'

export type FactId = 'name' | 'brand' | 'type' | 'photo' | 'text' | 'price' | 'code'
export const FACTS: readonly { id: FactId; label: string; verb: string }[] = [
  { id: 'name', label: 'Name', verb: 'Type' }, { id: 'brand', label: 'Brand', verb: 'Pick' }, { id: 'type', label: 'Kind', verb: 'Pick' }, { id: 'photo', label: 'Photo', verb: 'Add' },
  { id: 'text', label: 'Text', verb: 'Write' }, { id: 'price', label: 'Price', verb: 'Type' }, { id: 'code', label: 'Bar code', verb: 'Type' },
]
export interface UnfinishedRow {
  id: string; kind: 'family' | 'loose'; name: string; sku: string; photo: string | null; colours: string[]; sizes: number; ids: string[]; /** Those that say "Draft". */ drafts: string[]; miss: FactId[]; percent: number
  noCode: Array<{ id: string; sku: string; label: string }>; noPrice: number; live: Array<{ channel: string; market: string }>
  madeAt: string; madeBy: string | null; madeByMe: boolean; brand: string | null; type: string | null; costCents: number | null
  suggest: { type?: string; photos?: Array<{ id: string; url: string }> }; wizard: { id: string; step: number; at: string } | null
}
export interface KeepParts { vatPercent: number; feeShare: number; feeCents: number; shippingCents: number | null; returnsShare: number }
export interface UnfinishedPage {
  rows: UnfinishedRow[]; started: UnfinishedRow[]; brand: { name: string; of: number; all: number } | null; brands: string[]; types: string[]; currency: string
  keep: { place: string; parts: KeepParts; perEuro: number } | null; at: string
}
/** What a list shows: a job of the cards, a chip, or a search. */
export type Job = 'ready' | 'text' | 'code' | 'photo' | 'more'
export type Chip = FactId | 'live' | 'started'

const only = (r: UnfinishedRow, f: FactId) => r.miss.length === 1 && r.miss[0] === f
export const inJob = (r: UnfinishedRow, job: Job) => (job === 'ready' ? !r.miss.length : job === 'more' ? r.miss.length > 1 || (r.miss.length === 1 && !['text', 'code', 'photo'].includes(r.miss[0])) : only(r, job))
export const inChip = (r: UnfinishedRow, chip: Chip) => (chip === 'live' ? r.live.length > 0 : chip === 'started' ? !!r.wizard : r.miss.includes(chip))
export const matches = (r: UnfinishedRow, q: string) => { const words = q.trim().toLowerCase(); return !words || `${r.name} ${r.sku} ${r.colours.join(' ')} ${r.noCode.map((c) => c.sku).join(' ')}`.toLowerCase().includes(words) }
export function shownRows(page: UnfinishedPage, by: { job: Job | null; chip: Chip | null; q: string }): UnfinishedRow[] {
  const from = by.chip === 'started' ? [...page.rows.filter((r) => r.wizard), ...page.started] : page.rows
  return from.filter((r) => (!by.job || inJob(r, by.job)) && (!by.chip || inChip(r, by.chip)) && matches(r, by.q))
}
/** What Delete names: a family by its main product, the sizes go along; of loose sizes with one name only the drafts. */
export const deletes = (r: Pick<UnfinishedRow, 'kind' | 'id' | 'drafts'>): string[] => (r.kind === 'family' ? [r.id] : r.drafts)
/** The finished sizes that share a row with a draft: they stay where they are, and the words say so. */
const stays = (rows: ReadonlyArray<Pick<UnfinishedRow, 'kind' | 'ids' | 'drafts'>>) => rows.reduce((n, r) => n + (r.kind === 'loose' ? r.ids.length - r.drafts.length : 0), 0)
export function deletedWords(rows: ReadonlyArray<Pick<UnfinishedRow, 'kind' | 'ids' | 'drafts' | 'name' | 'sku'>>): string {
  const n = stays(rows), [r] = rows, more = n ? ` ${n} finished ${n === 1 ? 'size stays' : 'sizes stay'}.` : ''
  if (rows.length > 1) return `${rows.length} products in “Deleted”.${more}`
  return n ? `${r.drafts.length === 1 ? '1 size' : `${r.drafts.length} sizes`} of ${r.name || r.sku} in “Deleted”.${more}` : `${r.name || r.sku} is in “Deleted”.`
}

/** Delete for many: the products that buyers can still buy, each with where; the button without them takes only the others. */
export function onSaleAsk(rows: readonly UnfinishedRow[]): { lines: Array<{ id: string; name: string; why: string }>; rest: UnfinishedRow[]; note: string } {
  const live = rows.filter((r) => r.live.length), one = live.length === 1, others = rows.length - live.length
  return {
    lines: live.map((r) => ({ id: r.id, name: r.name || r.sku, why: `On sale on ${r.live.map((l) => placeWord(l.channel, l.market)).join(', ')}` })), rest: rows.filter((r) => !r.live.length),
    note: `${one ? 'One is' : `${live.length} are`} on sale. Deleting changes only Nexus: buyers can still buy ${one ? 'it' : 'them'} there.${others ? ` “Leave ${one ? 'it' : 'them'} out” deletes only the other ${others === 1 ? 'one' : others}.` : ` End the ${one ? 'listing' : 'listings'} first if you do not want that.`}`,
  }
}

/** A row without one of its facts: the page shows a saved fact at once. */
export const without = (r: UnfinishedRow, fact: FactId): UnfinishedRow => { const miss = r.miss.filter((m) => m !== fact); return { ...r, miss, percent: Math.round(((7 - miss.length) / 7) * 100), ...(fact === 'code' ? { noCode: [] } : {}) } }

/** "OUTERWEAR" → "Outerwear", "PROTECTIVE_GEAR" → "Protective gear". */
export const kindWord = (type: string) => { const t = type.replace(/_/g, ' ').toLowerCase(); return t[0].toUpperCase() + t.slice(1) }
/** "2000 4177 3021 5" → the digits; the last one is counted from the others (EAN-13, EAN-8, UPC, GTIN-14). */
export const digits = (code: string) => code.replace(/\D/g, '')
export function codeProblem(code: string): string | null {
  const d = digits(code)
  if (!d) return null
  if (![8, 12, 13, 14].includes(d.length)) return `${d.length} numbers. A bar code has 13 (or 8, 12, 14).`
  const sum = [...d.slice(0, -1)].reverse().reduce((n, x, i) => n + Number(x) * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]) ? null : 'The last number does not fit. Look at the code again.'
}
