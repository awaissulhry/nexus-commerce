import { EN_17092_CLASSES } from '@nexus/factory-domain/product/styles/rules'
import type { StylePatch, StyleView } from '../api'

/**
 * owr-s4-8 step 1 (G4, walks 64–65; design prototype prod.js, the compliance branch of prodBody) — the Compliance tab's face, pure: the
 * answer line, the protection class chips by the product's OWN standard (S4 lead: EN 17092 = AAA · AA · A · B · C, rider gloves EN 13594
 * = Level 1 · Level 2; look row "kept, why: the standard's own classes"), what a press sends, and the label's words. The view draws these;
 * the tests hold them. The class is a field of the product (PATCH /product/styles/:id), checked by the server's own PPE rules
 * (factory-domain product/styles/rules ppeProblems): this file only says first what the server would refuse.
 */

type PpeFields = Pick<StyleView, 'productType' | 'ppeCategory' | 'ppeStandard' | 'ppeClass'> & { /** False: nobody said yet if it protects its rider. */ readonly protectionSaid?: boolean }

/** EN 17092 (protective garments for motorcycle riders) and its part: the part sets the class (factory-domain's own pattern). */
const EN_17092 = /^EN 17092(?:-([1-6]))?(?::(\d{4}))?$/
/** EN 13594 (protective gloves for motorcycle riders): level 1 or 2, "KP" with knuckle protection. */
const EN_13594 = /^EN 13594(?::(\d{4}))?$/
/** The EN 17092 part of each class (part 1 holds the test methods; parts 2–6 the classes AAA … C). */
export const PART_OF_CLASS: Readonly<Record<(typeof EN_17092_CLASSES)[number], string>> = Object.freeze({ AAA: '2', AA: '3', A: '4', B: '5', C: '6' })
/** The levels of EN 13594 the chips offer (the knuckle protection a class carries stays as it is). */
export const GLOVE_LEVELS = ['1', '2'] as const

/** The tab's family: nobody said yet if it protects, no protection (not PPE), EN 17092 classes, EN 13594 levels, or another standard (typed in Product facts). */
export type ClassFamily = 'NOT_SAID' | 'NONE' | 'EN_17092' | 'EN_13594' | 'OTHER'

export function classFamilyOf(style: PpeFields): ClassFamily {
  if (style.protectionSaid === false) return 'NOT_SAID'
  if (style.ppeCategory === 'NOT_PPE') return 'NONE'
  const standard = style.ppeStandard
  if (standard !== null) return EN_17092.test(standard) ? 'EN_17092' : EN_13594.test(standard) ? 'EN_13594' : 'OTHER'
  // No standard yet: a garment of Category I is made to neither (the server refuses both); rider gloves to EN 13594, the rest to EN 17092.
  if (style.ppeCategory === 'CATEGORY_I') return 'OTHER'
  return style.productType === 'GLOVES' ? 'EN_13594' : 'EN_17092'
}

/** The level of an EN 13594 class ("2KP" → "2"), or null. */
export const levelOf = (ppeClass: string | null): string | null => (ppeClass === null ? null : (/^([12])(KP)?$/.exec(ppeClass)?.[1] ?? null))

/**
 * The answer line (prototype answerLine 'shield'): its tone and its words (a key of products-overview and its params). `stops`: how many of the
 * product's checks stop something; with one the line is never green, whatever the class is.
 */
export function complianceAnswerOf(style: PpeFields, stops = 0): { tone: 'slate' | 'emerald' | 'yellow'; key: string; params?: Record<string, string> } {
  const family = classFamilyOf(style)
  if (family === 'NOT_SAID') return { tone: 'yellow', key: 'compliance.answer.notSaid' }
  if (family === 'NONE') return { tone: 'slate', key: 'compliance.answer.notPpe' }
  if (style.ppeClass === null) return { tone: 'yellow', key: 'compliance.answer.none' }
  const level = family === 'EN_13594' ? levelOf(style.ppeClass) : null
  const tone = stops > 0 ? 'yellow' : 'emerald'
  return level ? { tone, key: 'compliance.answer.level', params: { level } } : { tone, key: 'compliance.answer.class', params: { class: style.ppeClass } }
}

/** One chip of the Protection class section: what it sends, its words and whether it is the product's class now. */
export interface ClassChip {
  value: string
  key: string
  params: Record<string, string>
  pressed: boolean
}

/** The chips of the product's own standard (none for "not PPE" and another standard). */
export function classChipsOf(style: PpeFields): ClassChip[] {
  const family = classFamilyOf(style)
  if (family === 'EN_17092') return EN_17092_CLASSES.map((value) => ({ value, key: 'compliance.class.chip', params: { class: value }, pressed: style.ppeClass === value }))
  if (family === 'EN_13594') {
    const level = levelOf(style.ppeClass)
    return GLOVE_LEVELS.map((value) => ({ value, key: 'compliance.class.level', params: { level: value }, pressed: level === value }))
  }
  return []
}

/**
 * What a press sends (PATCH /product/styles/:id): the class, and the standard when the class lives in it — an EN 17092 standard with a
 * part (or none yet) gets the part of the class pressed, its edition kept, because the part fixes the class (the server refuses a class
 * the part does not set); no EN 13594 standard yet → "EN 13594"; a glove's knuckle protection ("KP") stays. Null: nothing to send (the
 * class pressed is the product's already, or the family has no chips).
 */
export function classPatchOf(style: PpeFields, value: string): StylePatch | null {
  const family = classFamilyOf(style)
  if (family === 'EN_17092') {
    if (!(EN_17092_CLASSES as readonly string[]).includes(value) || style.ppeClass === value) return null
    const match = style.ppeStandard === null ? null : EN_17092.exec(style.ppeStandard)
    const hasPart = style.ppeStandard === null || (match !== null && match[1] !== undefined)
    if (!hasPart) return { ppeClass: value }
    const edition = match?.[2]
    return { ppeStandard: `EN 17092-${PART_OF_CLASS[value as keyof typeof PART_OF_CLASS]}${edition ? `:${edition}` : ''}`, ppeClass: value }
  }
  if (family === 'EN_13594') {
    if (!(GLOVE_LEVELS as readonly string[]).includes(value) || levelOf(style.ppeClass) === value) return null
    const knuckle = style.ppeClass?.endsWith('KP') ? 'KP' : ''
    return { ...(style.ppeStandard === null ? { ppeStandard: 'EN 13594' } : {}), ppeClass: `${value}${knuckle}` }
  }
  return null
}

/** The class as the label says it: "AA", "Level 2", "Level 2 KP" (a key and its params), or null for none. */
export function classWordsOf(style: PpeFields): { key: string; params: Record<string, string> } | { text: string } | null {
  if (style.ppeClass === null) return null
  const level = classFamilyOf(style) === 'EN_13594' ? levelOf(style.ppeClass) : null
  if (level) return { key: style.ppeClass.endsWith('KP') ? 'compliance.class.levelKp' : 'compliance.class.level', params: { level } }
  return { text: style.ppeClass }
}
