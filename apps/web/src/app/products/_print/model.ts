/** Print sheets: the wire of `/api/products-tabs/sheets`, and the words of the window. Pure. */
export type Mark =
  | { k: 'box'; x: number; y: number; w: number; h: number; r?: number; fill?: string; line?: string; lw?: number }
  | { k: 'text'; x: number; y: number; t: string; z: number; b?: 1; c: string; a?: 'end' | 'middle' }
  | { k: 'photo'; x: number; y: number; w: number; h: number; r: number; src: string }
  | { k: 'bars'; x: number; y: number; w: number; h: number; bits: string }
  | { k: 'qr'; x: number; y: number; w: number; n: number; bits: string }
export type Lang = 'it' | 'en' | 'de' | 'fr' | 'es'
/** The languages of the sheets: their own name, their name in English, and the word that stands where a bar code is missing. */
export const LANGS: Record<Lang, { own: string; name: string; missing: string }> = { it: { own: 'Italiano', name: 'Italian', missing: 'manca' }, en: { own: 'English', name: 'English', missing: 'missing' }, de: { own: 'Deutsch', name: 'German', missing: 'fehlt' }, fr: { own: 'Français', name: 'French', missing: 'manque' }, es: { own: 'Español', name: 'Spanish', missing: 'falta' } }
export interface SheetPage { w: number; h: number; lang: Lang; label: string; marks: Mark[] }
export interface SheetsView { pages: SheetPage[]; products: Array<{ id: string; name: string }>; lacks: Array<{ lang: Lang; ids: string[] }>; noCode: number; title: string; mail: { on: boolean; words: string | null } }
export type Who = 'SHOPS' | 'INSIDE' | 'PUBLIC'
export interface Choice { kind: 'LIST' | 'SHEET'; who: Who; lang: Lang | 'both'; photo: boolean; price: boolean; codes: boolean; papers: boolean; percent: string; paper: 'A4' | 'LETTER' | 'A5'; title: string; until: string; minOrder: string; delivery: string }

export const FIRST: Choice = { kind: 'LIST', who: 'SHOPS', lang: 'it', photo: true, price: true, codes: true, papers: true, percent: '40', paper: 'A4', title: '', until: '', minOrder: '', delivery: '' }
/** "40", "37,5" or "37.5"; null = not a number from 0 to 99. */
export function percentOf(text: string): number | null { const t = text.trim().replace(',', '.'); return /^\d{1,2}(\.\d{1,2})?$/.test(t) ? Number(t) : null }
/** What goes to the server; null = something typed is wrong. */
export function bodyOf(ids: readonly string[], c: Choice): Record<string, unknown> | null {
  const percent = percentOf(c.percent)
  if (c.who === 'SHOPS' && c.price && percent === null) return null
  return { ids, ...c, percent: percent ?? 40, until: c.until || null, title: c.kind === 'LIST' ? c.title : '', minOrder: c.kind === 'LIST' ? c.minOrder : '', delivery: c.kind === 'LIST' ? c.delivery : '' }
}
export const WHO_WORDS: Record<Who, string> = { SHOPS: 'Your price for the shop, and the price for buyers.', INSIDE: 'With cost and stock. Red mark on every page.', PUBLIC: 'Only the price for buyers, with VAT.' }
export const FOOT_WORDS: Record<Who, string> = { SHOPS: 'Cost and stock are never on these pages.', INSIDE: 'Cost and stock are on these pages. Do not give them away.', PUBLIC: 'Cost and stock are never on these pages.' }
/** "Page 1 and 2 of 4", or the product whose sheet it is. */
export function pagesWords(view: SheetsView, kind: Choice['kind'], at: number, step: number): string {
  const n = view.pages.length, last = Math.min(n, at + step)
  if (kind === 'LIST') return `Page ${at + 1}${last > at + 1 ? ` and ${last}` : ''} of ${n}`
  const names = view.products.length, first = view.pages[at]
  if (!first) return ''
  // The sheets stand in the order of the products: how many new first pages came before this one.
  const i = view.products.findIndex((p) => p.name === first.label)
  return `${first.label}${names > 1 && i >= 0 ? `, ${i + 1} of ${names}` : ''}${n > step ? ` · page ${at + 1}${last > at + 1 ? ` and ${last}` : ''} of ${n}` : ''}`
}
/** The first page of a product's sheet. */
export const pageOf = (view: SheetsView, name: string) => Math.max(0, view.pages.findIndex((p) => p.label === name))
/** Dark modules of a row of bits, joined: [start, length]. */
export function runs(bits: string): Array<[number, number]> { const out: Array<[number, number]> = []; for (const m of bits.matchAll(/1+/g)) out.push([m.index, m[0].length]); return out }
