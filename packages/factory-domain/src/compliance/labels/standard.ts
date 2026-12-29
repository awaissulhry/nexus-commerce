import { languageOfCountry } from '../../parties/new-customer'

/**
 * What "Make the standard label" makes, before anybody presses it: its size and its languages. Pure.
 *
 * The languages are the ones the garment is really sold with, and no language stands on it by itself:
 *
 *   PAPERS       the declaration and the leaflet are on file: the label speaks the languages they speak
 *   DESTINATION  no paper yet: the language of the customers whose goods they are, or of the country the goods go to
 *   COMPANY      nobody ordered it yet: the language of the maker's own country (Italian where it is spoken, else English)
 *
 * `added`: a customer of the goods reads another language than those, and the print asks for it, so it is on the label too; its papers are
 * then needed in it as well. `law`: the language people speak where the goods go, when it is still not on the label. The law there may ask
 * it: it is said before the press and added by the person, never by the app.
 */
export const STANDARD_LABEL_SIZE = Object.freeze({ widthMm: '50.00', heightMm: '80.00' })
/** Longer ones, for a garment with more to say: each language says its fibres, and the letters never get smaller for it. */
export const STANDARD_LABEL_HEIGHTS = Object.freeze(['80.00', '100.00', '120.00', '150.00'] as const)
/** The shortest standard label that holds everything; none does: the usual one, and its problem is said. */
export function standardSize(problemsOf: (size: { readonly widthMm: string; readonly heightMm: string }) => readonly { readonly path: string }[]): { readonly widthMm: string; readonly heightMm: string } {
  const sizes = STANDARD_LABEL_HEIGHTS.map((heightMm) => ({ widthMm: STANDARD_LABEL_SIZE.widthMm, heightMm }))
  return sizes.find((size) => !problemsOf(size).some(({ path }) => path === 'heightMm')) ?? { ...STANDARD_LABEL_SIZE }
}

export interface LabelDestination {
  /** ISO 3166-1 alpha-2, where the goods go; null: not known. */
  readonly country: string | null
  /** The language of the customer's papers (Party.language); null: not known. */
  readonly language: string | null
}
export interface LanguageFor {
  readonly language: string
  readonly country: string | null
}
export interface StandardLanguages {
  readonly languages: readonly string[]
  readonly from: 'PAPERS' | 'DESTINATION' | 'COMPANY'
  readonly added: readonly LanguageFor[]
  readonly law: readonly LanguageFor[]
}

/** The languages people read in a country of Europe, where the safety papers of a garment are asked in them. */
const SPOKEN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  AT: ['de'], BE: ['nl', 'fr'], BG: ['bg'], CH: ['de', 'fr', 'it'], CY: ['el'], CZ: ['cs'], DE: ['de'], DK: ['da'], EE: ['et'], EL: ['el'], ES: ['es'], FI: ['fi'], FR: ['fr'], GB: ['en'], GR: ['el'], HR: ['hr'], HU: ['hu'], IE: ['en'],
  IT: ['it'], LI: ['de'], LT: ['lt'], LU: ['fr', 'de'], LV: ['lv'], MC: ['fr'], MT: ['en'], NL: ['nl'], NO: ['no'], PL: ['pl'], PT: ['pt'], RO: ['ro'], SE: ['sv'], SI: ['sl'], SK: ['sk'], SM: ['it'], UK: ['en'], VA: ['it'],
})
export const languagesSpokenIn = (country: string | null | undefined): readonly string[] => SPOKEN[country?.trim().toUpperCase() ?? ''] ?? []

const clean = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.map((value) => value?.trim().toLowerCase() ?? '').filter((value) => /^[a-z]{2}$/.test(value)))]

export function standardLanguages(input: { readonly papers: readonly string[]; readonly destinations: readonly LabelDestination[]; readonly companyCountry: string | null }): StandardLanguages {
  const { destinations } = input
  const papers = clean(input.papers)
  const readers = clean(destinations.map(({ language, country }) => language ?? (country ? languageOfCountry(country) : null)))
  const from = papers.length > 0 ? 'PAPERS' : readers.length > 0 ? 'DESTINATION' : 'COMPANY'
  const base = from === 'PAPERS' ? papers : from === 'DESTINATION' ? readers : [languageOfCountry(input.companyCountry)]
  const added = readers.filter((language) => !base.includes(language)).map((language) => ({ language, country: destinations.find((one) => one.language === language)?.country ?? null }))
  const languages = [...base, ...added.map(({ language }) => language)]
  const law = new Map<string, LanguageFor>()
  for (const { country } of destinations) for (const language of languagesSpokenIn(country)) if (!languages.includes(language) && !law.has(language)) law.set(language, { language, country })
  return { languages, from, added, law: [...law.values()] }
}
