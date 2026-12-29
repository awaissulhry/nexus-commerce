/**
 * The products a campaign can show: what the search answers, what Amazon says about each one, and what a press adds. Pure.
 *
 * Amazon's word has four values, and "not checked" is one of them: it is never drawn as a yes. A family is never asked about
 * itself (Amazon refuses every parent); its variations are what an ad shows.
 */
import type { Product } from './plans'

export interface RawProduct { id: string; name: string; sku: string; asin?: string | null; imageUrl?: string | null; photoUrl?: string | null; parentId?: string | null; childCount?: number; totalStock?: number | null }
export interface Family extends Product { variations: number }
export const productOf = (p: RawProduct): Family => ({ id: p.id, name: p.name, sku: p.sku, asin: p.asin ?? '', imageUrl: p.imageUrl ?? p.photoUrl ?? null, parentId: p.parentId ?? null, variations: p.childCount ?? 0, stock: typeof p.totalStock === 'number' ? p.totalStock : null })
/** Only what a form keeps. */
export const plain = ({ id, name, sku, asin, imageUrl, parentId, stock }: Product): Product => ({ id, name, sku, asin, imageUrl, parentId, stock })

export type Word = 'yes' | 'warn' | 'no' | 'ask'
export interface Said { word: Word; words: string }
export interface WireSaid { asin: string; status: 'ELIGIBLE' | 'ELIGIBLE_WITH_WARNING' | 'INELIGIBLE' | 'UNKNOWN'; reasons: Array<{ name: string; message: string | null }>; unknownReason?: string }
const WHY: Readonly<Record<string, string>> = {
  NOT_IN_BUYBOX: 'Not the main offer now', OUT_OF_STOCK: 'Nothing in stock', VARIATION_PARENT: 'It is a family: pick its variations', LISTING_SUPRESSED: 'Amazon hides the listing', MISSING_IMAGE: 'No main picture', MISSING_TITLE: 'No title',
  ADULT_PRODUCT: 'For adults only', CLOSED_CATEGORY: 'Amazon shows no ads in its category', RESTRICTED_CATEGORY: 'Its category needs a permission', INELIGIBLE_CONDITION: 'Its condition is not allowed', INELIGIBLE_OFFER: 'The offer is not allowed', INELIGIBLE_PRODUCT_COST: 'Its price is not allowed',
}
const reason = (r: { name: string; message: string | null } | undefined): string => (r ? WHY[r.name] ?? r.message ?? r.name.replace(/_/g, ' ').toLowerCase() : '')
/** What Amazon says about one product. No ASIN: it cannot be asked, and the ad is made by the SKU, so it can be added. */
export function saidOf(p: Pick<Product, 'asin'>, all: Readonly<Record<string, WireSaid>>, state: 'asking' | 'failed' | null = null): Said | null {
  if (!p.asin) return { word: 'ask', words: 'Not checked: it has no ASIN in Nexus' }
  const s = all[p.asin.toUpperCase()]
  if (!s) return state === 'failed' ? { word: 'ask', words: 'Not checked' } : state === 'asking' ? null : { word: 'ask', words: 'Not checked' }
  if (s.status === 'ELIGIBLE') return { word: 'yes', words: 'Can be shown' }
  if (s.status === 'UNKNOWN') return { word: 'ask', words: 'Not checked' }
  return { word: s.status === 'INELIGIBLE' ? 'no' : 'warn', words: reason(s.reasons[0]) || (s.status === 'INELIGIBLE' ? 'Amazon does not take it' : 'Amazon warns') }
}
export const refused = (s: Said | null): boolean => s?.word === 'no'

const list = (names: readonly string[], most = 4): string => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '))
export interface Added { list: Product[]; /** null: nothing has to be said. */ says: string | null }
/** What a press adds: not what is there already, not what Amazon refuses now; and what was left out is named. */
export function addProducts(have: readonly Product[], more: readonly Product[], said: (p: Product) => Said | null): Added {
  const ids = new Set(have.map((p) => p.id)), out = more.filter((p) => refused(said(p))), good = more.filter((p) => !refused(said(p)) && !ids.has(p.id))
  return {
    list: [...have, ...good.map(plain)],
    says: out.length ? `${good.length} of ${more.length} added. Amazon refuses ${out.length} now: ${list(out.map((p) => p.name || p.sku))}.` : null,
  }
}

/** So many lines can be looked up in one press. */
export const MOST_TYPED = 50
export const typedLines = (text: string): string[] => [...new Set(text.split(/[\n,;]/).map((t) => t.trim()).filter(Boolean))]
/** The product a line means: its SKU or its number first, else a name that has the words. */
export function meant(line: string, found: readonly Family[]): Family | null {
  const t = line.toLowerCase()
  return found.find((p) => p.sku.toLowerCase() === t || (p.asin && p.asin.toLowerCase() === t)) ?? found.find((p) => p.name.toLowerCase().includes(t)) ?? null
}
export function typedSays(added: number, missing: readonly string[], over: number, market: string): string {
  const parts = [`${added} added.`]
  if (missing.length) parts.push(`Not found in ${market}: ${list(missing, 8)}.`)
  if (over > 0) parts.push(`${over} more were left out: ${MOST_TYPED} in one press.`)
  return parts.length === 1 && added ? `${added} added. All found.` : parts.join(' ')
}
/** "Black, M" out of "Alfa gloves Black, M": a variation is told by what its family does not have in its name. */
export function variationName(p: Pick<Product, 'name' | 'sku'>, family: Pick<Product, 'name'> | null): string {
  if (!family || !p.name.toLowerCase().startsWith(family.name.toLowerCase())) return p.name || p.sku
  const rest = p.name.slice(family.name.length).replace(/^[\s,–-]+/, '').trim()
  return rest || p.sku
}
