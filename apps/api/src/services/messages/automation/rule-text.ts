/**
 * Messages › Automatic — which words a buyer gets, and how the parts in them are filled. PURE, no database.
 *
 *   A text stands at one level: this product · its line · its family · its type · all products. Language by language the
 *   nearest level wins; a language no level has is Missing, and then nobody is asked in it. `never` at any level stops.
 *   Old = it was translated from words that have changed since (`from` is the hash of no text of that level any more).
 *
 *   `fillText` puts the order into the parts. A part that is empty by nature (no first name on Amazon, no size table) goes
 *   away with the space or comma that belonged to it. A part the sentence cannot do without (product, size, answer until)
 *   is named in `missing`, and the message is not written.
 */
import { createHash } from 'node:crypto'
import { conceptByKey, conceptValueCode } from '@nexus/shared/attribute-concepts'
import { MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import type { BodySizeMeasures, RulePart, SavedText, SavedTexts, TextLevel, TextState } from '@nexus/shared/messages'

export const LEVELS: readonly TextLevel[] = ['PRODUCT', 'LINE', 'FAMILY', 'TYPE', 'ALL']
export interface TextRow { level: string; targetId: string; texts: SavedTexts; never: boolean }
export interface TextTarget { productId: string | null; lineId: string | null; familyId: string | null; type: string | null }

export const hashOf = (text: string): string => createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16)
/** Was it translated from words that do not stand there any more? */
export const isOld = (texts: SavedTexts, language: MessageLanguage): boolean => {
  const from = texts[language]?.from
  return !!from && !Object.values(texts).some((other) => other && other !== texts[language] && hashOf(other.text) === from)
}

const idOf = (target: TextTarget, level: TextLevel): string | null => ({ PRODUCT: target.productId, LINE: target.lineId, FAMILY: target.familyId, TYPE: target.type, ALL: '' })[level]
/** The rows that count for this product, the nearest first. */
export const rowsFor = (rows: readonly TextRow[], target: TextTarget): TextRow[] =>
  LEVELS.flatMap((level) => { const id = idOf(target, level); return id === null ? [] : rows.filter((row) => row.level === level && row.targetId === id) })

export interface FoundText { text: string; level: TextLevel; saved: SavedText; old: boolean }
export function textFor(rows: readonly TextRow[], target: TextTarget, language: MessageLanguage): FoundText | 'NEVER' | null {
  const mine = rowsFor(rows, target)
  if (mine.some((row) => row.never)) return 'NEVER'
  for (const row of mine) {
    const saved = row.texts[language]
    if (saved?.text?.trim()) return { text: saved.text, level: row.level as TextLevel, saved, old: isOld(row.texts, language) }
  }
  return null
}

const STATE: Record<TextLevel, TextState> = { PRODUCT: 'OWN', LINE: 'OWN', FAMILY: 'FAMILY', TYPE: 'TYPE', ALL: 'GENERAL' }
/** One cell of the table "Texts per product". */
export function cellState(rows: readonly TextRow[], target: TextTarget, language: MessageLanguage): TextState {
  const found = textFor(rows, target, language)
  return found === 'NEVER' ? 'NEVER' : !found ? 'MISSING' : found.old ? 'OLD' : STATE[found.level]
}

// ── The parts ───────────────────────────────────────────────────────

export type PartValues = Record<RulePart, string>
/** A message that lost one of these says nothing any more. */
const NEEDED: readonly RulePart[] = ['product', 'size', 'answer until', 'missing part']

const GONE = '\u0001'

export function fillText(text: string, values: Partial<PartValues>): { text: string; missing: string[] } {
  const missing: string[] = []
  const filled = text.replace(/\{([a-z][a-z ]{1,30})\}/gi, (whole, raw: string) => {
    const part = raw.toLowerCase() as RulePart
    const value = values[part]?.trim()
    if (value) return value
    if (value === undefined || NEEDED.includes(part)) { missing.push(raw); return whole }
    return GONE
  })
  // Empty by nature: "Buongiorno {first name}, …" → "Buongiorno, …"; "{product}, {colour}, taglia" → "{product}, taglia".
  const clean = filled.replace(new RegExp(`^${GONE}[,\\s]*`, 'gm'), '').replace(new RegExp(`(?:,?[ \\u00a0]+)?${GONE}`, 'g'), '')
  return { text: clean.replace(/[ \t]+$/gm, '').trim(), missing }
}
/** The parts a text uses, as they stand in it. */
export const partsOf = (text: string): string[] => [...new Set([...text.matchAll(/\{([a-z][a-z ]{1,30})\}/gi)].map((match) => match[1].toLowerCase()))]

