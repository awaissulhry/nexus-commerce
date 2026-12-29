/** Settings › Catalog set-up › Word list — the words AI uses and never uses, per language, for one brand or for all. Pure. */
import { COUNTRY_NAMES } from '../../_shared/app-nav'
import { finds } from '../../_shared/plain-list/plainList'

export interface WordRow {
  id: string
  brand: string | null
  marketplace: string
  language: string
  /** USE: the word we say. AVOID: the word to say in its place, or ''. */
  preferred: string
  avoid: string[]
  context: string | null
  kind?: string
  english?: string | null
}
const LANGUAGES: Record<string, string> = { it: 'Italian', de: 'German', fr: 'French', es: 'Spanish', en: 'English', nl: 'Dutch', pl: 'Polish', sv: 'Swedish', tr: 'Turkish', pt: 'Portuguese', ja: 'Japanese' }
export const languageName = (code: string): string => LANGUAGES[code] ?? `“${code}”`
export const LANGUAGE_CHOICES = Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))
/** What buyers of a market read; the first is the usual one. */
const SPOKEN: Record<string, readonly string[]> = { IT: ['it'], DE: ['de'], FR: ['fr'], ES: ['es'], UK: ['en'], IE: ['en'], US: ['en'], CA: ['en', 'fr'], AT: ['de'], CH: ['de', 'fr', 'it'], BE: ['fr', 'nl'], NL: ['nl'], SE: ['sv'], PL: ['pl'], MX: ['es'], TR: ['tr'] }
export const MARKET_CHOICES = Object.keys(SPOKEN).map((value) => ({ value, label: COUNTRY_NAMES[value] ?? value }))
export const marketName = (code: string): string => COUNTRY_NAMES[code] ?? code
export const languageOf = (market: string): string => SPOKEN[market]?.[0] ?? 'en'
/**
 * Until 25 December 2026 the page wrote the letters of the market as the language: "uk" for the United Kingdom (that is Ukrainian),
 * "us", "se", "mx". AI asks for the words of one language, so it never found them. The language it should be; null = nothing is wrong.
 */
export const rightLanguage = (row: Pick<WordRow, 'language' | 'marketplace'>): string | null => (row.language in LANGUAGES ? null : languageOf(row.marketplace))

export type Kind = 'USE' | 'AVOID'
export const kindOf = (row: WordRow): Kind => (row.kind === 'AVOID' ? 'AVOID' : 'USE')
/** What the row is about: the word we say, or the word we never say. */
export const mainWord = (row: WordRow): string => (kindOf(row) === 'AVOID' ? row.avoid.join(', ') : row.preferred)

export interface WordForm { kind: Kind; word: string; /** USE: words we do not say. */ not: string; /** AVOID: what to say in its place. */ instead: string; why: string; brand: string; market: string; language: string; english: string }
export const NEW_WORD: WordForm = { kind: 'USE', word: '', not: '', instead: '', why: '', brand: '', market: 'IT', language: 'it', english: '' }
export const formOf = (row: WordRow): WordForm => {
  const avoid = kindOf(row) === 'AVOID'
  return { kind: kindOf(row), word: mainWord(row), not: avoid ? '' : row.avoid.join(', '), instead: avoid ? row.preferred : '', why: row.context ?? '', brand: row.brand ?? '', market: row.marketplace, language: rightLanguage(row) ?? row.language, english: row.english ?? '' }
}
const list = (text: string): string[] => [...new Set(text.split(/[,;\n]/).map((one) => one.trim()).filter(Boolean))]
export const bodyOf = (f: WordForm) => ({
  kind: f.kind, brand: f.brand.trim() || null, marketplace: f.market, language: f.language, context: f.why.trim() || null, english: f.english.trim() || null,
  ...(f.kind === 'AVOID' ? { preferred: f.instead.trim(), avoid: list(f.word) } : { preferred: f.word.trim(), avoid: list(f.not).filter((one) => one.toLowerCase() !== f.word.trim().toLowerCase()) }),
})
/** The row as it was, for Undo. */
export const backOf = (row: WordRow) => ({ kind: kindOf(row), brand: row.brand, marketplace: row.marketplace, language: row.language, preferred: row.preferred, avoid: row.avoid, context: row.context, english: row.english ?? null })
/** `row`: the word that is changed; null for a new one. A press without a change sends nothing; a word under a language that does not exist can always be saved. */
export const whyHeld = (f: WordForm, row: WordRow | null = null): string | null =>
  !f.word.trim() ? 'Write the word first.' : row && !rightLanguage(row) && JSON.stringify(bodyOf(f)) === JSON.stringify(bodyOf(formOf(row))) ? 'Nothing is changed yet.' : null

export interface WordFilter { search: string; language: string | null }
export const wordsShown = (rows: readonly WordRow[], f: WordFilter): WordRow[] => rows.filter((row) => (f.language === null || row.language === f.language) && finds(f.search, row.preferred, ...row.avoid, row.brand, row.context, row.english))
/** The languages of the list, the biggest first. */
export function languagesOf(rows: readonly WordRow[]): Array<{ language: string; count: number }> {
  const count = new Map<string, number>()
  for (const row of rows) count.set(row.language, (count.get(row.language) ?? 0) + 1)
  return [...count].map(([language, n]) => ({ language, count: n })).sort((a, b) => b.count - a.count || a.language.localeCompare(b.language))
}
