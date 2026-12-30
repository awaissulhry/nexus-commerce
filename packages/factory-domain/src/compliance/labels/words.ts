import { pointCodeOf, pointWords } from '../cert-gate/points'
import { partNamed, type Component } from '../textile-rules/composition'
import { officialName, readFibre } from '../textile-rules/fibres'
import type { CompositionPart } from './rules'

/**
 * What a garment label says in words, in each of the label's languages: the parts and their fibres, and the measures of the body. The EU asks
 * the fibres in the language of the country where the garment is sold (Reg. (EU) 1007/2011 art. 16(3)); a label for two countries says them in
 * both, each word once ("fodera / lining: 100% poliestere / polyester"), as the other fixed words of the label do ("Classe / Class").
 *
 * The names of the fibres are the regulation's own (Annex I, textile-rules/fibres.ts) and are never made up: a language in which a fibre has no
 * name on file is not on the line, and the office is told which one is missing. Pure.
 */
const PART_WORDS: Readonly<Record<Component, Readonly<Record<string, string>>>> = Object.freeze({
  SHELL: { it: 'tessuto esterno', en: 'outer fabric', de: 'Oberstoff', fr: 'tissu extérieur', es: 'tejido exterior' },
  LINING: { it: 'fodera', en: 'lining', de: 'Futter', fr: 'doublure', es: 'forro' },
  PADDING: { it: 'imbottitura', en: 'padding', de: 'Füllung', fr: 'rembourrage', es: 'relleno' },
  MEMBRANE: { it: 'membrana', en: 'membrane', de: 'Membran', fr: 'membrane', es: 'membrana' },
})

/** The measures a size says (EN ISO 13688), beside Italian and English (cert-gate/points.ts). */
const POINT_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  chest: { de: 'Brust', fr: 'poitrine', es: 'pecho' },
  bust: { de: 'Brust', fr: 'poitrine', es: 'busto' },
  waist: { de: 'Taille', fr: 'taille', es: 'cintura' },
  hip: { de: 'Hüfte', fr: 'hanches', es: 'cadera' },
  height: { de: 'Körpergröße', fr: 'stature', es: 'estatura' },
  hand: { de: 'Hand', fr: 'main', es: 'mano' },
  foot: { de: 'Fuß', fr: 'pied', es: 'pie' },
})

/** Each word once, whatever its capitals: "Polyester" and "polyester" are one word on a label of 5 cm. */
export function eachOnce(words: readonly string[]): string {
  const said = new Set<string>()
  return words.filter((word) => !said.has(word.toLowerCase()) && said.add(word.toLowerCase())).join(' / ')
}

/** A place on the body in the label's languages; one that nobody knows as it was typed. */
export function pointOnLabel(typed: string, languages: readonly string[]): string {
  const code = pointCodeOf(typed)
  const known = pointWords(code)
  const more = Object.hasOwn(POINT_WORDS, code) ? POINT_WORDS[code]! : {}
  const words = languages.flatMap((language) => (language === 'it' ? [known.it] : language === 'en' ? [known.en] : (more[language] ?? [])))
  return words.length > 0 ? eachOnce(words) : known.en
}

const END_WORDS: Readonly<Record<'from' | 'upTo', Readonly<Record<string, string>>>> = Object.freeze({
  from: { it: 'da', en: 'from', de: 'ab', fr: 'dès', es: 'desde' },
  upTo: { it: 'fino a', en: 'up to', de: 'bis', fr: "jusqu'à", es: 'hasta' },
})
/** A measure that says one end only: "da / from 100 cm". */
export const endOnLabel = (end: 'from' | 'upTo', languages: readonly string[]): string => eachOnce(languages.flatMap((language) => END_WORDS[end][language] ?? [])) || END_WORDS[end].en!

export interface FibresOnLabel {
  /** One line for each part. */
  readonly lines: readonly string[]
  /** The label's languages in which a fibre has no name on file, with the fibres (their English names). */
  readonly unnamed: readonly { readonly language: string; readonly fibres: readonly string[] }[]
  /** The parts that stand as somebody typed them: in which language they say their fibres is not known here. */
  readonly byHand: readonly string[]
}

/**
 * The composition as the label says it. A part or a fibre this does not know was typed by hand, maybe in a language that is not on file here
 * ("Futter: 100% Polyester"), or says which part it is ("Sleeve lining"): it stands as it was typed. A label in two languages may have been
 * typed as two rows ("fodera", "lining"): each of them says both now, and a line that is there already is not said again. `languages` null: all
 * of it once, as it is on file.
 */
export function fibresOnLabel(composition: readonly CompositionPart[], languages: readonly string[] | null, percent: (value: string) => string): FibresOnLabel {
  const asTyped = (part: CompositionPart) => `${part.part}: ${part.fibres.map((fibre) => `${percent(fibre.percent)}% ${fibre.fibre}`).join(', ')}`
  if (languages === null) return { lines: composition.map(asTyped), unnamed: [], byHand: [] }
  const unnamed = new Map<string, Set<string>>()
  const byHand: string[] = []
  const lines = composition.map((part) => {
    const component = partNamed(part.part)
    const known = part.fibres.flatMap((fibre) => {
      const reading = readFibre(fibre.fibre)
      return reading.kind === 'ANNEX' ? [{ share: percent(fibre.percent), fibre: reading.fibre }] : []
    })
    if (!component || known.length < part.fibres.length || known.length === 0) {
      byHand.push(part.part)
      return asTyped(part)
    }
    const lacks = (language: string) => known.filter(({ fibre }) => officialName(fibre, language) === null).map(({ fibre }) => fibre.key)
    for (const language of languages) for (const key of lacks(language)) unnamed.set(language, (unnamed.get(language) ?? new Set()).add(key))
    // The languages that have every fibre of the part; none of the label's: the English names, as they are on file.
    const spoken = languages.filter((language) => lacks(language).length === 0)
    const said = spoken.length > 0 ? spoken : ['en']
    const name = eachOnce(said.map((language) => PART_WORDS[component][language] ?? PART_WORDS[component].en!))
    return `${name}: ${known.map(({ share, fibre }) => `${share}% ${eachOnce(said.map((language) => officialName(fibre, language)!))}`).join(', ')}`
  })
  return { lines: [...new Set(lines)], unnamed: [...unnamed].map(([language, fibres]) => ({ language, fibres: [...fibres] })), byHand: [...new Set(byHand)] }
}