/** A word in front of the name is no name: "Guten Tag Herr," is worse than "Guten Tag,". */
const TITLES = new Set('herr frau hr fr familie fam signor signora signorina sig sigra famiglia dott dottor dottoressa dottssa ing avv geom rag monsieur madame mademoiselle mme mlle famille mr mrs ms miss mister dr prof professor señor señora señorita senor senora sr sra srta don doña familia firma ditta'.split(' '))
/** "Lucía" of "LUCÍA ROMERO"; empty for a nickname, a title, a firm or nothing: better no name than a wrong one. */
export function firstNameOf(name: string | null | undefined): string {
  const [first = '', ...rest] = (name ?? '').trim().split(/\s+/)
  if (!rest.length || !/^\p{L}[\p{L}'’-]{1,19}$/u.test(first) || TITLES.has(first.toLowerCase())) return ''
  if (/\b(?:s\.?r\.?l|s\.?p\.?a|gmbh|ltd|inc|sarl|s\.?a\.?s|s\.?l|e\.?k|kg|ag|snc|sas|company|shop|store|moto)\b\.?/iu.test(rest.join(' '))) return ''
  return first === first.toUpperCase() || first === first.toLowerCase() ? first.toLowerCase().replace(/(^|[-'’])\p{L}/gu, (letter) => letter.toUpperCase()) : first
}

/** "Nero" → "schwarz" for a German buyer; a colour the dictionary does not know stays as it is. */
export function colourIn(colour: string | null, language: MessageLanguage): string {
  if (!colour) return ''
  const concept = conceptByKey('color')
  const code = concept && conceptValueCode(concept, colour)
  const label = (code && concept.valueLabels?.[code]?.[language]) || colour
  return label === colour && !code ? colour : label.toLocaleLowerCase(language)
}

const AND: Record<MessageLanguage, string> = { it: 'e', de: 'und', fr: 'et', es: 'y', en: 'and' }
export const joined = (list: readonly string[], language: MessageLanguage): string => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} ${AND[language]} ${list[list.length - 1]}`)

const LOCALE: Record<MessageLanguage, string> = { it: 'it-IT', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', en: 'en-GB' }
/** "venerdì 25 dicembre alle 10:00". Always the day by its name: "tomorrow" would be wrong when the draft is sent a day later. */
export function untilWords(at: Date, language: MessageLanguage, timeZone: string): string {
  const day = new Intl.DateTimeFormat(LOCALE[language], { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at).replace(/^(\p{L}+),? /u, language === 'es' ? '$1 ' : language === 'de' ? '$1, ' : '$1 ')
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  return { it: `${day} alle ${time}`, de: `${day}, ${time} Uhr`, fr: `${day} à ${time}`, es: `${day} a las ${time}`, en: `${day}, ${time}` }[language]
}

type Words = Record<MessageLanguage, string>
const MEASURE: Record<string, Words> = {
  chest: { it: 'di torace', de: 'Brustumfang', fr: 'de tour de poitrine', es: 'de pecho', en: 'chest' },
  waist: { it: 'di vita', de: 'Taillenumfang', fr: 'de tour de taille', es: 'de cintura', en: 'waist' },
  hips: { it: 'di fianchi', de: 'Hüftumfang', fr: 'de tour de hanches', es: 'de cadera', en: 'hips' },
  height: { it: 'di altezza', de: 'Körpergröße', fr: 'de hauteur', es: 'de altura', en: 'height' },
  inseam: { it: 'di interno gamba', de: 'Schrittlänge', fr: 'd’entrejambe', es: 'de entrepierna', en: 'inside leg' },
  foot: { it: 'di piede', de: 'Fußlänge', fr: 'de longueur de pied', es: 'de pie', en: 'foot' },
  hand: { it: 'di mano', de: 'Handumfang', fr: 'de tour de main', es: 'de mano', en: 'hand' },
  head: { it: 'di testa', de: 'Kopfumfang', fr: 'de tour de tête', es: 'de cabeza', en: 'head' },
  weight: { it: 'di peso', de: 'Körpergewicht', fr: 'de poids', es: 'de peso', en: 'weight' },
}
const FOR: Record<MessageLanguage, (size: string, body: string) => string> = {
  it: (size, body) => `La ${size} è per ${body}.`, de: (size, body) => `Größe ${size} ist für ${body}.`, fr: (size, body) => `La taille ${size} est pour ${body}.`, es: (size, body) => `La talla ${size} es para ${body}.`, en: (size, body) => `Size ${size} is for ${body}.`,
}
const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase()
/** "La M è per 97–102 cm di torace e 172–179 cm di altezza." for each size of the order; empty without a size table. */
export function sizeHelp(table: BodySizeMeasures | null, sizes: readonly string[], language: MessageLanguage): string {
  if (!table) return ''
  return sizes.flatMap((size) => {
    const row = table.sizes.find((s) => same(s.name, size))
    const body = row ? table.measures.flatMap((key) => { const span = row[key]; const word = MEASURE[key]?.[language]; return Array.isArray(span) && word ? [`${span[0]}–${span[1]} ${key === 'weight' ? 'kg' : 'cm'} ${word}`] : [] }) : []
    return body.length ? [FOR[language](size, joined(body, language))] : []
  }).join(' ')
}

/** A saved text as it came in from the page, cleaned; a problem in words when it is none. */
export function cleanTexts(input: unknown): SavedTexts {
  const out: SavedTexts = {}
  if (!input || typeof input !== 'object') return out
  for (const language of MESSAGE_LANGUAGES) {
    const raw = (input as Record<string, unknown>)[language]
    const text = typeof raw === 'string' ? raw : (raw as { text?: unknown } | null)?.text
    if (typeof text === 'string' && text.trim()) out[language] = { text: text.replace(/\r\n?/g, '\n').trim() }
  }
  return out
}
